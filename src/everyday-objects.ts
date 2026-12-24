import { debitCredits } from "./balances";
import { validatePreviewUrl } from "./responsive";
import { OwnerzError, type AuthContext, type Env } from "./types";
import { pageShell } from "./payment-links";

export const EVERYDAY_OBJECT_KINDS = ["short_link", "bio_page", "poll_maker", "form_builder", "booking_page"] as const;
export type EverydayObjectKind = typeof EVERYDAY_OBJECT_KINDS[number];
const MAX_CONFIG_BYTES = 16_384;
const MAX_RESPONSES = 200;
const RESERVED = new Set(["app", "api", "mcp", "tools", "pricing", "developers", "status", "support", "admin", "ownerz", "login", "s", "b", "p", "f", "book"]);
const now = () => Math.floor(Date.now() / 1000);
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const cleanText = (value: unknown, max: number, field: string) => {
  if (typeof value !== "string") throw new OwnerzError("invalid_input", `${field} must be text`);
  const text = value.trim();
  if (text.length > max) throw new OwnerzError("invalid_input", `${field} is too long`);
  return text;
};
const cleanUrl = (value: unknown, field: string) => {
  const raw = cleanText(value, 2048, field);
  const validated = validatePreviewUrl(raw);
  if (!validated.ok) throw new OwnerzError("invalid_input", `${field}: ${validated.error}`);
  if (/(^|\.)ownerz\.naiamstudio\.com$/i.test(validated.url.hostname) || /workers\.dev$/i.test(validated.url.hostname)) {
    throw new OwnerzError("invalid_input", `${field} cannot point back to Ownerz`);
  }
  return validated.url.toString();
};
function randomSlug(length = 8) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
}
async function sha512Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function everydayObjectQuote(configBytes: number, days: number) {
  if (![1, 7, 30, 90].includes(days)) throw new OwnerzError("invalid_input", "days must be 1, 7, 30 or 90");
  const sizeUnits = Math.max(1, Math.ceil(configBytes / 16_384));
  return { credits: 2 + sizeUnits * days, size_units: sizeUnits, days };
}
export function normalizeEverydayConfig(kind: EverydayObjectKind, raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new OwnerzError("invalid_input", "config must be an object");
  const input = raw as Record<string, unknown>;
  let config: Record<string, unknown>;
  if (kind === "short_link") {
    config = { url: cleanUrl(input.url, "url"), title: cleanText(input.title ?? "", 120, "title") };
  } else if (kind === "bio_page") {
    const linksRaw = Array.isArray(input.links) ? input.links : [];
    if (linksRaw.length > 20) throw new OwnerzError("invalid_input", "bio page supports up to 20 links");
    config = {
      name: cleanText(input.name ?? "", 80, "name"),
      headline: cleanText(input.headline ?? "", 160, "headline"),
      links: linksRaw.map((link: any) => ({
        label: cleanText(link?.label ?? "", 80, "link label"),
        url: cleanUrl(link?.url, "link url"),
      })).filter((l: any) => l.label),
    };
    if (!config.name) throw new OwnerzError("invalid_input", "name is required");
  } else if (kind === "poll_maker") {
    const options = Array.isArray(input.options) ? input.options.map((o) => cleanText(o, 120, "option")).filter(Boolean) : [];
    if (options.length < 2 || options.length > 12) throw new OwnerzError("invalid_input", "poll needs 2-12 options");
    config = { question: cleanText(input.question ?? "", 240, "question"), options };
    if (!config.question) throw new OwnerzError("invalid_input", "question is required");
  } else if (kind === "form_builder") {
    const fieldsRaw = Array.isArray(input.fields) ? input.fields : [];
    if (!fieldsRaw.length || fieldsRaw.length > 12) throw new OwnerzError("invalid_input", "form needs 1-12 fields");
    config = {
      title: cleanText(input.title ?? "", 160, "title"),
      fields: fieldsRaw.map((field: any) => ({
        label: cleanText(field?.label ?? "", 120, "field label"),
        type: ["text", "email", "textarea", "number"].includes(field?.type) ? field.type : "text",
        required: field?.required === true,
      })).filter((f: any) => f.label),
    };
    if (!config.title || !(config.fields as unknown[]).length) throw new OwnerzError("invalid_input", "title and fields are required");
  } else {
    const slots = Array.isArray(input.slots) ? input.slots.map((s) => cleanText(s, 80, "slot")).filter(Boolean) : [];
    if (!slots.length || slots.length > 30) throw new OwnerzError("invalid_input", "booking needs 1-30 slots");
    config = {
      title: cleanText(input.title ?? "", 160, "title"),
      description: cleanText(input.description ?? "", 500, "description"),
      slots,
    };
    if (!config.title) throw new OwnerzError("invalid_input", "title is required");
  }
  const bytes = new TextEncoder().encode(JSON.stringify(config)).length;
  if (bytes > MAX_CONFIG_BYTES) throw new OwnerzError("invalid_input", "config is too large");
  return config;
}
function publicPath(kind: string, slug: string) {
  const prefix = kind === "short_link" ? "s" : kind === "bio_page" ? "b" : kind === "poll_maker" ? "p" : kind === "form_builder" ? "f" : "book";
  return `/${prefix}/${slug}`;
}
export async function createEverydayObject(env: Env, auth: AuthContext, body: any, origin: string) {
  const kind = String(body?.kind ?? "") as EverydayObjectKind;
  if (!EVERYDAY_OBJECT_KINDS.includes(kind)) throw new OwnerzError("invalid_input", "Unknown everyday object kind");
  const config = normalizeEverydayConfig(kind, body?.config);
  const days = Number(body?.days ?? 30);
  const configJson = JSON.stringify(config);
  const quote = everydayObjectQuote(new TextEncoder().encode(configJson).length, days);
  if (body?.quote_only === true) return { quote, kind };
  let slug = typeof body?.slug === "string" && body.slug.trim() ? body.slug.trim().toLowerCase() : randomSlug();
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(slug) || RESERVED.has(slug)) {
    throw new OwnerzError("invalid_input", "slug must be 3-40 lowercase letters, numbers or hyphens");
  }
  const existing = await env.DB.prepare("SELECT id FROM everyday_objects WHERE kind = ? AND slug = ?").bind(kind, slug).first();
  if (existing) throw new OwnerzError("conflict", "That slug is already taken", 409);
  const id = crypto.randomUUID();
  const created = now();
  const expires = created + days * 86_400;
  await debitCredits(env, auth.accountId, (auth.network ?? "starknet-sepolia"), quote.credits, { apiKeyId: auth.apiKeyId, ledger: { kind: `everyday_${kind}`, reference: id } });
  try {
    await env.DB.prepare(
      `INSERT INTO everyday_objects
       (id, kind, slug, owner_account_id, network, config_json, responses_json, response_count, created_at, expires_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '[]', 0, ?, ?, ?)`,
    ).bind(id, kind, slug, auth.accountId, (auth.network ?? "starknet-sepolia"), configJson, created, expires, created).run();
  } catch (error) {
    throw new OwnerzError("conflict", "That slug is already taken", 409);
  }
  return {
    id, kind, slug, url: `${origin}${publicPath(kind, slug)}`, path: publicPath(kind, slug),
    credits_charged: quote.credits, expires_at: expires, network: (auth.network ?? "starknet-sepolia"),
  };
}
export async function listEverydayObjects(env: Env, auth: AuthContext, origin: string) {
  const rows = await env.DB.prepare(
    `SELECT id, kind, slug, config_json, response_count, created_at, expires_at
     FROM everyday_objects WHERE owner_account_id = ? AND network = ?
     ORDER BY expires_at ASC LIMIT 100`,
  ).bind(auth.accountId, (auth.network ?? "starknet-sepolia")).all<any>();
  return {
    items: (rows.results ?? []).map((row: any) => ({
      id: row.id, kind: row.kind, slug: row.slug, url: `${origin}${publicPath(row.kind, row.slug)}`,
      response_count: row.response_count, created_at: row.created_at, expires_at: row.expires_at,
      expired: row.expires_at <= now(),
    })),
  };
}
async function ownedObject(env: Env, auth: AuthContext, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new OwnerzError("not_found", "Object not found", 404);
  const row = await env.DB.prepare(
    "SELECT * FROM everyday_objects WHERE id = ? AND owner_account_id = ? AND network = ?",
  ).bind(id, auth.accountId, (auth.network ?? "starknet-sepolia")).first<any>();
  if (!row) throw new OwnerzError("not_found", "Object not found", 404);
  return row;
}
export async function getEverydayObjectResults(env: Env, auth: AuthContext, id: string) {
  const row = await ownedObject(env, auth, id);
  return {
    id: row.id, kind: row.kind, slug: row.slug, config: JSON.parse(row.config_json),
    responses: JSON.parse(row.responses_json || "[]"), response_count: row.response_count,
    expires_at: row.expires_at,
  };
}
export async function deleteEverydayObject(env: Env, auth: AuthContext, id: string) {
  const row = await ownedObject(env, auth, id);
  await env.DB.prepare("DELETE FROM everyday_objects WHERE id = ?").bind(row.id).run();
  return { deleted: true, id: row.id };
}
export async function extendEverydayObject(env: Env, auth: AuthContext, id: string, daysInput: unknown, quoteOnly = false) {
  const row = await ownedObject(env, auth, id);
  const days = Number(daysInput ?? 30);
  const quote = everydayObjectQuote(new TextEncoder().encode(row.config_json).length, days);
  if (quoteOnly) return { quote, id: row.id, current_expires_at: row.expires_at };
  await debitCredits(env, auth.accountId, (auth.network ?? "starknet-sepolia"), quote.credits, { apiKeyId: auth.apiKeyId, ledger: { kind: `everyday_extend_${row.kind}`, reference: row.id } });
  const base = Math.max(now(), Number(row.expires_at));
  const expires = base + days * 86_400;
  await env.DB.prepare("UPDATE everyday_objects SET expires_at = ?, updated_at = ? WHERE id = ?")
    .bind(expires, now(), row.id).run();
  return { id: row.id, credits_charged: quote.credits, expires_at: expires };
}
async function publicObject(env: Env, kind: EverydayObjectKind, slug: string) {
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(slug)) return null;
  const row = await env.DB.prepare(
    "SELECT * FROM everyday_objects WHERE kind = ? AND slug = ? AND expires_at > ?",
  ).bind(kind, slug, now()).first<any>();
  return row ?? null;
}
export async function everydayPublicResponse(env: Env, kind: EverydayObjectKind, slug: string): Promise<Response> {
  const row = await publicObject(env, kind, slug);
  if (!row) return new Response(pageShell("Not found", "", `<section class="panel"><h1>Not found</h1><p>This link expired or does not exist.</p></section>`), {
    status: 404, headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex" },
  });
  const config = JSON.parse(row.config_json);
  if (kind === "short_link") {
    return Response.redirect(config.url, 302);
  }
  let body = "";
  if (kind === "bio_page") {
    body = `<section class="panel everyday-public"><h1>${esc(config.name)}</h1><p>${esc(config.headline)}</p>
      <div class="everyday-links">${(config.links ?? []).map((l: any) => `<a class="btn" href="${esc(l.url)}" rel="noopener noreferrer">${esc(l.label)}</a>`).join("")}</div></section>`;
  } else if (kind === "poll_maker") {
    body = `<section class="panel everyday-public"><h1>${esc(config.question)}</h1>
      <div class="everyday-links">${config.options.map((o: string, i: number) => `<button class="btn" data-vote="${i}">${esc(o)}</button>`).join("")}</div>
      <p id="msg" role="status"></p></section>
      <script>document.querySelectorAll('[data-vote]').forEach(b=>b.onclick=async()=>{const r=await fetch(location.pathname+'/respond',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({option:Number(b.dataset.vote)})});const d=await r.json().catch(()=>({}));document.getElementById('msg').textContent=r.ok?'Vote recorded.':'Could not record vote.';});</script>`;
  } else if (kind === "form_builder") {
    body = `<section class="panel everyday-public"><h1>${esc(config.title)}</h1>
      ${config.fields.map((f: any, i: number) => `<label>${esc(f.label)}${f.required ? " *" : ""}${f.type === "textarea"
        ? `<textarea data-field="${i}" rows="4"></textarea>`
        : `<input data-field="${i}" type="${esc(f.type)}">`}</label>`).join("")}
      <button class="btn primary" id="send">Send</button><p id="msg" role="status"></p></section>
      <script>document.getElementById('send').onclick=async()=>{const values=[...document.querySelectorAll('[data-field]')].map(e=>e.value);const r=await fetch(location.pathname+'/respond',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({values})});document.getElementById('msg').textContent=r.ok?'Sent. Thank you.':'Could not send. Check required fields.';};</script>`;
  } else {
    body = `<section class="panel everyday-public"><h1>${esc(config.title)}</h1><p>${esc(config.description)}</p>
      <label>Name<input id="name" autocomplete="name"></label><label>Email<input id="email" type="email" autocomplete="email"></label>
      <div class="everyday-links">${config.slots.map((s: string, i: number) => `<button class="btn" data-slot="${i}">${esc(s)}</button>`).join("")}</div>
      <p id="msg" role="status"></p></section>
      <script>document.querySelectorAll('[data-slot]').forEach(b=>b.onclick=async()=>{const r=await fetch(location.pathname+'/respond',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({slot:Number(b.dataset.slot),name:document.getElementById('name').value,email:document.getElementById('email').value})});document.getElementById('msg').textContent=r.ok?'Booking request sent.':'Could not send booking request.';});</script>`;
  }
  return new Response(pageShell(config.title || config.name || config.question || "Ownerz", "", body), {
    headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex" },
  });
}
export async function everydayPublicRespond(env: Env, kind: EverydayObjectKind, slug: string, request: Request) {
  const row = await publicObject(env, kind, slug);
  if (!row || kind === "short_link" || kind === "bio_page") throw new OwnerzError("not_found", "Object not found", 404);
  if (Number(row.response_count) >= MAX_RESPONSES) throw new OwnerzError("conflict", "Response limit reached", 409);
  const body: any = await request.json().catch(() => null);
  if (!body || typeof body !== "object") throw new OwnerzError("invalid_input", "Invalid response");
  const config = JSON.parse(row.config_json);
  let response: Record<string, unknown>;
  if (kind === "poll_maker") {
    const option = Number(body.option);
    if (!Number.isInteger(option) || option < 0 || option >= config.options.length) throw new OwnerzError("invalid_input", "Choose an option");
    response = { option, label: config.options[option], at: now() };
  } else if (kind === "form_builder") {
    if (!Array.isArray(body.values) || body.values.length !== config.fields.length) throw new OwnerzError("invalid_input", "Complete the form");
    const values = body.values.map((v: unknown, i: number) => {
      const text = cleanText(v ?? "", 2000, config.fields[i].label);
      if (config.fields[i].required && !text) throw new OwnerzError("invalid_input", `${config.fields[i].label} is required`);
      return text;
    });
    response = { values, at: now() };
  } else {
    const slot = Number(body.slot);
    if (!Number.isInteger(slot) || slot < 0 || slot >= config.slots.length) throw new OwnerzError("invalid_input", "Choose a slot");
    response = {
      slot, label: config.slots[slot],
      name: cleanText(body.name ?? "", 120, "name"),
      email: cleanText(body.email ?? "", 254, "email"), at: now(),
    };
    if (!response.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(response.email))) {
      throw new OwnerzError("invalid_input", "Name and a valid email are required");
    }
  }
  const responses = JSON.parse(row.responses_json || "[]");
  responses.push(response);
  const updated = await env.DB.prepare(
    `UPDATE everyday_objects SET responses_json = ?, response_count = response_count + 1, updated_at = ?
     WHERE id = ? AND response_count < ?`,
  ).bind(JSON.stringify(responses.slice(-MAX_RESPONSES)), now(), row.id, MAX_RESPONSES).run();
  if (!updated.meta.changes) throw new OwnerzError("conflict", "Response limit reached", 409);
  return { ok: true };
}
export { sha512Hex as everydaySha512Hex };
