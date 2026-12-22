// Privacy Bridge popup execution client, injected into the /app page
// script. Testnet and mainnet (open when the server plan says so):
// every chain id, contract, and domain below comes from the server
// plan (pinned upstream/Circle config), never from user input, and a
// chain id outside the plan's known set is refused before any wallet
// prompt. Mainnet moves real USDC and says so before signing.
// Execution signs in the user's own EVM and Starknet wallets; Ownerz
// never sees a private key, seed, or viewing key. The recovery intent
// is created before anything is signed, the burn is recorded on it
// immediately, attestation polling resumes from that burn, and
// nothing ever re-pays. The legs are publicly linked; only the pool
// note is private. The pool fee is read live from the plan network's
// pool before signing.

export const PRIVACY_BRIDGE_CLIENT_JS = `
const PB_EVM_CHAIN_IDS = { 84532: "Base Sepolia", 11155111: "Ethereum Sepolia", 8453: "Base", 1: "Ethereum" };
const PB_EVM_MAINNET_CHAIN_IDS = { 8453: "Base", 1: "Ethereum" };
// Set from the server plan at run start; drives honest copy only.
let pbCtx = { starknetLabel: "Starknet Sepolia testnet", isMainnet: false, poolFeeStrk: "2" };
const PB_SELECTORS = {
  approve: "0x095ea7b3", allowance: "0xdd62ed3e", balanceOf: "0x70a08231",
  depositForBurn: "0x8e0250ee", depositForBurnWithHook: "0x779b432d",
  receiveMessage: "0x57ecfd28",
};
function pbWord(value) {
  // Exact uint256 only: a negative or overflowing value would silently
  // shift every following calldata word.
  const v = BigInt(value);
  if (v < 0n || v >= (1n << 256n)) throw new Error("Value out of uint256 range.");
  return v.toString(16).padStart(64, "0");
}
function pbAddressWord(address) {
  const clean = String(address).toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error("Invalid EVM address.");
  return clean.padStart(64, "0");
}
function pbBytes32Word(value) {
  const clean = String(value).toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{1,64}$/.test(clean)) throw new Error("Invalid bytes32 value.");
  return clean.padStart(64, "0");
}
function pbBytesTail(hex) {
  const clean = String(hex).toLowerCase().replace(/^0x/, "");
  // CCTP messages/attestations are well under 8 KiB; bound the calldata.
  if (clean.length > 16384 || !/^[0-9a-f]*$/.test(clean) || clean.length % 2) throw new Error("Invalid bytes value.");
  const padded = clean.padEnd(Math.ceil(clean.length / 64) * 64 || 0, "0");
  return pbWord(clean.length / 2) + padded;
}
function pbEncodeDepositForBurn(args) {
  const head = pbWord(args.amountMicroUsdc) + pbWord(args.destinationDomain) +
    pbBytes32Word(args.mintRecipient) + pbAddressWord(args.burnToken) +
    pbBytes32Word(args.destinationCaller || "0x0") + pbWord(args.maxFee || 0) +
    pbWord(args.minFinalityThreshold);
  if (!args.hookData) return PB_SELECTORS.depositForBurn + head;
  return PB_SELECTORS.depositForBurnWithHook + head + pbWord(256) + pbBytesTail(args.hookData);
}
function pbEncodeReceiveMessage(message, attestation) {
  const messageTail = pbBytesTail(message);
  return PB_SELECTORS.receiveMessage + pbWord(64) + pbWord(64 + messageTail.length / 2) +
    messageTail + pbBytesTail(attestation);
}
function pbHumanError(error) {
  const code = error && (error.code || (error.error && error.error.code));
  // Bounded echo: wallet errors can carry unbounded provider text.
  const message = String((error && error.message) || error || "").slice(0, 500);
  if (code === 4001 || /user (rejected|refused|denied)/i.test(message)) {
    return "You rejected the request in your wallet. Nothing was submitted for that step.";
  }
  if (/INSUFFICIENT_PRIVATE_BALANCE|insufficient.*(private|shielded)/i.test(message)) {
    return "Not enough shielded USDC (plus " + pbCtx.poolFeeStrk + " STRK shielded pool fee). Shield USDC and STRK on " + pbCtx.starknetLabel + " in Ready, wait about 10 blocks for the note to mature, then retry. Public balance does not count.";
  }
  if (/insufficient funds/i.test(message)) {
    return pbCtx.isMainnet
      ? "Insufficient mainnet funds for gas or USDC on the selected chain. Fund the wallet with real ETH and USDC, then retry. No bridge transfer started."
      : "Insufficient testnet funds for gas or USDC on the selected Sepolia chain. Fund the wallet with testnet ETH and USDC, then retry.";
  }
  return message || "Wallet request failed.";
}
async function pbEvmProvider() {
  // EIP-6963 discovery first so a Starknet wallet injecting an EVM
  // provider cannot shadow MetaMask; fall back to window.ethereum.
  const announced = [];
  const listener = (event) => { if (event.detail && event.detail.provider && announced.length < 32) announced.push(event.detail); };
  window.addEventListener("eip6963:announceProvider", listener);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((resolve) => setTimeout(resolve, 350));
  window.removeEventListener("eip6963:announceProvider", listener);
  const picked = announced.find((entry) => /metamask/i.test(String(entry.info && entry.info.name || ""))) || announced[0];
  const provider = (picked && picked.provider) || window.ethereum;
  if (!provider || typeof provider.request !== "function") {
    throw new Error("No EVM wallet detected. Install or unlock MetaMask (or another EVM wallet), allow this site, then retry. No funds moved.");
  }
  return provider;
}
async function pbConnectEvm(plan, scope, say) {
  const chainId = Number(plan.evm_chain_id);
  if (!PB_EVM_CHAIN_IDS[chainId]) {
    throw new Error("Refusing to sign: chain " + chainId + " is not a Privacy Bridge chain in the server plan. No funds moved.");
  }
  const isMainnet = !!PB_EVM_MAINNET_CHAIN_IDS[chainId];
  if (isMainnet && !plan.is_mainnet) {
    throw new Error("Refusing to sign on mainnet: the server plan is not a mainnet plan. No funds moved.");
  }
  const provider = await pbEvmProvider();
  say("Approve the EVM wallet connection on " + PB_EVM_CHAIN_IDS[chainId] +
    (isMainnet ? " (mainnet, real USDC)." : " (testnet)."));
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  const account = accounts && accounts[0];
  if (!account || !/^0x[0-9a-fA-F]{40}$/.test(String(account))) throw new Error("EVM wallet connected without a valid account. Allow this site in the wallet and retry.");
  const current = Number(await provider.request({ method: "eth_chainId" }));
  if (current !== chainId) {
    say("Approve switching your EVM wallet to " + PB_EVM_CHAIN_IDS[chainId] + "...");
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + chainId.toString(16) }] });
    } catch (error) {
      if (error && error.code === 4902) {
        // Only a bounded https RPC from the pinned server plan is ever
        // offered to the wallet; anything else fails closed.
        const rpcUrl = String(plan.execution_descriptor.evm_rpc_url || "");
        if (rpcUrl.length > 512 || !/^https:\\/\\//.test(rpcUrl)) throw new Error("Refusing to add a chain with an invalid RPC URL. No funds moved.");
        await provider.request({ method: "wallet_addEthereumChain", params: [{
          chainId: "0x" + chainId.toString(16),
          chainName: PB_EVM_CHAIN_IDS[chainId],
          nativeCurrency: { name: isMainnet ? "ETH" : "Sepolia ETH", symbol: "ETH", decimals: 18 },
          rpcUrls: [rpcUrl],
        }] });
      } else throw error;
    }
  }
  const after = Number(await provider.request({ method: "eth_chainId" }));
  if (after !== chainId) throw new Error("EVM wallet is not on " + PB_EVM_CHAIN_IDS[chainId] + ". Switch network in the wallet and retry. No funds moved.");
  return { provider, account };
}
async function pbEvmCall(provider, to, data) {
  const result = await provider.request({ method: "eth_call", params: [{ to, data }, "latest"] });
  if (String(result || "0x0").length > 130) throw new Error("EVM wallet returned an oversized call result.");
  return BigInt(result || "0x0");
}
async function pbWaitEvmReceipt(provider, txHash, scope, say, label) {
  for (let i = 0; i < 90; i++) {
    const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [txHash] });
    if (receipt) {
      if (receipt.status === "0x0") throw new Error(label + " reverted on-chain (" + txHash + "). No bridge transfer started from that transaction.");
      return receipt;
    }
    say(label + " submitted (" + txHash.slice(0, 14) + "...). Waiting for confirmation. Do not submit again.");
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  throw new Error(label + " is still pending (" + txHash + "). Check the wallet/explorer; do not submit again. Resume from the intent once it confirms.");
}
async function pbEvmSend(provider, account, to, data, scope, say, label, onHash) {
  say("Approve in your EVM wallet: " + label + ".");
  const txHash = await provider.request({ method: "eth_sendTransaction", params: [{ from: account, to, data }] });
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(txHash))) throw new Error("EVM wallet returned no transaction hash for " + label + ". Check wallet activity before retrying.");
  if (onHash) await onHash(txHash);
  await pbWaitEvmReceipt(provider, txHash, scope, say, label);
  return txHash;
}
async function pbConnectStarknet(plan, scope, say) {
  say("Detecting your Starknet wallet...");
  const mod = await import("/assets/wallet.js?v=0.32.1");
  const store = mod.createStore();
  let wallets = store.getWallets().slice(0, 16);
  for (let i = 0; i < 20 && !wallets.length; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (store._refreshInjectedWallets) store._refreshInjectedWallets();
    wallets = store.getWallets().slice(0, 16);
  }
  const wallet = wallets[0];
  if (!wallet) throw new Error("No Starknet wallet detected. Unlock Ready/Xverse, allow this site, then retry. No funds moved.");
  const descriptor = (plan && plan.execution_descriptor) || {};
  const rpcUrl = descriptor.starknet_rpc_url || "https://starknet-sepolia-rpc.publicnode.com";
  const label = descriptor.starknet_network_label || plan.starknet_network_label || "Starknet Sepolia testnet";
  const wantedFelt = descriptor.starknet_chain_id_felt || plan.starknet_chain_id_felt || "0x534e5f5345504f4c4941";
  const wantedName = descriptor.starknet_chain_id || plan.starknet_chain_id || "SN_SEPOLIA";
  const provider = new mod.RpcProvider({ nodeUrl: rpcUrl });
  say("Approve the Starknet wallet connection (" + label + "). Ownerz never asks for your viewing key.");
  const account = await mod.WalletAccountV6.connect(provider, wallet);
  if (!account || !account.address) throw new Error("Starknet wallet connected without an address. Allow this site and retry.");
  // Fail closed: every later step moves funds, so the plan network must
  // be positively verified (and re-verified after a switch) before
  // this connection is handed back. A wallet that cannot report its
  // chain, or a refused/failed switch, stops here with no funds moved.
  const feature = wallet.features && wallet.features["starknet:walletApi"];
  const request = feature && feature.request && feature.request.bind(feature);
  if (!request) {
    throw new Error("This Starknet wallet does not expose wallet_requestChainId, so Ownerz cannot verify it is on " + label + ". Update Ready/Xverse and reconnect. No funds moved.");
  }
  const onChain = (value) => String(value).toLowerCase() === wantedFelt || String(value) === wantedName;
  try {
    let chainId = await request({ type: "wallet_requestChainId" });
    if (!onChain(chainId)) {
      say("Approve switching your Starknet wallet to " + label + "...");
      await request({ type: "wallet_switchStarknetChain", params: { chainId: wantedFelt } });
      chainId = await request({ type: "wallet_requestChainId" });
      if (!onChain(chainId)) {
        throw new Error("Starknet wallet is not on " + label + ". Switch network in the wallet and retry. No funds moved.");
      }
    }
  } catch (error) {
    if (/not on /.test(String((error && error.message) || error))) throw error;
    throw new Error("Could not verify " + label + " in your wallet (" + pbHumanError(error) + "). No funds moved.");
  }
  return { account, provider };
}
async function pbPoolFee(conn, plan) {
  // Live get_fee_amount() on the plan network's pool, bounded and
  // fail-soft to the plan's labeled last-verified fee. The wallet
  // re-checks the exact fee before signing either way.
  const descriptor = (plan && plan.execution_descriptor) || {};
  const fallbackAtomic = BigInt(descriptor.pool_fee_strk_atomic ||
    (plan.is_mainnet ? "4500000000000000000" : "2000000000000000000"));
  const fmt = (atomic) => {
    const frac = String(atomic % (10n ** 18n)).padStart(18, "0").replace(/0+$/, "");
    return frac ? (atomic / (10n ** 18n)) + "." + frac : String(atomic / (10n ** 18n));
  };
  try {
    const result = await conn.provider.callContract({
      contractAddress: plan.contracts.pool, entrypoint: "get_fee_amount", calldata: [],
    });
    const parts = (result && (result.result || result)) || [];
    if (!Array.isArray(parts) || parts.length < 1 || parts.length > 2
      || parts.some((v) => String(v).length > 80)) throw new Error("bad fee");
    const atomic = BigInt(parts[0]) + (parts[1] ? BigInt(parts[1]) << 128n : 0n);
    if (atomic <= 0n || atomic > 1000n * (10n ** 18n)) throw new Error("fee out of range");
    return { atomic, display: fmt(atomic), source: "live_rpc" };
  } catch {
    return { atomic: fallbackAtomic, display: fmt(fallbackAtomic), source: "last_verified" };
  }
}
async function pbPollAttestation(intentId, scope, say) {
  // Bounded polling in the popup; the intent stays resumable after the
  // bound, from the same recorded burn, never by re-paying.
  for (let i = 0; i < 60; i++) {
    const data = await fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(intentId), {});
    const intent = data.intent || {};
    if (intent.status === "completed") return data;
    if (intent.status === "attestation_ready" && data.attestation && data.attestation.message && data.attestation.attestation) return data;
    say("Burn recorded on intent " + intentId + ". Waiting for the Circle attestation (status: " +
      (intent.attestation_status || intent.status || "pending") + "). Standard finality can take several minutes. " +
      "You can close this and resume with the intent ID; never re-pay.");
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  throw new Error("Circle attestation is still pending for intent " + intentId +
    ". Nothing is lost: resume later with this intent ID in the Resume field. The recorded burn is verified, never re-paid.");
}

function pbFelt(value) {
  const v = BigInt(value);
  if (v < 0n || v >= (1n << 251n)) throw new Error("Value out of felt range.");
  return "0x" + v.toString(16);
}
function pbU256(value) {
  const v = BigInt(value);
  if (v < 0n || v >= (1n << 256n)) throw new Error("Value out of uint256 range.");
  return [pbFelt(v & ((1n << 128n) - 1n)), pbFelt(v >> 128n)];
}
function pbByteArrayCalldata(hex) {
  // Cairo ByteArray: [full 31-byte words count, words..., pending word, pending len]
  const clean = String(hex).toLowerCase().replace(/^0x/, "");
  if (clean.length > 16384 || !/^[0-9a-f]*$/.test(clean) || clean.length % 2) throw new Error("Invalid attested bytes from Circle.");
  const bytes = clean.length / 2;
  const full = Math.floor(bytes / 31);
  const out = [String(full)];
  for (let i = 0; i < full; i++) out.push("0x" + clean.slice(i * 62, (i + 1) * 62));
  const rest = clean.slice(full * 62);
  out.push(rest ? "0x" + rest : "0x0", String(rest.length / 2));
  return out;
}
async function pbWaitStarknet(provider, txHash, say, label) {
  for (let i = 0; i < 60; i++) {
    try {
      const receipt = await provider.getTransactionReceipt(txHash);
      const status = String((receipt && (receipt.execution_status || receipt.status)) || "");
      if (/SUCCEEDED|ACCEPTED/i.test(status)) return receipt;
      if (/REVERTED|REJECTED/i.test(status)) throw new Error(label + " reverted on " + pbCtx.starknetLabel + " (" + txHash + ").");
    } catch (error) {
      if (/reverted/i.test(String((error && error.message) || error))) throw error;
    }
    say(label + " submitted (" + txHash.slice(0, 14) + "...). Waiting for Starknet confirmation. Do not submit again.");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error(label + " is still pending (" + txHash + "). Check wallet activity; do not submit again. Resume from the intent once it confirms.");
}
async function pbStarknetExecute(conn, calls, say, label) {
  say("Approve in your Starknet wallet: " + label + ".");
  let submitted;
  try { submitted = await conn.account.execute(calls); }
  catch (error) { throw new Error(pbHumanError(error)); }
  const txHash = (submitted && (submitted.transaction_hash || submitted.transactionHash)) || "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error("Starknet wallet returned no transaction hash for " + label + ". Check wallet activity before retrying.");
  await pbWaitStarknet(conn.provider, txHash, say, label);
  return txHash;
}
async function pbStrk20Invoke(conn, actions, say, label) {
  if (typeof conn.account.strk20InvokeTransaction !== "function") {
    throw new Error("This Starknet wallet does not expose the STRK20 Wallet API. Update Ready/Xverse and reconnect. No funds were sent by this step.");
  }
  say("Approve in your Starknet wallet: " + label + ". Proving can take a while.");
  let submitted;
  try { submitted = await conn.account.strk20InvokeTransaction(actions); }
  catch (error) {
    if (!/NOT_REGISTERED|not registered/i.test(String((error && error.message) || error))) throw new Error(pbHumanError(error));
    say("Registering in the STRK20 pool first. Approve in your wallet.");
    await conn.account.strk20InvokeTransaction([{ type: "register" }]);
    say("Registered. Approve now: " + label + ".");
    try { submitted = await conn.account.strk20InvokeTransaction(actions); }
    catch (error2) { throw new Error(pbHumanError(error2)); }
  }
  const txHash = (submitted && (submitted.transaction_hash || submitted.transactionHash)) || "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error("Starknet wallet returned no transaction hash for " + label + ". Check wallet activity before retrying.");
  await pbWaitStarknet(conn.provider, txHash, say, label);
  return txHash;
}
async function pbPublicUsdcBalance(conn, usdcAddress) {
  try {
    const result = await conn.provider.callContract({
      contractAddress: usdcAddress, entrypoint: "balance_of", calldata: [conn.account.address],
    });
    const parts = (result && (result.result || result)) || [];
    if (String(parts[0] || 0).length > 80 || String(parts[1] || 0).length > 80) return null;
    return BigInt(parts[0] || 0) + (BigInt(parts[1] || 0) << 128n);
  } catch { return null; }
}
async function pbRecordBurn(intentId, burnTxHash) {
  await fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(intentId) + "/burn", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ burn_tx_hash: burnTxHash }),
  });
}
async function pbComplete(intentId, claimTxHash) {
  return fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(intentId) + "/complete", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ claim_tx_hash: claimTxHash }),
  });
}
async function pbRunBridge(params, scope) {
  const say = (text) => setStatus(text, scope);
  // Exact decimal money only (no float path): at most 6 decimal places,
  // matching micro-USDC. The server plan remains authoritative.
  const checkAmountUsd = (value) => {
    if (!/^\\d{1,12}(\\.\\d{1,6})?$/.test(String(value)) || Number(value) <= 0) {
      throw new Error("Amount must be an exact USDC amount with at most 6 decimal places.");
    }
  };
  if (params.resume_intent_id && String(params.resume_intent_id).length > 128) {
    throw new Error("Intent ID is too long.");
  }
  if (!params.resume_intent_id) checkAmountUsd(params.amount_usd);
  let intent, plan;
  if (params.resume_intent_id) {
    say("Loading intent " + params.resume_intent_id + " and checking its recorded burn...");
    const data = await fetchJson("/api/privacy-bridge/intents/" + encodeURIComponent(params.resume_intent_id), {});
    intent = data.intent;
    if (intent.status === "completed") {
      return "Privacy Bridge intent " + intent.intent_id + " is already completed. Claim tx: " + intent.claim_tx_hash +
        ". The attested message was claimed once; do not replay it.";
    }
    const planned = await fetchJson("/api/privacy-bridge/plan", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ direction: intent.direction, evm_chain: intent.evm_chain, amount_usd: intent.amount_usd }),
    });
    plan = planned.plan;
  } else {
    say("Creating the recovery intent before anything is signed...");
    const data = await fetchJson("/api/privacy-bridge/intents", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ direction: params.direction, evm_chain: params.evm_chain,
        amount_usd: params.amount_usd, idempotency_key: "web-pb-" + crypto.randomUUID() }),
    });
    intent = data.intent; plan = data.plan;
  }
  checkAmountUsd(plan.amount_usd);
  if (typeof plan.amount_micro_usdc === "number" && !Number.isSafeInteger(plan.amount_micro_usdc)) {
    throw new Error("Plan amount is not an exact integer. No funds moved.");
  }
  const amount = BigInt(plan.amount_micro_usdc);
  if (amount <= 0n) throw new Error("Plan amount must be positive. No funds moved.");
  const contracts = plan.contracts;
  pbCtx = {
    starknetLabel: plan.starknet_network_label ||
      (plan.is_mainnet ? "Starknet mainnet" : "Starknet Sepolia testnet"),
    isMainnet: !!plan.is_mainnet,
    poolFeeStrk: (plan.execution_descriptor && plan.execution_descriptor.pool_fee_strk) ||
      (plan.is_mainnet ? "4.5" : "2"),
  };
  const head = "Privacy Bridge intent " + intent.intent_id + ": " + plan.amount_usd + " USDC, " +
    plan.direction + ", " + plan.evm_chain + " <-> " + pbCtx.starknetLabel +
    (plan.is_mainnet ? " (mainnet, real USDC)" : " (testnet)") + ".\\n";
  const linked = "\\nHonest limit: these wallet legs are publicly linked (EVM address, Starknet address, amount, timing). " +
    "Only the STRK20 pool note is private; the upstream anonymizer engine is gated on GitHub Packages/prover/paymaster access.";

  if (plan.direction === "evm_to_pool") {
    if (!intent.burn_tx_hash) {
      const sn = await pbConnectStarknet(plan, scope, say);
      const evm = await pbConnectEvm(plan, scope, say);
      const balance = await pbEvmCall(evm.provider, contracts.evm_usdc,
        PB_SELECTORS.balanceOf + pbAddressWord(evm.account));
      if (balance < amount) throw new Error("Not enough USDC on " + plan.execution_descriptor.evm_chain_name +
        ": wallet holds " + balance + " micro-USDC, need " + amount + ". " + (plan.is_mainnet ? "Fund real USDC and retry. Intent " : "Fund testnet USDC and retry. Intent ") +
        intent.intent_id + " has no burn recorded, so retrying is safe.");
      const allowance = await pbEvmCall(evm.provider, contracts.evm_usdc,
        PB_SELECTORS.allowance + pbAddressWord(evm.account) + pbAddressWord(contracts.evm_token_messenger_v2));
      if (allowance < amount) {
        await pbEvmSend(evm.provider, evm.account, contracts.evm_usdc,
          PB_SELECTORS.approve + pbAddressWord(contracts.evm_token_messenger_v2) + pbWord(amount),
          scope, say, "approve " + plan.amount_usd + " USDC to Circle TokenMessengerV2");
      }
      const burnData = pbEncodeDepositForBurn({
        amountMicroUsdc: amount, destinationDomain: plan.starknet_cctp_domain,
        mintRecipient: sn.account.address, burnToken: contracts.evm_usdc,
        destinationCaller: "0x0", maxFee: 0,
        minFinalityThreshold: plan.execution_descriptor.cctp.min_finality_threshold,
      });
      const burnTx = await pbEvmSend(evm.provider, evm.account, contracts.evm_token_messenger_v2, burnData,
        scope, say, "burn " + plan.amount_usd + " USDC over CCTP V2 toward " + pbCtx.starknetLabel,
        async (hash) => { await pbRecordBurn(intent.intent_id, hash); intent.burn_tx_hash = hash; });
      say("Burn confirmed and recorded on intent " + intent.intent_id + " (" + burnTx + "). Polling Circle attestation...");
    }
    const attested = await pbPollAttestation(intent.intent_id, scope, say);
    if (attested.intent.status === "completed") return head + "Already completed. Claim tx: " + attested.intent.claim_tx_hash + linked;
    const sn = await pbConnectStarknet(plan, scope, say);
    const claimTx = await pbStarknetExecute(sn, [{
      contractAddress: contracts.starknet_message_transmitter, entrypoint: "receive_message",
      calldata: [...pbByteArrayCalldata(attested.attestation.message), ...pbByteArrayCalldata(attested.attestation.attestation)],
    }], say, "claim the CCTP mint on " + pbCtx.starknetLabel + " (receive_message)");
    await pbComplete(intent.intent_id, claimTx);
    let shieldLine;
    try {
      const shieldTx = await pbStrk20Invoke(sn,
        [{ type: "deposit", token: contracts.starknet_usdc, amount: pbFelt(amount) }],
        say, "shield " + plan.amount_usd + " USDC into the STRK20 pool");
      shieldLine = "Shielded into the STRK20 pool. Shield tx: " + shieldTx +
        ". The note matures after about 10 blocks; shielded balance can then fund Ownerz credits privately.";
    } catch (error) {
      shieldLine = "Mint claimed but shielding did not complete (" + pbHumanError(error) +
        "). Your USDC is public in your Starknet wallet; shield it manually in Ready (Privacy / shield). Nothing is lost.";
    }
    return head + "Burn tx: " + intent.burn_tx_hash + "\\nMint claim tx: " + claimTx + "\\n" + shieldLine + linked;
  }

  // pool_to_evm
  if (!intent.burn_tx_hash) {
    const sn = await pbConnectStarknet(plan, scope, say);
    let destination = (params.evm_address || "").trim();
    if (!destination) {
      const evm = await pbConnectEvm(plan, scope, say);
      destination = evm.account;
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(destination)) throw new Error("Destination EVM address is invalid.");
    const publicBalance = await pbPublicUsdcBalance(sn, contracts.starknet_usdc);
    const poolFee = await pbPoolFee(sn, plan);
    pbCtx.poolFeeStrk = poolFee.display;
    if (publicBalance === null || publicBalance < amount) {
      if (typeof sn.account.strk20Balances === "function") {
        say("Checking shielded USDC and STRK in your wallet (approve the balance read)...");
        try {
          const entries = await Promise.race([
            sn.account.strk20Balances([contracts.starknet_usdc, contracts.starknet_strk]),
            new Promise((_, reject) => setTimeout(() => reject(new Error("Shielded balance check timed out. Approve the balance read in your wallet, then retry. No funds moved.")), 120000)),
          ]);
          const byToken = new Map((entries || []).slice(0, 16)
            .filter((en) => /^\\d{1,78}$/.test(String(en.balance)))
            .map((en) => [String(en.token).toLowerCase(), BigInt(en.balance)]));
          const shieldedUsdc = byToken.get(String(contracts.starknet_usdc).toLowerCase()) || 0n;
          const shieldedStrk = byToken.get(String(contracts.starknet_strk).toLowerCase()) || 0n;
          if (shieldedUsdc < amount) throw new Error("Not enough shielded USDC: need " + plan.amount_usd +
            " USDC shielded plus " + poolFee.display + " STRK shielded pool fee. Shield in Ready, wait about 10 blocks, then retry. No funds moved.");
          if (shieldedStrk < poolFee.atomic) throw new Error("Not enough shielded STRK for the " + poolFee.display + " STRK pool fee (" + (poolFee.source === "live_rpc" ? "read live from the pool" : "last-verified fee") + "). Shield STRK on " + pbCtx.starknetLabel + " in Ready, wait about 10 blocks, then retry. No funds moved.");
        } catch (error) {
          if (/Not enough|timed out/i.test(String((error && error.message) || error))) throw error;
          say("Could not preflight shielded balance (" + pbHumanError(error) + "). The wallet will check before submitting.");
        }
      }
      await pbStrk20Invoke(sn,
        [{ type: "withdraw", token: contracts.starknet_usdc, amount: pbFelt(amount), recipient: sn.account.address }],
        say, "unshield " + plan.amount_usd + " USDC to your Starknet address (plus " + poolFee.display + " STRK pool fee)");
    } else {
      say("Public Starknet USDC already covers " + plan.amount_usd + " USDC, so the unshield step is skipped.");
    }
    const burnTx = await pbStarknetExecute(sn, [
      { contractAddress: contracts.starknet_usdc, entrypoint: "approve",
        calldata: [contracts.starknet_token_messenger_minter, ...pbU256(amount)] },
      { contractAddress: contracts.starknet_token_messenger_minter, entrypoint: "deposit_for_burn",
        calldata: [...pbU256(amount), String(plan.evm_cctp_domain), ...pbU256(BigInt(destination)),
          contracts.starknet_usdc, ...pbU256(0), ...pbU256(0),
          String(plan.execution_descriptor.cctp.min_finality_threshold)] },
    ], say, "approve and burn " + plan.amount_usd + " USDC over CCTP V2 toward " + destination);
    await pbRecordBurn(intent.intent_id, burnTx);
    intent.burn_tx_hash = burnTx;
    say("Burn confirmed and recorded on intent " + intent.intent_id + " (" + burnTx + "). Polling Circle attestation...");
  }
  const attested = await pbPollAttestation(intent.intent_id, scope, say);
  if (attested.intent.status === "completed") return head + "Already completed. Mint tx: " + attested.intent.claim_tx_hash + linked;
  const evm = await pbConnectEvm(plan, scope, say);
  const mintTx = await pbEvmSend(evm.provider, evm.account, contracts.evm_message_transmitter_v2,
    pbEncodeReceiveMessage(attested.attestation.message, attested.attestation.attestation),
    scope, say, "claim the CCTP mint on " + plan.execution_descriptor.evm_chain_name + " (receiveMessage)");
  await pbComplete(intent.intent_id, mintTx);
  return head + "Burn tx: " + intent.burn_tx_hash + "\\nMint tx: " + mintTx +
    " (" + plan.execution_descriptor.evm_explorer_tx_url + mintTx + ")\\nUSDC minted to the destination EVM wallet." + linked;
}
`;
