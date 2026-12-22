// Proton Translate runtime: same API key and credit balance as the
// Lumo API (verified in Proton's Translate get-started guide,
// 2026-12-21: "The same key works for the Lumo API and the Translate
// API", 5 credits per million characters on the shared balance).
// Session-key mode mirrors the private agent: the user's key is sent
// per request over TLS, used once, never stored or logged, and every
// output/error is secret-redacted. Ownerz-key mode reuses the gated
// LUMO_API_KEY secret and charges credits at a declared markup.
//
// Bounds (Starknet L1 PQC best-practices review): oversized or
// malformed input is rejected, never silently truncated, dropped, or
// coerced; the provider response is read with a streaming byte cap;
// corrupt provider data (wrong translation count, non-string text,
// unbounded source/usage echoes) fails closed and refunds. No secret
// comparison happens here (the key is forwarded, never checked
// against a stored value), so constant-time comparison does not
// apply; redaction is exact-value plus generic patterns.
import { OwnerzError, type AuthContext, type Env } from "./types";
import { debitCredits, refundCredits } from "./core";
import { authNetwork } from "./network";
import { assertToolAvailableOnNetwork } from "./tool-cost";
import { redactSecrets } from "./secret-redaction";

export const TRANSLATE_URL = "https://translate-api.proton.me/v1/translate";
export const TRANSLATE_LIMITS = {
  maxTexts: 32, maxChars: 20_000, maxContextChars: 500, timeoutMs: 60_000,
  maxResponseBytes: 524_288, maxOutputChars: 100_000, maxRawChars: 100_000,
};
// Proton price: 5 balance credits per million characters. The balance
// credit unit is not USD-denominated in the docs, so Ownerz-key mode
// prices conservatively: 1 Ownerz credit per started 5,000 characters
// (USD 0.01), far above provider cost at any plausible conversion.
export const TRANSLATE_CHARS_PER_CREDIT = 5_000;

export interface ProtonTranslateInput {
  texts?: unknown; text?: unknown; target?: unknown; source?: unknown;
  context?: unknown; formality?: unknown; lumo_api_key?: unknown;
}

const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const KEY_SHAPE = /^[^\s\u0000-\u001f\u007f]{8,512}$/;

function validKey(raw: unknown): string {
  const key = typeof raw === "string" ? raw.trim() : "";
  return KEY_SHAPE.test(key) ? key : "";
}

export function protonTranslateStatus(env: Env) {
  const central = validKey(env?.LUMO_API_KEY);
  return {
    same_key_as_lumo: true, shared_balance: true,
    central_key_configured: Boolean(central),
    modes: central ? ["ownerz_key_credits_mainnet_only", "session_key"] : ["session_key"],
    ownerz_key_network: central
      ? "starknet-mainnet (Ownerz-key mode configured, billed in mainnet credits); session-key mode runs on Sepolia or mainnet, you pay Proton"
      : "starknet-mainnet when configured (Ownerz-key mode is not configured yet); session-key mode runs on Sepolia or mainnet, you pay Proton",
    limits: TRANSLATE_LIMITS,
    honest_limits: "Text is plaintext at Proton (declared processor, not end-to-end encrypted, no announced PQC layer). Session keys pass through the Worker in memory, never stored or logged.",
  };
}

/** Streaming byte cap: Content-Length fast fail, cancel on exceed. */
async function readBoundedBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () => new OwnerzError("provider_output_too_large",
    "Proton Translate returned an oversized response; it was discarded and any credits refunded.", 502);
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel().catch(() => {}); throw tooLarge(); }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf;
}

function boundedUsage(v: unknown): number {
  const n = typeof v === "number" ? v : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 10_000_000) : 0;
}

const invalid = (message: string, status = 400) => new OwnerzError("invalid_input", message, status);

