# @ownerz/miniapp

Zero-dependency SDK for Ownerz mini-apps: a manifest schema and
validator, a host adapter that works inside Ownerz, inside a
Ready-style wallet in-app browser, in an iframe host, or in a plain
browser, and deep links into Ownerz surfaces.

Status: developer preview. The manifest format and bridge protocol are
version 1 and may still change before a public catalog launch. Nothing
here moves money or signs for the user: signing and paying always end
in the user's own wallet, on a surface that shows network and amount
first.

## Use

```js
import { createHostAdapter, validateManifest } from "@ownerz/miniapp";

const adapter = createHostAdapter();
console.log(adapter.host); // { kind, transport, capabilities }

const { address } = await adapter.wallet.connect();
await adapter.payments.pay({ paymentLinkId: "plink_..." });
// No host bridge? pay() resolves { status: "redirect_required", url }
// pointing at the Ownerz checkout page instead of throwing.
```

Validate a manifest in CI or before submitting to a catalog:

```js
const { ok, errors, warnings } = validateManifest(manifestJson);
```

## Contents

- `src/manifest.mjs` — manifest v1 rules and validator (collects every
  error; unknown keys warn for forward compatibility).
- `manifest.schema.json` — the same shape as JSON Schema for editors.
  The runtime validator adds cross-field rules the schema cannot
  express, and wins on any disagreement.
- `src/host.mjs` — host detection and the bridge adapter
  (native bridge, injected wallet provider, origin-allowlisted
  `postMessage` fallback).
- `src/deep-links.mjs` — deep links to Ownerz pay/unlock/claim/sign/
  channel pages. Links carry only an object id, never a secret.
- `test/` — `node --test` suites for the validator, host detection,
  bridge fallbacks, and origin checks. Run `npm test`.

Platform documentation lives in `docs/platform/` at the repository
root; a worked example lives in `examples/bastion-miniapp/`.
