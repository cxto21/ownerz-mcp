import { OwnerzError, type Env } from "../types";
import { readBoundedResponseText } from "./cert-search";
import type { ToolModule } from "./types";

export const HASH_CHECK_DISCLAIMER =
  "Best-effort known-hash check only. Unknown does not mean safe: new or modified malware will not match. No guarantee. You or your agent remain responsible before opening or executing any file. Ownerz is not liable for undetected malware, to the maximum extent permitted by applicable law.";
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 65_536;

export function normalizeSha256(value: unknown): string {
  const hash = String(value ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new OwnerzError("invalid_input", "sha256 must be 64 hexadecimal characters");
  return hash;
}
async function fetchJson(url: string, headers: Record<string,string> = {}) {
  const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "Ownerz file_reputation (https://ownerz.naiamstudio.com/support)", ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await readBoundedResponseText(r, MAX_BYTES, { tooLarge: "Hash source response too large. No credits were charged.", unreadable: "Hash source response unreadable. No credits were charged." });
  let body: any = null; try { body = text ? JSON.parse(text) : null; } catch {}
  return { status: r.status, body };
}
export async function checkFileReputation(input: Record<string, unknown>, env?: Env) {
  const sha256 = normalizeSha256(input.sha256);
  const cacheKey = `filerep:v2:${sha256}:circl`;
  const cached = env?.KV ? await env.KV.get(cacheKey, "json").catch(() => null) : null;
  if (cached) return { ...(cached as object), cached: true };
  const circlP = fetchJson(`https://hashlookup.circl.lu/lookup/sha256/${sha256}`).then(({status,body}) => {
    if (status === 404) return { source: "CIRCL hashlookup", status: "no_match" };
    if (status !== 200 || !body || typeof body !== "object") return { source: "CIRCL hashlookup", status: "unavailable", http_status: status };
    const trust = Number(body["hashlookup:trust"]);
    return { source: "CIRCL hashlookup", status: body.KnownMalicious ? "known_malware" : "known_file", known_malicious: body.KnownMalicious ? String(body.KnownMalicious).slice(0,200) : null,
      trust: Number.isFinite(trust) ? trust : null, file_name: typeof body.FileName === "string" ? body.FileName.slice(0,255) : null,
      file_size: body.FileSize != null ? String(body.FileSize).slice(0,32) : null,
      attribution: "CIRCL hashlookup (CC-BY): https://www.circl.lu/services/hashlookup/" };
  }).catch(() => ({ source: "CIRCL hashlookup", status: "unavailable" }));
  const sources:any[] = [await circlP];
  const malware = sources.some(s => s.status === "known_malware");
  const circl:any = sources[0];
  const verdict = malware ? "known_malware" : circl.status === "known_file" && Number(circl.trust) > 50 ? "known_good_context" : circl.status === "known_file" ? "known_file" : circl.status === "unavailable" ? "unavailable" : "unknown";
  const result = { sha256, verdict, safe: false, sources, cached: false, queried_at: new Date().toISOString(),
    hash_disclosure: "Only the SHA-256 fingerprint was sent to Ownerz and the listed hash sources. A hash can identify a known file; do not submit hashes of confidential files.",
    disclaimer: HASH_CHECK_DISCLAIMER,
    report: "Report a harmful listing or file via Ownerz support with the hash and listing URL; Ownerz may block the hash/listing. Never send the file or keys." };
  if (env?.KV && verdict !== "unavailable") await env.KV.put(cacheKey, JSON.stringify(result), { expirationTtl: 3600 }).catch(()=>undefined);
  return result;
}
export const fileReputationTool: ToolModule = {
  manifest: { id: "file_reputation", family: "security", title: "File reputation and hash check",
    description: "Check a SHA-256 against CIRCL hashlookup (CC-BY, commercial use with attribution). Hash only, never the file. Unknown does not mean safe. Free with daily caps.",
    taskKeywords: ["malware","hash","sha256","file reputation","known malware","virus","scan"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0, execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext", retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated", provider: "circl-hashlookup",
    input: { sha256: "SHA-256 fingerprint, 64 hex characters. Hash only; it can identify a known file." },
    output: { verdict: "known_malware | known_good_context | known_file | unknown | unavailable", sources: "Per-source result", disclaimer: "Best-effort limits; unknown is not safe" } },
  run: (input, env) => checkFileReputation(input, env),
};
