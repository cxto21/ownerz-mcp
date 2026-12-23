import { OwnerzError } from "./types";

/** Assets a seller can accept for a USD-priced listing. Only STRK and
 * USDC for now; the list is the extension point, never free text. */
export const ACCEPTED_ASSETS = ["USDC", "STRK"] as const;
export type AcceptedAsset = typeof ACCEPTED_ASSETS[number];

export function isAcceptedAsset(value: unknown): value is AcceptedAsset {
  return value === "USDC" || value === "STRK";
}

/** Normalize seller input: array, comma string, or legacy single
 * currency. Canonical order USDC, STRK; duplicates collapse. */
export function normalizeAcceptedAssets(
  input: unknown, fallbackCurrency?: unknown,
): AcceptedAsset[] {
  let raw: unknown[] = [];
  if (Array.isArray(input)) raw = input;
  else if (typeof input === "string" && input.trim()) raw = input.split(",");
  else if (input !== undefined && input !== null && input !== "") raw = [input];
  else if (fallbackCurrency !== undefined && fallbackCurrency !== null
      && fallbackCurrency !== "") raw = [fallbackCurrency];
  else raw = ["USDC"];
  if (raw.length > 4) {
    throw new OwnerzError("invalid_assets",
      "accepted_assets must list only USDC and/or STRK");
  }
  const chosen = new Set<AcceptedAsset>();
  for (const entry of raw) {
    const asset = String(entry ?? "").trim().toUpperCase();
    if (!isAcceptedAsset(asset)) {
      throw new OwnerzError("invalid_assets",
        "accepted_assets must list only USDC and/or STRK");
    }
    chosen.add(asset);
  }
  if (!chosen.size) {
    throw new OwnerzError("invalid_assets",
      "accepted_assets must list at least one of USDC or STRK");
  }
  return ACCEPTED_ASSETS.filter((asset) => chosen.has(asset));
}

/** Stored JSON column, tolerant of pre-migration rows (null/invalid
 * falls back to the legacy single currency, never widens acceptance). */
export function storedAcceptedAssets(
  stored: unknown, fallbackCurrency?: unknown,
): AcceptedAsset[] {
  if (typeof stored === "string" && stored.trim()) {
    try {
      return normalizeAcceptedAssets(JSON.parse(stored));
    } catch { /* fall through to legacy currency */ }
  }
  try {
    return normalizeAcceptedAssets(undefined, fallbackCurrency);
  } catch {
    return ["USDC"];
  }
}

/** Buyer choice: asset/currency/payment_asset aliases. With several
 * accepted assets the buyer must choose; one accepted asset defaults. */
export function chooseAcceptedAsset(
  accepted: AcceptedAsset[], input: Record<string, unknown>,
): AcceptedAsset {
  const raw = input.asset ?? input.payment_asset ?? input.currency;
  if (raw === undefined || raw === null || raw === "") {
    if (accepted.length === 1) return accepted[0];
    throw new OwnerzError("asset_required",
      `Choose which asset to pay with: seller accepts ${accepted.join(" or ")}. Price is in USD; the exact token amount is quoted before signing.`,
      400);
  }
  const asset = String(raw).trim().toUpperCase();
  if (!isAcceptedAsset(asset) || !accepted.includes(asset)) {
    throw new OwnerzError("asset_not_accepted",
      `Seller accepts ${accepted.join(" or ")} only; no payment was started.`,
      403);
  }
  return asset;
}

export const ACCEPTED_ASSETS_NOTE =
  "Price is set in USD. Seller accepts the listed assets; buyer chooses one and the exact token amount is quoted before signing (STRK includes a disclosed 1% buffer over spot at quote time).";
