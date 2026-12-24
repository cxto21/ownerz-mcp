// Ownerz mini-app manifest: schema constants and a dependency-free
// validator. The JSON Schema in ../manifest.schema.json mirrors these
// rules for editors and CI; this module is the runtime source of truth
// and collects every problem instead of failing on the first one.
//
// A manifest is a declaration, not a grant. Listing a capability here
// asks the host for it; the host (and the user, on a consent surface)
// decides what is actually granted. Nothing in a manifest moves money,
// signs, or proves identity by itself.

export const MANIFEST_VERSION = 1;

/** Capabilities a mini-app may request from the host. */
export const CAPABILITIES = Object.freeze([
  "wallet.connect", // ask the host wallet for the user's account
  "wallet.sign", // ask the user to sign typed data in their wallet
  "payments.pay", // open an Ownerz payment flow (payment link / sign intent)
  "channels.open", // open an Ownerz private channel the user already holds
  "channels.create", // create a private channel (quote-gated, credits)
  "identity.username", // read the verified @username, if the user opts in
  "storage.hosted", // paid hosted storage, priced by size x time
]);

export const CATEGORIES = Object.freeze([
  "security",
  "payments",
  "documents",
  "communication",
  "commerce",
  "productivity",
  "media",
  "other",
]);

export const NETWORKS = Object.freeze([
  "starknet-mainnet",
  "starknet-sepolia",
]);

export const PRICING_MODELS = Object.freeze([
  "free", // no charge inside the mini-app
  "credits", // Ownerz credits (quote before charge)
  "payment-link", // paid to the creator address via escrow, never credits
  "external", // billed outside Ownerz; declared so users are not surprised
]);

// How the mini-app handles plaintext. Declared honestly, per surface:
// "hosted" means a server sees plaintext in memory during execution and
// must never be described as end-to-end encrypted.
export const PLAINTEXT_ACCESS = Object.freeze([
  "none", // ciphertext only / no user content leaves the device
  "local", // plaintext stays on the user's device
  "hosted", // plaintext transits a server during execution
]);

