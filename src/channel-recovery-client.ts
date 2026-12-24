// Browser client for wallet-recoverable private channel keys.
//
// Flow: the account registers an ML-KEM-768 recovery public key; the
// private key is wrapped here under a key derived (HKDF-SHA-512) from
// a deterministic wallet signature over one fixed, domain-separated
// SNIP-12 message, and only that ciphertext reaches Ownerz. Channel
// secrets are sealed here to the recovery public key (Secret Vault
// PQC envelope) and stored server-side as ciphertext only, priced
// size x time and deleted with the channel. On any browser the user
// signs in with the wallet, signs the recovery message once, and the
// private key + channel secret are unwrapped/decrypted locally.
// Ownerz never sees the signature, the private key, or the secret.
// The full #k= link stays the guest invite; a browser-local copy is
// only an optional cache.
//
// Honest limits (also in the UI): the envelope is PQC-first
// ML-KEM-768, the wallet signature wrap is classical Starknet, and
// recovery needs the same wallet signing deterministically (checked
// by signing twice at setup; a nondeterministic wallet is refused
// instead of silently orphaning chats).

export const CHANNEL_RECOVERY_CLIENT_JS = `
window.OwnerzChannelRecovery = (() => {
  const WRAP_ALG = "ownerz.channel-recovery-key.v1.wallet-signature+aes-256-gcm+hkdf-sha512";
  const PQC_ALG = "ownerz.secret.v1.ml-kem-768+aes-256-gcm+hkdf-sha512";
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let vaultPromise = null;
  let sessionPromise = null;

  function b64(bytes) {
    let s = "";
    const view = new Uint8Array(bytes);
    for (let i = 0; i < view.length; i += 0x8000) s += String.fromCharCode(...view.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(text) {
    const bin = atob(String(text).replaceAll("-", "+").replaceAll("_", "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function api(path, opts) {
    const res = await fetch(path, Object.assign(
      { credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json", "x-ownerz-csrf": "1" } }, opts || {}));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || data.title || ("Request failed (" + res.status + ")"));
    return data;
  }
  function session() {
    if (!sessionPromise) sessionPromise = api("/api/session").catch(() => ({}));
    return sessionPromise;
  }
  function loadVault() {
    if (window.OwnerzSecretVault) return Promise.resolve(window.OwnerzSecretVault);
    if (!vaultPromise) vaultPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/assets/secret-vault.js";
      script.async = true;
      script.onload = () => window.OwnerzSecretVault
        ? resolve(window.OwnerzSecretVault)
        : reject(new Error("PQC module unavailable; nothing was sealed or sent"));
      script.onerror = () => reject(new Error("PQC module failed to load; nothing was sealed or sent, no downgrade"));
      document.head.appendChild(script);
    });
    return vaultPromise;
  }
  function normAddress(value) {
    const text = String(value || "").trim().toLowerCase();
    return /^0x[0-9a-f]{1,64}$/.test(text) ? "0x" + text.slice(2).padStart(64, "0") : "";
  }
  function typedData(network, walletAddress) {
    return {
      types: {
        StarknetDomain: [
          { name: "name", type: "shortstring" },
          { name: "version", type: "shortstring" },
          { name: "chainId", type: "shortstring" },
          { name: "revision", type: "shortstring" },
        ],
        OwnerzChannelRecovery: [
          { name: "purpose", type: "shortstring" },
          { name: "network", type: "shortstring" },
          { name: "wallet", type: "felt" },
        ],
      },
      primaryType: "OwnerzChannelRecovery",
      domain: { name: "Ownerz", version: "1",
        chainId: network === "starknet-mainnet" ? "SN_MAIN" : "SN_SEPOLIA", revision: "1" },
      message: { purpose: "channel_recovery_v1", network, wallet: walletAddress },
    };
  }
  function normalizeSignature(input) {
    let value = input;
    for (let depth = 0; depth < 4; depth++) {
      if (Array.isArray(value)) break;
      if (value && typeof value === "object") {
        if ("signature" in value) { value = value.signature; continue; }
        if ("result" in value) { value = value.result; continue; }
        if ("r" in value && "s" in value) { value = [value.r, value.s]; break; }
      }
      break;
    }
    if (!Array.isArray(value) || !value.length || value.length > 32) {
      throw new Error("Wallet returned an unsupported signature. Retry with Ready, Bramble, or Xverse.");
    }
    return value.flat(2).map((part) => {
      if (typeof part === "string" && part.length > 128) throw new Error("Wallet returned an unsupported signature.");
      const parsed = BigInt(part);
      if (parsed < 0n) throw new Error("Wallet returned an unsupported signature.");
      return parsed.toString(16).padStart(64, "0");
    }).join(":");
  }
  async function signRecoveryMessage(network, walletAddress) {
    const data = typedData(network, walletAddress);
    const connected = window.__ownerzConnectedAccount;
    if (connected && typeof connected.signMessage === "function"
      && normAddress(connected.address) === normAddress(walletAddress)) {
      return normalizeSignature(await connected.signMessage(data));
    }
    // Injected Starknet wallet (Ready / Bramble / Xverse desktop).
    const candidates = [];
    for (const key of Object.getOwnPropertyNames(window).slice(0, 4096)) {
      if (!key.startsWith("starknet")) continue;
      const provider = window[key];
      if (provider && typeof provider === "object" && typeof provider.request === "function") {
        candidates.push(provider);
        if (candidates.length >= 8) break;
      }
    }
    let lastError = null;
    for (const provider of candidates) {
      try {
        const accounts = await provider.request({ type: "wallet_requestAccounts" });
        const address = Array.isArray(accounts) ? accounts[0] : accounts && accounts[0];
        if (normAddress(address) !== normAddress(walletAddress)) {
          lastError = new Error("The connected wallet is not the wallet signed in to Ownerz. Switch account in your wallet, then retry.");
          continue;
        }
        const signature = await provider.request(
          { type: "wallet_signTypedData", params: { typedData: data } });
        return normalizeSignature(signature);
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error(
      "No Starknet wallet found in this browser. Unlock Ready, Bramble, or Xverse, allow this site, reload, then retry. Nothing was sent.");
  }
  async function wrapKey(signature, network, walletAddress) {
    const base = await crypto.subtle.importKey(
      "raw", enc.encode(signature), "HKDF", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-512",
        salt: enc.encode("ownerz-channel-recovery:" + network + ":" + normAddress(walletAddress)),
        info: enc.encode(WRAP_ALG) },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function fingerprint(publicKey) {
    // Same formula as secret-vault-crypto vaultFingerprint for a
    // PQC-only recipient: SHA-512 hex of "<ml-kem-public-key>.".
    const digest = await crypto.subtle.digest("SHA-512", enc.encode(publicKey + "."));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  }
  async function requireSession() {
    const sess = await session();
    if (!sess || !sess.authenticated || !sess.wallet_address) {
      throw new Error("Connect your wallet first, then set up chat recovery.");
    }
    return { wallet: normAddress(sess.wallet_address),
      network: sess.network === "starknet-mainnet" ? "starknet-mainnet" : "starknet-sepolia" };
  }
  async function keyStatus() {
    return api("/api/channel-recovery-key");
  }
  // Register the recovery key if missing. One wallet signature (twice
  // at first setup, to prove determinism before anything depends on
  // it). Returns {registered, public_key, fingerprint}.
  async function ensureKey() {
    const existing = await keyStatus();
    if (existing.registered) return existing;
    const { wallet, network } = await requireSession();
    const vault = await loadVault();
    const recipient = await vault.generateVaultRecipient();
    const first = await signRecoveryMessage(network, wallet);
    const second = await signRecoveryMessage(network, wallet);
    if (first !== second) {
      throw new Error("This wallet does not sign deterministically, so wallet recovery cannot be set up safely with it. Your chats still open from their full links; nothing was registered or charged.");
    }
    const key = await wrapKey(first, network, wallet);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key,
      enc.encode(JSON.stringify({
        ml_kem_768_public_key: recipient.ml_kem_768_public_key,
        ml_kem_768_secret_key: recipient.ml_kem_768_secret_key,
      })));
    const registered = await api("/api/channel-recovery-key", {
      method: "POST",
      body: JSON.stringify({
        alg: PQC_ALG,
        public_key: recipient.ml_kem_768_public_key,
        fingerprint: await fingerprint(recipient.ml_kem_768_public_key),
        wrapped_private_key: { v: 1, alg: WRAP_ALG, iv: b64(iv), ciphertext: b64(ciphertext) },
      }),
    });
    return registered;
  }
  // Unwrap the recovery private key locally after one wallet signature.
  async function unlockPrivateKey() {
    const status = await keyStatus();
    if (!status.registered) throw new Error("Wallet recovery is not set up on this account yet.");
    const { wallet, network } = await requireSession();
    const signature = await signRecoveryMessage(network, wallet);
    const key = await wrapKey(signature, network, wallet);
    let plain;
    try {
      plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: unb64(status.wrapped_private_key.iv) }, key,
        unb64(status.wrapped_private_key.ciphertext));
    } catch {
      throw new Error("This wallet signature could not unwrap your recovery key. Use the same wallet that set recovery up; your full links still work.");
    }
    const recipient = JSON.parse(dec.decode(plain));
    if (!recipient.ml_kem_768_secret_key) throw new Error("Recovery key backup is incomplete.");
    return recipient;
  }
  // Seal a channel secret to the registered recovery key (setup first
  // if needed). Returns the ciphertext envelope to send at creation.
  async function sealSecret(secret, channelId) {
    const key = await ensureKey();
    const vault = await loadVault();
    return vault.encryptVaultSecret(
      { kind: "ownerz_channel_secret_v1", channel_id: channelId || null, secret },
      { ml_kem_768_public_key: key.public_key }, "pqc");
  }
  async function accessTokenFor(secret) {
    const digest = await crypto.subtle.digest(
      "SHA-512", enc.encode("ownerz-channel-access-v2:" + secret));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Quote, then save recovery for an existing/joined chat the user can
  // already open. Confirm shows the exact size x time price first.
  async function saveForChannel(channelId, secret, opts) {
    const envelope = await sealSecret(secret, channelId);
    const accessToken = await accessTokenFor(secret);
    const quote = await api("/api/private-channels/" + encodeURIComponent(channelId) + "/key-envelope/quote", {
      method: "POST",
      body: JSON.stringify({ access_token: accessToken, recovery_envelope: envelope }),
    });
    if (!(opts && opts.confirmed)
      && !confirm("Save wallet recovery for this chat? " + quote.credits
        + " credits (sealed key storage, size x remaining time). Ownerz stores ciphertext only and cannot read it; it is deleted when the chat expires.")) {
      return { saved: false, cancelled: true, quote };
    }
    const saved = await api("/api/private-channels/" + encodeURIComponent(channelId) + "/key-envelope", {
      method: "POST",
      body: JSON.stringify({ access_token: accessToken, recovery_envelope: envelope,
        replace: Boolean(opts && opts.replace) }),
    });
    return { saved: true, quote, result: saved };
  }
  // Recover the secret for one chat on any browser: fetch ciphertext,
  // sign once, decrypt locally. Returns the full link to open.
  async function openWithWallet(channelId) {
    const data = await api("/api/private-channels/" + encodeURIComponent(channelId) + "/key-envelope");
    const recipient = await unlockPrivateKey();
    const vault = await loadVault();
    const plain = await vault.decryptVaultSecret(data.recovery.envelope, recipient);
    if (!plain || plain.kind !== "ownerz_channel_secret_v1"
      || typeof plain.secret !== "string" || !/^[A-Za-z0-9_-]{4,256}$/.test(plain.secret)) {
      throw new Error("Recovered key did not contain a channel secret. Use the full link instead.");
    }
    return location.origin + "/channel/" + channelId + "#k=" + plain.secret;
  }

  // Secret Storage: opt-in BYOK keys/accesses sealed to the same
  // recovery key. Payload plaintext exists only in this tab; Ownerz
  // receives the envelope + metadata. Seeds/wallet keys refused here
  // and by server attestation/label policy.
  function assertStorablePayload(payload) {
    const text = JSON.stringify(payload || {});
    if (text.length > 4000) throw new Error("Secret Storage payload is too large (max ~4 KB).");
    if (/"(seed|mnemonic|private_key|wallet_private_key|secret_key)"\s*:/.test(text)) {
      throw new Error("Secret Storage refuses seeds and wallet private keys.");
    }
    return payload;
  }
  async function sealPayload(payload) {
    assertStorablePayload(payload);
    const key = await ensureKey();
    const vault = await loadVault();
    return vault.encryptVaultSecret(payload,
      { ml_kem_768_public_key: key.public_key }, "pqc");
  }
  async function saveToSecretStorage(opts) {
    const envelope = await sealPayload(opts.payload);
    const body = {
      kind: opts.kind, label: opts.label || "", provider_id: opts.provider_id || null,
      retention_days: opts.retention_days || 30, envelope,
      not_seed_or_wallet_key: true,
    };
    const quote = await api("/api/secret-storage/quote", {
      method: "POST", body: JSON.stringify(body),
    });
    if (!opts.confirmed && !confirm(
      "Save in Secret Storage? " + quote.credits + " credits for "
      + quote.retention_days + " days (size x retention). Sealed in your browser "
      + "to your recovery key; Ownerz stores ciphertext only and cannot read it. "
      + "Unlock needs your wallet signature. Deleted at expiry; extend in Expiry Center.")) {
      return { saved: false, cancelled: true, quote };
    }
    const saved = await api("/api/secret-storage", {
      method: "POST", body: JSON.stringify(body),
    });
    return { saved: true, quote, result: saved };
  }
  async function listSecretStorage() {
    return api("/api/secret-storage");
  }
  // Fetch ciphertext, sign once, decrypt locally. The payload returns
  // to tab memory only; callers wipe it on switch/lock/page leave.
  async function unlockSecretStorageItem(id) {
    const data = await api("/api/secret-storage/" + encodeURIComponent(id) + "/envelope");
    const recipient = await unlockPrivateKey();
    const vault = await loadVault();
    const plain = await vault.decryptVaultSecret(data.envelope, recipient);
    assertStorablePayload(plain);
    return { item: data, payload: plain };
  }
  async function deleteSecretStorageItem(id) {
    return api("/api/secret-storage/" + encodeURIComponent(id), { method: "DELETE" });
  }
  async function extendSecretStorageItem(id, days, confirmed) {
    const quote = await api("/api/secret-storage/" + encodeURIComponent(id) + "/extend", {
      method: "POST", body: JSON.stringify({ days, quote_only: true }),
    });
    if (!confirmed && !confirm("Extend Secret Storage by " + days + " days for "
      + quote.credits + " credits (size x retention)?")) {
      return { extended: false, cancelled: true, quote };
    }
    const result = await api("/api/secret-storage/" + encodeURIComponent(id) + "/extend", {
      method: "POST", body: JSON.stringify({ days }),
    });
    return { extended: true, quote, result };
  }
  // Per-member epoch wraps: seal the room epoch secret to one
  // member's ML-KEM-768 public key; open own wrap after wallet sign.
  async function sealEpochFor(publicKey, epochSecret, channelId, epoch) {
    const vault = await loadVault();
    return vault.encryptVaultSecret(
      { kind: "ownerz_channel_epoch_v1", channel_id: channelId, epoch, secret: epochSecret },
      { ml_kem_768_public_key: publicKey }, "pqc");
  }
  async function sealOwnEpoch(epochSecret, channelId, epoch) {
    const key = await ensureKey();
    return sealEpochFor(key.public_key, epochSecret, channelId, epoch);
  }
  async function openEpochWrap(envelope, channelId) {
    const recipient = await unlockPrivateKey();
    const vault = await loadVault();
    const plain = await vault.decryptVaultSecret(envelope, recipient);
    if (!plain || plain.kind !== "ownerz_channel_epoch_v1"
      || plain.channel_id !== channelId || typeof plain.secret !== "string") {
      throw new Error("Epoch wrap did not contain this room key. Ask an owner/admin to re-wrap it.");
    }
    return plain;
  }
  return { WRAP_ALG, PQC_ALG, keyStatus, ensureKey, sealSecret, saveForChannel, openWithWallet, accessTokenFor, sealPayload, saveToSecretStorage, listSecretStorage, unlockSecretStorageItem, deleteSecretStorageItem, extendSecretStorageItem, sealEpochFor, sealOwnEpoch, openEpochWrap };
})();
`;
