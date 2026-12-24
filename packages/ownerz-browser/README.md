# @ownerz/browser

Browser client for Ownerz Connect (Starknet Sepolia testnet only):
redirect + PKCE (S256), no popup/postMessage sign/pay surface.

```ts
import { OwnerzBrowserClient } from "@ownerz/browser";

const ownerz = new OwnerzBrowserClient({
  publishableKey: "ow_pk_test_...",
  connectOrigin: "https://ownerz.naiamstudio.com",
  redirectUri: "https://app.example.com/callback",
});

// Start: redirects to /connect/authorize with state + PKCE challenge.
await ownerz.connect({ scopes: ["platform:read"], spendingCapCredits: 0 });

// Callback page: validates state, exchanges the code at
// POST /api/platform/connect/token, returns the ow_sess_ session.
const session = await ownerz.handleCallback();
```

Only `ow_pk_test_...` publishable keys are accepted; a secret key
throws. State and the PKCE verifier live in `sessionStorage` under a
publishable-key-namespaced key and are cleared after callback handling,
success or failure. Spending caps must be one of
0, 100, 500, 1000, 5000, 10000 credits.

Miniapp hosts implement `MiniappHostAdapter` to complete the same
Connect flow through their bridge; the adapter returns only the
Connect session result.