const SLUG = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const KNOWN_KEYS = new Set([
  "$schema",
  "manifestVersion", "id", "name", "description", "version", "entryUrl",
  "iconUrl", "homepageUrl", "supportUrl", "developer", "category",
  "networks", "capabilities", "pricing", "privacy", "oauth", "routes",
]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkUrl(errors, path, value, { required = false } = {}) {
  if (value === undefined) {
    if (required) errors.push({ path, code: "required", message: `${path} is required` });
    return;
  }
  if (typeof value !== "string" || value.length > 2048) {
    errors.push({ path, code: "invalid_url", message: `${path} must be a URL string of at most 2048 characters` });
    return;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    errors.push({ path, code: "invalid_url", message: `${path} is not a valid URL` });
    return;
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    errors.push({ path, code: "insecure_url", message: `${path} must use https (http is allowed only on loopback for development)` });
  }
  if (url.username || url.password) {
    errors.push({ path, code: "url_userinfo", message: `${path} must not embed credentials` });
  }
  if (url.hash) {
    errors.push({ path, code: "url_fragment", message: `${path} must not carry a fragment; fragments are where channel secrets live and never belong in a manifest` });
  }
}

function checkString(errors, path, value, { required = false, min = 1, max } = {}) {
  if (value === undefined) {
    if (required) errors.push({ path, code: "required", message: `${path} is required` });
    return;
  }
  if (typeof value !== "string" || value.trim().length < min || value.length > max) {
    errors.push({ path, code: "invalid_string", message: `${path} must be a string of ${min}-${max} characters` });
  }
}

function checkEnumList(errors, path, value, allowed, { required = false, minItems = 0 } = {}) {
  if (value === undefined) {
    if (required) errors.push({ path, code: "required", message: `${path} is required` });
    return;
  }
  if (!Array.isArray(value) || value.length < minItems || value.length > 32) {
    errors.push({ path, code: "invalid_list", message: `${path} must be an array of ${minItems}-32 entries` });
    return;
  }
  const seen = new Set();
  for (const item of value) {
    if (!allowed.includes(item)) {
      errors.push({ path, code: "unknown_value", message: `${path} contains unsupported value ${JSON.stringify(item)}; allowed: ${allowed.join(", ")}` });
    } else if (seen.has(item)) {
      errors.push({ path, code: "duplicate_value", message: `${path} contains duplicate value ${JSON.stringify(item)}` });
    }
    seen.add(item);
  }
}

/**
 * Validate a mini-app manifest.
 * @returns {{ ok: boolean, errors: Array<{path,code,message}>,
 *             warnings: Array<{path,code,message}> }}
 */
export function validateManifest(manifest) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(manifest)) {
    return { ok: false, errors: [{ path: "$", code: "not_object", message: "manifest must be a JSON object" }], warnings };
  }
  for (const key of Object.keys(manifest)) {
    if (!KNOWN_KEYS.has(key)) {
      warnings.push({ path: key, code: "unknown_key", message: `unknown top-level key "${key}" is ignored by this manifest version` });
    }
  }
  if (manifest.manifestVersion !== MANIFEST_VERSION) {
    errors.push({ path: "manifestVersion", code: "unsupported_version", message: `manifestVersion must be ${MANIFEST_VERSION}` });
  }
  if (typeof manifest.id !== "string" || !SLUG.test(manifest.id)) {
    errors.push({ path: "id", code: "invalid_id", message: "id must be a 3-64 character lowercase slug (a-z, 0-9, hyphens, no leading/trailing hyphen)" });
  }
  checkString(errors, "name", manifest.name, { required: true, max: 64 });
  checkString(errors, "description", manifest.description, { required: true, min: 10, max: 280 });
  if (typeof manifest.version !== "string" || !SEMVER.test(manifest.version)) {
    errors.push({ path: "version", code: "invalid_version", message: "version must be semver (for example 1.0.0)" });
  }
  checkUrl(errors, "entryUrl", manifest.entryUrl, { required: true });
  checkUrl(errors, "iconUrl", manifest.iconUrl);
  checkUrl(errors, "homepageUrl", manifest.homepageUrl);
  checkUrl(errors, "supportUrl", manifest.supportUrl);
  if (!manifest.iconUrl) {
    warnings.push({ path: "iconUrl", code: "missing_icon", message: "iconUrl is recommended so catalogs do not render an empty tile" });
  }

  if (!isPlainObject(manifest.developer)) {
    errors.push({ path: "developer", code: "required", message: "developer { name } is required" });
  } else {
    checkString(errors, "developer.name", manifest.developer.name, { required: true, max: 80 });
    checkUrl(errors, "developer.url", manifest.developer.url);
  }

  if (!CATEGORIES.includes(manifest.category)) {
    errors.push({ path: "category", code: "unknown_value", message: `category must be one of: ${CATEGORIES.join(", ")}` });
  }
  checkEnumList(errors, "networks", manifest.networks, NETWORKS, { required: true, minItems: 1 });
  checkEnumList(errors, "capabilities", manifest.capabilities, CAPABILITIES, { required: true });

  const caps = Array.isArray(manifest.capabilities) ? manifest.capabilities : [];
  if (caps.includes("wallet.sign") && !caps.includes("wallet.connect")) {
    errors.push({ path: "capabilities", code: "capability_dependency", message: "wallet.sign requires wallet.connect: the host must know which account is being asked to sign" });
  }
  if (caps.includes("channels.create") && !caps.includes("wallet.connect")) {
    errors.push({ path: "capabilities", code: "capability_dependency", message: "channels.create is billed to an account and requires wallet.connect" });
  }

  if (!isPlainObject(manifest.pricing) || !PRICING_MODELS.includes(manifest.pricing?.model)) {
    errors.push({ path: "pricing.model", code: "unknown_value", message: `pricing.model must be one of: ${PRICING_MODELS.join(", ")}` });
  } else if (manifest.pricing.model === "credits" && !caps.includes("wallet.connect")) {
    errors.push({ path: "pricing.model", code: "capability_dependency", message: "credits pricing is billed to an account and requires the wallet.connect capability" });
  }

  if (!isPlainObject(manifest.privacy) || !PLAINTEXT_ACCESS.includes(manifest.privacy?.plaintextAccess)) {
    errors.push({ path: "privacy.plaintextAccess", code: "unknown_value", message: `privacy.plaintextAccess must be one of: ${PLAINTEXT_ACCESS.join(", ")}` });
  } else {
    const days = manifest.privacy.retentionDays;
    if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 3650)) {
      errors.push({ path: "privacy.retentionDays", code: "invalid_number", message: "privacy.retentionDays must be an integer between 0 and 3650" });
    }
    if (manifest.privacy.plaintextAccess === "hosted" && days === undefined) {
      warnings.push({ path: "privacy.retentionDays", code: "missing_retention", message: "hosted plaintext access should declare retentionDays so users know how long content is kept" });
    }
  }

  if (manifest.oauth !== undefined) {
    if (!isPlainObject(manifest.oauth)) {
      errors.push({ path: "oauth", code: "not_object", message: "oauth must be an object when present" });
    } else {
      checkUrl(errors, "oauth.clientIdMetadataUrl", manifest.oauth.clientIdMetadataUrl);
      const uris = manifest.oauth.redirectUris;
      if (uris !== undefined) {
        if (!Array.isArray(uris) || uris.length === 0 || uris.length > 8) {
          errors.push({ path: "oauth.redirectUris", code: "invalid_list", message: "oauth.redirectUris must list 1-8 redirect URIs" });
        } else {
          uris.forEach((uri, i) => checkUrl(errors, `oauth.redirectUris[${i}]`, uri, { required: true }));
        }
      }
      if (!manifest.oauth.clientIdMetadataUrl && !uris) {
        warnings.push({ path: "oauth", code: "empty_oauth", message: "oauth block declares neither clientIdMetadataUrl nor redirectUris and has no effect" });
      }
    }
  }

  if (manifest.routes !== undefined) {
    if (!Array.isArray(manifest.routes) || manifest.routes.length > 16) {
      errors.push({ path: "routes", code: "invalid_list", message: "routes must be an array of at most 16 entries" });
    } else {
      const seen = new Set();
      manifest.routes.forEach((route, i) => {
        if (!isPlainObject(route) || typeof route.path !== "string" || !route.path.startsWith("/") || route.path.includes("#") || route.path.length > 128) {
          errors.push({ path: `routes[${i}].path`, code: "invalid_route", message: "route path must start with /, carry no fragment, and be at most 128 characters" });
        } else if (seen.has(route.path)) {
          errors.push({ path: `routes[${i}].path`, code: "duplicate_value", message: `duplicate route path ${route.path}` });
        } else {
          seen.add(route.path);
        }
        if (isPlainObject(route)) checkString(errors, `routes[${i}].title`, route.title, { required: true, max: 64 });
      });
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** Validate and throw a single Error listing every problem, or return the manifest. */
export function assertManifest(manifest) {
  const { ok, errors } = validateManifest(manifest);
  if (!ok) {
    const list = errors.map((e) => `- ${e.path}: ${e.message}`).join("\n");
    throw new Error(`Invalid Ownerz mini-app manifest:\n${list}`);
  }
  return manifest;
}
