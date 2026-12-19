// Manual web runner: the same tools agents call over MCP, usable directly
// in the browser with a wallet account and prepaid credits. Hosted tools
// upload plaintext to the Worker (declared, never called end-to-end
// encrypted); palette and MP4-to-MP3 run locally in this tab and never
// upload the file.

export function appPage(origin: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ownerz App — run tools in your browser</title>
<meta name="description" content="Run private Ownerz tools directly in your browser: upload a file, see the quote, pay with credits, download the result.">
<link rel="icon" type="image/png" href="/assets/ownerz-butterfly-favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@600;700;800&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:dark;--ink:#eef2ff;--muted:#cbd6f5;--line:#43508a;--panel:rgba(8,12,34,.82);--accent:#8fd8ff}
*{box-sizing:border-box}html,body{overflow-x:hidden}
body{margin:0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:linear-gradient(90deg,rgba(3,5,20,.94),rgba(5,10,42,.78) 46%,rgba(5,7,22,.35)),linear-gradient(180deg,rgba(5,7,22,.18),rgba(5,7,22,.9) 78%,#050716),url("/assets/ownerz_cosmic_background.png") center top/cover fixed no-repeat #050716;min-height:100vh}
main{max-width:1040px;margin:auto;padding:28px 20px 64px}
.brand{display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap}
.brand img{width:min(260px,62vw);height:auto}
.nav{display:flex;flex-wrap:wrap;gap:10px 16px}.nav a{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);text-decoration:none;padding:10px 2px}
.tag{font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:var(--accent)}
h1,h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase}
h1{font-size:clamp(30px,6vw,54px);line-height:1.05;margin:8px 0 14px}
h2{font-size:16px;letter-spacing:.04em;margin:0 0 10px}
.hero{padding:40px 0 10px;max-width:820px}.hero p{color:#dbe4ff;line-height:1.55;font-size:17px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:22px;backdrop-filter:blur(14px);margin:16px 0}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:760px){.grid{grid-template-columns:1fr}main{padding:18px 14px 48px}.card{padding:16px}}
label{display:block;font-family:"IBM Plex Mono",monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted);margin:16px 0 8px}
select,input,textarea{width:100%;background:#050716;color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:13px 15px;font-size:16px;min-height:48px;font-family:Inter,sans-serif}
textarea{min-height:150px;resize:vertical}
button{font-family:"IBM Plex Mono",monospace;text-transform:uppercase;letter-spacing:.14em;font-size:12px;background:#eef2ff;color:#07102e;border:0;border-radius:999px;padding:14px 22px;font-weight:700;cursor:pointer;min-height:48px;touch-action:manipulation}
button.secondary{background:transparent;color:var(--ink);border:1px solid var(--line)}
button:disabled{opacity:.5;cursor:not-allowed}
.actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:18px 0 0}
@media(max-width:640px){.actions{display:grid;grid-template-columns:1fr}.actions button{width:100%}}
.small{font-size:13px;color:var(--muted);line-height:1.6;overflow-wrap:anywhere}
.status{color:var(--accent);line-height:1.6;overflow-wrap:anywhere}
pre{background:#050716;border:1px solid #2d3972;border-radius:12px;padding:14px;overflow:auto;white-space:pre-wrap;word-break:break-word;max-height:420px}
.badge{display:inline-block;border:1px solid rgba(143,216,255,.55);border-radius:999px;padding:4px 11px;font-family:"IBM Plex Mono",monospace;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);margin-right:8px}
.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:12px;margin:14px 0}
.swatch{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:#050716}
.swatch i{display:block;height:64px}.swatch span{display:block;padding:9px 11px;font-family:"IBM Plex Mono",monospace;font-size:12px}
a{color:var(--accent)}
</style>
</head>
<body>
<main>
  <header class="brand">
    <a href="/"><img src="/assets/ownerz_logotype.webp" width="900" height="324" alt="Ownerz"></a>
    <nav class="nav" aria-label="Ownerz"><a href="/">Home</a><a href="/app">App</a><a href="/pricing">Pricing</a><a href="/developers">Developers</a><a href="/status">Status</a></nav>
  </header>
  <section class="hero">
    <p class="tag">// Web app · no agent required</p>
    <h1>Run the tools yourself.</h1>
    <p>Upload a file or paste text, see the exact quote, run it with your credits, and download the result with a signed receipt. Same tools, same pricing as the MCP registry for agents.</p>
    <p class="small"><strong>Honest privacy:</strong> hosted tools upload your file or text to the Ownerz Worker, which sees plaintext ephemerally in memory; the input is not stored and the result stays encrypted for one hour. That is not end-to-end encryption. Tools marked <strong>local</strong> run entirely in this browser tab and never upload the file. Payment can be private via STRK20 on the home page.</p>
  </section>

  <section class="card" aria-label="Account">
    <h2>Account</h2>
    <p class="small" id="accountStatus">Checking this browser session...</p>
    <div class="actions">
      <select id="walletSelect" aria-label="Choose Starknet wallet" style="width:auto;flex:1 1 180px"><option value="">Detecting wallets...</option></select>
      <button id="connectWallet" type="button">Connect wallet</button>
      <a href="/?returnTo=/app"><button type="button" class="secondary">Add credits</button></a>
      <button id="refreshBalance" class="secondary" type="button">Refresh balance</button>
      <button id="disconnectWallet" class="secondary" type="button" hidden>Disconnect</button>
    </div>
    <p class="small">Sign once and your session lasts 7 days on this browser, shared between the home page and this app. No extra login here, and reconnecting does not ask you to sign again.</p>
    <label for="apiKeyInput">Or paste an existing Ownerz API key (stays in this tab session)</label>
    <input id="apiKeyInput" type="password" autocomplete="off" placeholder="ownerz_...">
    <div class="actions"><button id="useKey" class="secondary" type="button">Use this key</button></div>
  </section>

  <div class="grid">
    <section class="card" aria-label="Tool runner">
      <h2>1 · Choose a tool</h2>
      <label for="toolSelect">Tool</label>
      <select id="toolSelect"></select>
      <p class="small" id="toolInfo"></p>
      <div id="fileRow">
        <label for="fileInput" id="fileLabel">File</label>
        <input id="fileInput" type="file">
      </div>
      <div id="textRow">
        <label for="textInput" id="textLabel">Text</label>
        <textarea id="textInput" placeholder="Paste text here"></textarea>
      </div>
      <div id="titleRow" hidden>
        <label for="titleInput">PDF title (optional)</label>
        <input id="titleInput" type="text" maxlength="120" placeholder="Ownerz document">
      </div>
      <div class="actions">
        <button id="quoteButton" class="secondary" type="button">See quote</button>
        <button id="runButton" type="button">Run tool</button>
      </div>
      <p class="status" id="runStatus" role="status" aria-live="polite"></p>
    </section>

    <section class="card" aria-label="Result">
      <h2>2 · Result</h2>
      <p class="small" id="resultEmpty">Your result, balance after the run, and the signed receipt appear here. Results are downloadable and stay available for one hour.</p>
      <div id="resultBox" hidden>
        <div class="swatches" id="swatches" hidden></div>
        <pre id="resultText"></pre>
        <div class="actions">
          <button id="downloadButton" type="button" hidden>Download result</button>
          <button id="copyButton" class="secondary" type="button" hidden>Copy result</button>
        </div>
        <p class="small" id="receiptInfo"></p>
        <details><summary class="small">Signed receipt (JSON)</summary><pre id="receiptJson"></pre></details>
      </div>
    </section>
  </div>

  <section class="card">
    <h2>Agents get the same tools</h2>
    <p class="small">Everything here is also callable over MCP at <code>${origin}/mcp</code> and HTTP at <code>/api/run</code>, with the same credits and receipts. Catalog: <a href="/api/catalog">/api/catalog</a> · Agent entry point: <a href="/llms.txt">/llms.txt</a></p>
  </section>
</main>
<script>
const TOOLS = [
  { id:"pdf_to_text", label:"PDF to text · from 10 credits", kind:"file", accept:".pdf,application/pdf", field:"pdf_base64", info:"Hosted. Extracts text from a PDF up to 5 MB / 100 pages. The Worker sees the document ephemerally." },
  { id:"text_to_pdf", label:"Text to PDF · from 8 credits", kind:"text", info:"Hosted. Creates a clean PDF from your text, downloadable below." },
  { id:"redact_pii", label:"Redact personal data · from 5 credits", kind:"text", info:"Hosted. Deterministic redaction of emails, phones, cards, and URL tokens." },
  { id:"summarize", label:"Extractive summary · from 12 credits", kind:"text", info:"Hosted. Deterministic summary, no external AI provider sees your text." },
  { id:"extract_palette_local", label:"Color palette · free · local", kind:"file", accept:"image/*", local:true, info:"Local. Palette is extracted in this tab with canvas for any image format. The file never uploads. Agents get extract_palette for PNG over MCP." },
  { id:"mp4_to_mp3_local", label:"MP4 to MP3 · free · local", kind:"file", accept:"video/mp4,.mp4,.mov,.webm", local:true, info:"Local. Audio is extracted in this tab with ffmpeg.wasm loaded on demand from a public CDN (about 31 MB, GPL core). Your video never uploads; only the converter code downloads." },
  { id:"remove_background", label:"Remove background · 5 credits · gated", kind:"file", accept:"image/*", field:"image_base64", gated:true, info:"Gated. Needs a segmentation model (Cloudflare Images, declared processor). Not enabled yet, so running it charges nothing." },
  { id:"clean_metadata", label:"Clean metadata · free", kind:"fileOrText", accept:"image/jpeg,image/png,.jpg,.jpeg,.png,.txt,.md", info:"Hosted free. Strips EXIF/XMP from JPEG, text chunks from PNG, or frontmatter from text." },
  { id:"secret_scan", label:"Secret scan · free", kind:"text", info:"Hosted free. Finds likely secrets without echoing their values." },
  { id:"detect_pii", label:"Detect personal data · free", kind:"text", info:"Hosted free. Reports types and locations, never the values." },
  { id:"json_validate_repair", label:"JSON validate & repair · free", kind:"text", info:"Hosted free. Repairs common JSON mistakes deterministically." },
  { id:"verify_receipt", label:"Verify receipt · free", kind:"text", info:"Hosted free. Paste a signed Ownerz receipt JSON to verify it." },
];
const $ = (id) => document.querySelector(id);
const select = $("#toolSelect");
for (const tool of TOOLS) { const option = document.createElement("option"); option.value = tool.id; option.textContent = tool.label; select.append(option); }
let download = null;
function currentTool() { return TOOLS.find((tool) => tool.id === select.value); }
function renderTool() {
  const tool = currentTool();
  $("#toolInfo").innerHTML = '<span class="badge">' + (tool.local ? "Local · no upload" : tool.gated ? "Gated" : "Hosted") + "</span>" + tool.info;
  $("#fileRow").hidden = tool.kind === "text";
  $("#textRow").hidden = tool.kind === "file";
  $("#titleRow").hidden = tool.id !== "text_to_pdf";
  $("#fileInput").accept = tool.accept || "";
  $("#quoteButton").textContent = tool.local ? "Quote: free (local)" : "See quote";
  $("#runButton").textContent = tool.local ? "Run locally" : "Run tool";
}
select.addEventListener("change", renderTool); renderTool();
function apiKey() { try { return sessionStorage.getItem("ownerz_session_key") || ""; } catch { return ""; } }
let sessionActive = false;
let sessionWallet = "";
function authHeaders(extra) { const key = sessionActive ? "" : apiKey(); return { "x-ownerz-csrf": "1", ...(key ? { authorization: "Bearer " + key } : {}), ...(extra || {}) }; }
function sameWallet(a, b) { try { return Boolean(a && b) && BigInt(a) === BigInt(b); } catch { return false; } }
function setStatus(text) { $("#runStatus").textContent = text; }
async function fetchJson(url, options) {
  const response = await fetch(url, { ...options, headers: { ...authHeaders(), ...(options?.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || data.title || ("Request failed (" + response.status + ")"));
  return data;
}
async function refreshBalance() {
  try {
    const sess = await fetchJson("/api/session", { headers: { authorization: "" } });
    if (sess.authenticated) {
      sessionActive = true; sessionWallet = sess.wallet_address || "";
      $("#disconnectWallet").hidden = false;
      $("#connectWallet").textContent = "Wallet session active";
      $("#accountStatus").textContent = "Connected as " + String(sessionWallet).slice(0, 10) + "... Balance: " + sess.available_credits + " credits (100 credits = USD 1 reference). Session shared with the home page; no signature needed here.";
      return sess.available_credits;
    }
  } catch {}
  sessionActive = false; sessionWallet = "";
  const key = apiKey();
  if (!key) { $("#accountStatus").textContent = "Not connected yet. Connect your wallet above (100 welcome + 25 trial credits), or paste an API key. Local free tools work without an account."; return null; }
  try {
    const data = await fetchJson("/api/balance", {});
    $("#accountStatus").textContent = "Connected with API key. Balance: " + data.available_credits + " credits (100 credits = USD 1 reference).";
    return data.available_credits;
  } catch (error) { $("#accountStatus").textContent = "API key not accepted: " + error.message + " Connect your wallet above instead."; return null; }
}
// Inline wallet connect: same sign-once session as the home page, no
// redirect. If the shared cookie session already covers this wallet,
// connecting the wallet extension is enough and nothing is signed.
let appWallets = [];
let walletModulesPromise = null;
function loadWalletModules() {
  if (!walletModulesPromise) walletModulesPromise = import("/assets/wallet.js?v=0.12.0");
  return walletModulesPromise;
}
async function refreshAppWallets() {
  try {
    const mod = await loadWalletModules();
    const store = mod.createStore();
    const found = [...store.getWallets()];
    for (const key of Object.getOwnPropertyNames(window)) {
      if (!key.startsWith("starknet")) continue;
      const provider = window[key];
      if (!provider || typeof provider !== "object" || typeof provider.request !== "function") continue;
      if (found.some((w) => String(w.name || "").toLowerCase().includes(key.includes("xverse") ? "xverse" : "ready"))) continue;
      try {
        found.push(new mod.StarknetInjectedWallet({
          id: provider.id || key, name: provider.name || (key.includes("xverse") ? "Xverse" : "Ready"),
          version: provider.version || "1.0.0",
          icon: provider.icon || "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
          request: provider.request.bind(provider),
          on: typeof provider.on === "function" ? provider.on.bind(provider) : () => {},
          off: typeof provider.off === "function" ? provider.off.bind(provider) : () => {},
        }));
      } catch {}
    }
    appWallets = found;
    const select = $("#walletSelect");
    select.innerHTML = appWallets.length ? "" : '<option value="">No Starknet wallet detected</option>';
    appWallets.forEach((wallet, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = wallet.name || wallet.id || ("Wallet " + (index + 1));
      select.append(option);
    });
  } catch { $("#walletSelect").innerHTML = '<option value="">Wallet detection failed</option>'; }
}
function normalizeSignatureApp(input) {
  let value = input;
  for (let depth = 0; depth < 4; depth++) {
    if (Array.isArray(value)) break;
    if (value && typeof value === "object") {
      if ("signature" in value) { value = value.signature; continue; }
      if ("result" in value) { value = value.result; continue; }
      if ("r" in value && "s" in value) { value = [value.r, value.s]; break; }
      const keys = Object.keys(value);
      if (keys.length && keys.every((k) => /^[0-9]+$/.test(k))) { value = keys.sort((a, b) => Number(a) - Number(b)).map((k) => value[k]); break; }
    }
    break;
  }
  if (!Array.isArray(value) || !value.length) throw new Error("Wallet returned an unsupported signature. Retry Connect.");
  return value.flatMap((part) => Array.isArray(part) ? part : [part]).map((part) => "0x" + BigInt(part).toString(16));
}
async function connectWalletInline() {
  const button = $("#connectWallet");
  button.disabled = true;
  try {
    await refreshAppWallets();
    const wallet = appWallets[Number($("#walletSelect").value || 0)];
    if (!wallet) throw new Error("No Starknet wallet detected. Unlock Ready/Xverse, allow this site, then retry.");
    const mod = await loadWalletModules();
    $("#accountStatus").textContent = "Approve the connection in " + (wallet.name || "your wallet") + "...";
    const provider = new mod.RpcProvider({ nodeUrl: "https://starknet-sepolia-rpc.publicnode.com" });
    const account = await mod.WalletAccountV6.connect(provider, wallet);
    if (!account?.address) throw new Error("Wallet connected without an address. Allow this site in the wallet and retry.");
    const sess = await fetchJson("/api/session", { headers: { authorization: "" } }).catch(() => null);
    if (sess?.authenticated && sameWallet(sess.wallet_address, account.address)) {
      await refreshBalance();
      setStatus("Wallet connected. Your saved session covers this wallet, so no signature was needed.");
      return;
    }
    $("#accountStatus").textContent = "Connected " + account.address.slice(0, 10) + "... Sign the Ownerz challenge once; the session then lasts 7 days across home and app.";
    const challenge = await fetchJson("/api/wallet/challenge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet_address: account.address }) });
    const signature = normalizeSignatureApp(await account.signMessage(challenge.typed_data));
    const issued = await fetchJson("/api/wallet/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge_id: challenge.challenge_id, wallet_address: account.address, signature }) });
    await refreshBalance();
    setStatus("Wallet verified. Balance: " + issued.balance_credits + " credits. Session saved; reconnecting will not ask you to sign again. Your MCP API key is available on the home page developer details after signing there, or paste an existing key below.");
  } catch (error) {
    $("#accountStatus").textContent = "Connect stopped: " + error.message;
  } finally { button.disabled = false; }
}
$("#connectWallet").addEventListener("click", connectWalletInline);
$("#disconnectWallet").addEventListener("click", async () => {
  try { await fetchJson("/api/session/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); } catch {}
  sessionActive = false; sessionWallet = "";
  $("#disconnectWallet").hidden = true;
  $("#connectWallet").textContent = "Connect wallet";
  $("#accountStatus").textContent = "Disconnected. The session was revoked on the server for both home and app; connecting again asks for one signature.";
});
refreshAppWallets();
$("#refreshBalance").addEventListener("click", refreshBalance);
$("#useKey").addEventListener("click", () => {
  const key = $("#apiKeyInput").value.trim();
  if (!key) return;
  try { sessionStorage.setItem("ownerz_session_key", key); } catch {}
  $("#apiKeyInput").value = "";
  refreshBalance();
});
refreshBalance();
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
}
async function buildInput() {
  const tool = currentTool();
  const file = $("#fileInput").files[0];
  const text = $("#textInput").value;
  if (tool.id === "pdf_to_text") { if (!file) throw new Error("Choose a PDF file first."); return { pdf_base64: await fileToBase64(file) }; }
  if (tool.id === "remove_background") { if (!file) throw new Error("Choose an image first."); return { image_base64: await fileToBase64(file) }; }
  if (tool.id === "clean_metadata") {
    if (file && /\\.(jpe?g|png)$/i.test(file.name)) return { image_base64: await fileToBase64(file) };
    if (file) return { text: await file.text() };
    if (text.trim()) return { text };
    throw new Error("Choose a JPEG/PNG or paste text first.");
  }
  if (tool.id === "verify_receipt") {
    try { return JSON.parse(text); } catch { throw new Error("Paste the receipt as JSON first."); }
  }
  if (!text.trim()) throw new Error("Paste text first.");
  const input = { text };
  if (tool.id === "text_to_pdf" && $("#titleInput").value.trim()) input.title = $("#titleInput").value.trim();
  return input;
}
function showResult(text, downloadSpec, receipt, balanceNote) {
  $("#resultEmpty").hidden = true;
  $("#resultBox").hidden = false;
  $("#resultText").textContent = text;
  download = downloadSpec;
  $("#downloadButton").hidden = !downloadSpec;
  $("#copyButton").hidden = !text;
  $("#receiptInfo").textContent = balanceNote || "";
  $("#receiptJson").textContent = receipt ? JSON.stringify(receipt, null, 2) : "Local run: no charge and no receipt.";
}
$("#downloadButton").addEventListener("click", () => {
  if (!download) return;
  const url = download.blob ? URL.createObjectURL(download.blob)
    : URL.createObjectURL(new Blob([download.base64 ? Uint8Array.from(atob(download.base64), (c) => c.charCodeAt(0)) : download.text], { type: download.type }));
  const link = document.createElement("a"); link.href = url; link.download = download.name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});
$("#copyButton").addEventListener("click", async () => { await navigator.clipboard.writeText($("#resultText").textContent); setStatus("Result copied."); });
$("#quoteButton").addEventListener("click", async () => {
  const tool = currentTool();
  if (tool.local) { setStatus("Free: this tool runs on your device and uses no credits."); return; }
  try {
    setStatus("Quoting...");
    const input = await buildInput();
    const quote = await fetchJson("/api/quote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool_id: tool.id, input }) });
    setStatus("Quote: " + quote.credits + " credits (USD " + Number(quote.usd_reference).toFixed(2) + " reference). Privacy: " + quote.privacy_level + ", provider: " + quote.provider + ".");
  } catch (error) { setStatus(error.message); }
});
async function runLocalPalette(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const buckets = new Map(); let sampled = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    sampled += 1;
    const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
    const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1; bucket.r += pixels[i]; bucket.g += pixels[i + 1]; bucket.b += pixels[i + 2];
    buckets.set(key, bucket);
  }
  const palette = [...buckets.values()].sort((a, b) => b.count - a.count).slice(0, 6).map((bucket) => {
    const rgb = [bucket.r, bucket.g, bucket.b].map((sum) => Math.round(sum / bucket.count));
    return { hex: "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join(""), rgb, share_percent: Math.round(bucket.count / sampled * 1000) / 10 };
  });
  const swatches = $("#swatches"); swatches.hidden = false; swatches.innerHTML = "";
  for (const color of palette) {
    const node = document.createElement("div"); node.className = "swatch";
    node.innerHTML = '<i style="background:' + color.hex + '"></i><span>' + color.hex + "<br>" + color.share_percent + "%</span>";
    swatches.append(node);
  }
  const text = JSON.stringify({ format: "local-canvas", width: bitmap.width, height: bitmap.height, sampled_pixels: sampled, palette }, null, 2);
  showResult(text, { name: "ownerz-palette.json", text, type: "application/json" }, null, "Local run in this tab. No upload, no credits charged.");
}
async function runLocalMp4(file) {
  setStatus("Loading the local converter code from CDN (about 31 MB, first time only). Your video stays on this device...");
  const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([
    import("https://unpkg.com/@ffmpeg/ffmpeg@0.12.10/dist/esm/index.js"),
    import("https://unpkg.com/@ffmpeg/util@0.12.1/dist/esm/index.js"),
  ]);
  const ffmpeg = new FFmpeg();
  const base = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";
  await ffmpeg.load({
    coreURL: await toBlobURL(base + "/ffmpeg-core.js", "text/javascript"),
    wasmURL: await toBlobURL(base + "/ffmpeg-core.wasm", "application/wasm"),
  });
  setStatus("Extracting audio locally...");
  await ffmpeg.writeFile("input.mp4", await fetchFile(file));
  await ffmpeg.exec(["-i", "input.mp4", "-vn", "-codec:a", "libmp3lame", "-q:a", "2", "output.mp3"]);
  const data = await ffmpeg.readFile("output.mp3");
  const blob = new Blob([data.buffer], { type: "audio/mpeg" });
  $("#swatches").hidden = true;
  showResult("MP3 ready: " + Math.round(blob.size / 1024) + " KB, converted locally. Download it below.",
    { name: file.name.replace(/\\.[^.]+$/, "") + ".mp3", blob }, null,
    "Local run in this tab. No upload, no credits charged.");
}
$("#runButton").addEventListener("click", async () => {
  const tool = currentTool();
  const button = $("#runButton"); button.disabled = true;
  try {
    if (tool.local) {
      const file = $("#fileInput").files[0];
      if (!file) throw new Error("Choose a file first.");
      if (tool.id === "extract_palette_local") await runLocalPalette(file); else await runLocalMp4(file);
      setStatus("Done.");
      return;
    }
    const key = apiKey();
    if (!key && !sessionActive) throw new Error("Connect your wallet above first, or paste an API key. Local free tools need no account.");
    setStatus("Running...");
    $("#swatches").hidden = true;
    const input = await buildInput();
    const data = await fetchJson("/api/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tool_id: tool.id, input, idempotency_key: "web-" + crypto.randomUUID() }),
    });
    const result = data.result || {};
    let text = typeof result.text === "string" ? result.text
      : typeof result.summary === "string" ? result.summary
      : JSON.stringify(result, (k, v) => k.endsWith("_base64") ? "[binary, use Download]" : v, 2);
    let spec = null;
    if (result.pdf_base64) spec = { name: "ownerz-document.pdf", base64: result.pdf_base64, type: "application/pdf" };
    else if (result.image_base64) spec = { name: "ownerz-image." + (result.format === "jpeg" ? "jpg" : "png"), base64: result.image_base64, type: result.format === "jpeg" ? "image/jpeg" : "image/png" };
    else if (text) spec = { name: "ownerz-result.txt", text, type: "text/plain" };
    if (Array.isArray(result.palette)) {
      const swatches = $("#swatches"); swatches.hidden = false; swatches.innerHTML = "";
      for (const color of result.palette) {
        const node = document.createElement("div"); node.className = "swatch";
        node.innerHTML = '<i style="background:' + color.hex + '"></i><span>' + color.hex + "<br>" + color.share_percent + "%</span>";
        swatches.append(node);
      }
    }
    const balance = await fetchJson("/api/balance", {}).catch(() => null);
    showResult(text, spec, data.receipt,
      "Charged " + (data.credits ?? data.quote_credits ?? "?") + " credits." + (balance ? " Balance now: " + balance.available_credits + " credits." : ""));
    setStatus("Done. Receipt signed; result available for one hour.");
    refreshBalance();
  } catch (error) { setStatus(error.message); }
  finally { button.disabled = false; }
});
</script>
</body>
</html>`;
}