export async function protonTranslate(env: Env, auth: AuthContext, input: ProtonTranslateInput, fetchImpl: typeof fetch = fetch) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw invalid("Send a JSON object with text (or texts) and a target language code.");
  }
  if (!auth || typeof auth.accountId !== "string" || !auth.accountId
    || auth.accountId.length > 128 || /[\u0000-\u001f\u007f]/.test(auth.accountId)) {
    throw new OwnerzError("unauthorized", "A valid account session is required.", 401);
  }
  // A present-but-non-string key must never fall back to the Ownerz
  // central key: the caller meant session mode and would be charged.
  if (input.lumo_api_key !== undefined && typeof input.lumo_api_key !== "string") {
    throw invalid("That Lumo key shape is not valid. Paste the key exactly as Proton showed it; nothing was charged.");
  }
  const rawKey = typeof input.lumo_api_key === "string" ? input.lumo_api_key.trim() : "";
  try { delete input.lumo_api_key; } catch { /* frozen input: key stays with the caller object */ }
  if (rawKey && !KEY_SHAPE.test(rawKey)) {
    throw invalid("That Lumo key shape is not valid. Paste the key exactly as Proton showed it; nothing was charged.");
  }
  const centralRaw = typeof env?.LUMO_API_KEY === "string" ? env.LUMO_API_KEY.trim() : "";
  const centralKey = validKey(centralRaw);
  const key = rawKey || centralKey;
  const secrets = [rawKey, centralRaw].filter(Boolean);
  const clean = (t: string) => redactSecrets(t, secrets);
  if (!key) throw new OwnerzError("provider_not_enabled",
    "No Lumo key yet: paste your own Lumo API key (the same key works for Translate; tab memory only, never stored), or the Ownerz-hosted mode switches on when its server key is configured. No credits were charged.", 503);

  if (input.texts !== undefined && input.text !== undefined) {
    throw invalid("Send either text or texts, not both; nothing was charged.");
  }
  let rawTexts: unknown[];
  if (input.texts !== undefined) {
    if (!Array.isArray(input.texts)) throw invalid("texts must be an array of strings.");
    if (input.texts.length > TRANSLATE_LIMITS.maxTexts) {
      throw invalid(`Send at most ${TRANSLATE_LIMITS.maxTexts} texts per request; nothing was charged.`, 413);
    }
    rawTexts = input.texts;
  } else if (input.text !== undefined) {
    rawTexts = [input.text];
  } else {
    rawTexts = [];
  }
  const texts: string[] = [];
  let rawChars = 0;
  for (const entry of rawTexts) {
    const value = typeof entry === "string" ? entry
      : entry && typeof entry === "object" && !Array.isArray(entry)
        && typeof (entry as { text?: unknown }).text === "string"
        ? (entry as { text: string }).text : null;
    if (value === null) throw invalid("Every text must be a string (or an object with a string text field).");
    rawChars += value.length;
    if (rawChars > TRANSLATE_LIMITS.maxRawChars) {
      throw invalid(`Texts exceed ${TRANSLATE_LIMITS.maxChars} characters total; nothing was charged.`, 413);
    }
    const cleaned = clean(value);
    if (!cleaned.trim()) throw invalid("Every text must be non-empty; remove blank entries and retry.");
    texts.push(cleaned);
  }
  const totalChars = texts.reduce((n, t) => n + t.length, 0);
  if (!texts.length) throw invalid("Send at least one text to translate.");
  if (totalChars > TRANSLATE_LIMITS.maxChars) throw invalid(
    `Texts exceed ${TRANSLATE_LIMITS.maxChars} characters total; nothing was charged.`, 413);
  const target = typeof input.target === "string" ? input.target.trim() : "";
  if (!LANG.test(target)) throw invalid("Target must be a language code such as en, es, de, or pt-BR.");
  if (input.source !== undefined && typeof input.source !== "string") {
    throw invalid("Source must be a language code such as en or es.");
  }
  const source = typeof input.source === "string" && input.source.trim() ? input.source.trim() : undefined;
  if (source && !LANG.test(source)) throw invalid("Source must be a language code such as en or es.");
  if (input.formality !== undefined && input.formality !== ""
    && input.formality !== "formal" && input.formality !== "informal") {
    throw invalid("Formality must be formal or informal when set.");
  }
  const formality = input.formality === "formal" || input.formality === "informal" ? input.formality : undefined;
  if (input.context !== undefined && typeof input.context !== "string") {
    throw invalid("Context must be a short string when set.");
  }
  if (typeof input.context === "string" && input.context.length > TRANSLATE_LIMITS.maxContextChars) {
    throw invalid(`Context exceeds ${TRANSLATE_LIMITS.maxContextChars} characters; nothing was charged.`, 413);
  }
  const context = typeof input.context === "string" && input.context.trim()
    ? clean(input.context) : undefined;
  const mode = rawKey ? "session_key" : "ownerz_key";
  // Ownerz-key mode is metered and mainnet-only; reject on Sepolia
  // before any debit or provider call. Session-key (BYO) mode pays
  // Proton directly and runs on either network.
  assertToolAvailableOnNetwork("proton_translate", authNetwork(auth), mode);
  const credits = mode === "ownerz_key" ? Math.max(1, Math.ceil(totalChars / TRANSLATE_CHARS_PER_CREDIT)) : 0;

  const reference = `translate_${crypto.randomUUID()}`;
  if (credits > 0) {
    if (!env?.DB) throw new OwnerzError("provider_not_enabled",
      "Ownerz-hosted translation is not configured; use your own Lumo session key. No credits were charged.", 503);
    try {
      await debitCredits(env, auth.accountId, authNetwork(auth), credits, {
        ledger: {
          kind: "proton_translate",
          reference,
          id: `led_${crypto.randomUUID()}`,
          timestamp: Math.floor(Date.now() / 1000),
        },
        reverseOnLedgerFailure: true,
        insufficientDetails: false,
        insufficientMessage:
          `This translation costs ${credits} credits in Ownerz-key mode. Top up or use your own Lumo session key.`,
      });
    } catch (error) {
      if (error instanceof OwnerzError && error.code === "insufficient_balance") throw error;
      if (error instanceof OwnerzError && error.code === "network_not_enabled") throw error;
      // Debit without its ledger entry must not stand (helper reversed it).
      throw new OwnerzError("internal_error",
        `Translation could not be recorded and was not sent (reference ${reference}); the debit was reversed.`, 500);
    }
  }
  let refundFailed = false;
  try {
    const response = await fetchImpl(TRANSLATE_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ texts, target, ...(source ? { source } : {}),
        ...(context ? { context } : {}), ...(formality ? { formality } : {}) }),
      redirect: "manual", // Workers rejects "error" without a compat flag; 3xx is rejected by the !ok check below
      credentials: "omit",
      signal: AbortSignal.timeout(TRANSLATE_LIMITS.timeoutMs),
    });
    const buf = await readBoundedBytes(response, TRANSLATE_LIMITS.maxResponseBytes);
    let data: Record<string, any>;
    try {
      const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf)) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      data = parsed as Record<string, any>;
    } catch {
      if (!response.ok) {
        throw new OwnerzError("provider_error", `Proton Translate returned ${response.status}: request failed`,
          response.status === 401 ? 401 : response.status === 429 ? 429 : 502);
      }
      throw new OwnerzError("provider_error", "Proton Translate returned an unreadable response.", 502);
    }
    if (!response.ok) {
      const rawDetail = typeof data?.error?.message === "string" ? data.error.message
        : typeof data?.error === "string" ? data.error : "request failed";
      const detail = clean(rawDetail).slice(0, 200);
      throw new OwnerzError("provider_error", `Proton Translate returned ${response.status}: ${detail}`,
        response.status === 401 ? 401 : response.status === 429 ? 429 : 502);
    }
    if (!Array.isArray(data.translations) || data.translations.length !== texts.length) {
      throw new OwnerzError("provider_error",
        "Proton Translate returned a mismatched number of translations; the result was discarded.", 502);
    }
    let outputChars = 0;
    const translations = data.translations.map((t: any) => {
      if (!t || typeof t !== "object" || Array.isArray(t) || typeof t.text !== "string") {
        throw new OwnerzError("provider_error", "Proton Translate returned a malformed translation.", 502);
      }
      outputChars += t.text.length;
      if (outputChars > TRANSLATE_LIMITS.maxOutputChars) {
        throw new OwnerzError("provider_output_too_large",
          "Proton Translate returned an oversized translation; it was discarded and any credits refunded.", 502);
      }
      // Detected source is echoed only as a bounded language code, so a
      // provider echo can never carry the key or unbounded text out.
      return { text: clean(t.text), source: typeof t.source === "string" && LANG.test(t.source) ? t.source : null };
    });
    return { translations, target, mode, credits,
      usage: { input_tokens: boundedUsage(data.usage?.input_tokens), output_tokens: boundedUsage(data.usage?.output_tokens) },
      characters: totalChars,
      key_custody: mode === "session_key" ? "tab_memory_only_never_stored_or_logged" : "ownerz_server_secret" };
  } catch (error) {
    if (credits > 0) {
      try {
        await refundCredits(env, auth.accountId, authNetwork(auth), credits, {
          ledger: {
            kind: "proton_translate_refund",
            reference,
            id: `led_${crypto.randomUUID()}`,
            timestamp: Math.floor(Date.now() / 1000),
          },
        });
      } catch {
        // Ambiguous batch outcome: never retry blind (double refund);
        // surface the reference for reconciliation instead.
        refundFailed = true;
      }
    }
    const suffix = refundFailed ? ` Refund could not be confirmed; keep reference ${reference} for reconciliation.` : "";
    if (error instanceof OwnerzError) throw new OwnerzError(error.code, clean(error.message) + suffix, error.status);
    throw new OwnerzError("provider_error", `Translation failed before completing. No key was stored; try again.${suffix}`, 502);
  }
}
