import { requireText } from "./shared";
import type { ToolModule } from "./types";

export const redactPiiTool: ToolModule = {
  manifest: {
    id: "redact_pii", family: "documents", title: "Redact personal data",
    description: "Deterministically redact common emails, phone numbers, cards, and identifiers from text.",
    taskKeywords: ["redact", "pii", "privacy", "email", "phone", "clean"],
    baseCredits: 5, variableUnit: "5,000 characters", variableCredits: 1,
    privacyLevel: "sandbox", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Plain text, maximum 100,000 characters" },
    output: { text: "Redacted text", redactions: "Counts by type" },
  },
  async run(input) {
    let text = requireText(input);
    const redactions: Record<string, number> = {};
    const apply = (name: string, pattern: RegExp, replacement: string) => {
      // A replacer callback never expands $1-style backreferences in its
      // return value, so expand capture groups explicitly.
      text = text.replace(pattern, (...args: unknown[]) => {
        redactions[name] = (redactions[name] ?? 0) + 1;
        return replacement.replace(/\$(\d+)/g, (_ref, group: string) => String(args[Number(group)] ?? ""));
      });
    };
    // Bounded local part (64) and domain (253) per RFC limits: the
    // unbounded form backtracks quadratically over a long run with no "@".
    // Input is already capped at 100,000 characters by requireText, and
    // every other pattern here is anchored or repetition-bounded, so each
    // replace pass stays linear in that bounded input.
    apply("email", /[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,253}\.[A-Z]{2,63}/gi, "[EMAIL]");
    apply("phone", /\+\d[\d -]{7,}\d/g, "[PHONE]");
    apply("card", /\b(?:\d[ -]*?){13,19}\b/g, "[CARD]");
    apply("phone", /(?<!\w)(?:\+?\d{1,3}[ -]?)?(?:\(?\d{2,4}\)?[ -]?){2,4}\d{3,4}(?!\w)/g, "[PHONE]");
    apply("url_token", /([?&](?:token|key|secret|password)=)[^&\s]+/gi, "$1[REDACTED]");
    return { text, redactions };
  },
};
