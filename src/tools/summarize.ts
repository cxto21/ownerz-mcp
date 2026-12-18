import { requireText } from "./shared";
import type { ToolModule } from "./types";

export const summarizeTool: ToolModule = {
  manifest: {
    id: "summarize", family: "documents", title: "Extractive summary",
    description: "Summarize text deterministically without sending it to an external AI provider.",
    taskKeywords: ["summarize", "summary", "brief", "condense", "text"],
    baseCredits: 12, variableUnit: "5,000 characters", variableCredits: 1,
    privacyLevel: "sandbox", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { text: "Plain text, maximum 100,000 characters", sentences: "1 to 12, default 5" },
    output: { summary: "Extractive summary" },
  },
  async run(input) {
    const text = requireText(input);
    const requested = Math.min(12, Math.max(1, Number(input.sentences ?? 5) || 5));
    const sentences = text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
    if (sentences.length <= requested) return { summary: sentences.join(" ") };
    const frequencies = new Map<string, number>();
    for (const word of text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
    const ranked = sentences.map((sentence, index) => ({
      sentence, index,
      score: (sentence.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).reduce((sum, word) => sum + (frequencies.get(word) ?? 0), 0) / Math.max(1, sentence.split(/\s+/).length),
    })).sort((a, b) => b.score - a.score).slice(0, requested).sort((a, b) => a.index - b.index);
    return { summary: ranked.map(({ sentence }) => sentence).join(" ") };
  },
};
