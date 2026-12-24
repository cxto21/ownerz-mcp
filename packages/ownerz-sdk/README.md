# @ownerz/sdk

Server-side TypeScript client for Ownerz Platform (Starknet Sepolia
testnet only). Credentials are the real wire shapes:
`ow_pk_test_...` publishable, `ow_sk_test_...` secret,
`ow_sess_...` Connect session, `ow_whsec_...` webhook secret.

```ts
import { OwnerzServerClient } from "@ownerz/sdk";

const ownerz = new OwnerzServerClient(
  { baseUrl: "https://ownerz.naiamstudio.com" },
  process.env.OWNERZ_SECRET_KEY!, // ow_sk_test_..., server only
);

const charge = await ownerz.charge(
  { credits: 100, subject },
  { idempotencyKey: "order-123" },
);
await ownerz.channels.create({ expires_in_seconds: 86400, subject });
await ownerz.paymentRequests.create({ amount_usd: 10, subject });
await ownerz.entitlementGrant({ entitlement_key: "pro", subject });
```

There is deliberately no product-key management surface: keys are
created, rotated and revoked only from the developer console with a
fresh wallet signature, never with a secret key.

Idempotency keys travel in the JSON body as `idempotency_key`.
Idempotent mutations and GETs retry; Connect code exchange is
single-use and never retries automatically. User-funded charges need
an active Connect grant with `billing:charge`; a subject id alone does
not authorize charging the user.

Webhook receivers verify `Ownerz-Signature: t=<unix>,v1=<hex>` with
`verifyWebhookSignature(secret, rawBody, header)` (HMAC-SHA-512 over
`${t}.${rawBody}`, 5-minute tolerance).
