import type { ToolModule } from "./types";

// Proton Translate: powered by Lumo, same API key and same credit
// balance as the Lumo API (Proton docs, checked 2026-12-21). Runs via
// POST /api/proton-translate, not one-shot run_tool, so the session key
// never enters a job record, receipt, or export.
export const protonTranslateTool: ToolModule = {
  manifest: {
    id: "proton_translate",
    family: "documents",
    title: "Translate (Proton)",
    description:
      "Translate text with Proton Translate, powered by Lumo. The same Lumo API key and credit balance work here: paste your key for the session (tab memory only, sent per request over TLS, never stored or logged; you pay Proton, 5 balance credits per million characters) or use Ownerz-hosted mode when its server key is configured (1 credit per started 5,000 characters). Bounded: at most 32 texts and 20,000 characters total, rejected rather than truncated when exceeded; provider responses are byte-capped and must return exactly one translation per text or the run fails closed with any credits refunded. Honest limits: text is plaintext at Proton (declared processor, not end-to-end encrypted, no announced PQC layer), and a session key needs an eligible Proton plan (Lumo Ultra, Visionary, or a Lumo business plan) plus prepaid credits.",
    taskKeywords: ["translate", "translation", "proton", "lumo", "language", "deepl", "google translate"],
    baseCredits: 0, variableUnit: "5,000 characters (Ownerz-key mode)", variableCredits: 1,
    execution: "hosted", privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "none", transport: "hybrid_tls_where_negotiated", provider: "proton-translate",
    input: {
      text: "Text to translate, or texts array (POST /api/proton-translate)",
      target: "Target language code, e.g. en, es, de, pt-BR",
      source: "Optional source language code; detected by default",
      formality: "Optional formal or informal",
      lumo_api_key: "Optional session key, same key as Lumo API, never stored or logged",
    },
    output: { translations: "Translated texts with detected source language", usage: "Token usage" },
  },
};
