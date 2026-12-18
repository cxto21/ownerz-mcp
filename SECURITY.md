# Security policy

Ownerz handles sensitive documents and prepaid balances, so security reports
are taken seriously and answered before feature work.

## Reporting a vulnerability

- Use GitHub's private vulnerability reporting on this repository
  (Security tab → Report a vulnerability) if it is enabled.
- If it is not, open an issue that says only that you have a security
  report and how to reach you — no details, no proof of concept, no data.
  A maintainer will move the conversation to a private channel.

Please do not disclose publicly until a fix is available or 90 days have
passed, whichever comes first.

## Never put these in an issue, PR, or log

- API keys, trial keys, or session tokens — yours or anyone else's
- Wallet private keys, seed phrases, or STRK20 viewing keys
- Proton passwords, 2FA codes, or recovery material
- `RESULT_ENCRYPTION_KEY`, `RECEIPT_PRIVATE_KEY_JWK`, or any `.dev.vars`
  content
- Personal data or document content, including your own test files if they
  contain real information. Reproduce with synthetic data.

If you accidentally posted a secret, rotate or revoke it first, then tell us.

## Scope

In scope: this repository's Worker code, MCP and HTTP surfaces, ledger and
billing logic, Proton mail-order loop, wallet challenge verification,
top-up verification, and the deployment configuration examples.

Out of scope: third-party services themselves (Cloudflare, Proton, Starknet
RPC providers, wallets), social engineering, and denial of service against
a deployment you do not operate. Rate-limit and abuse-control bypasses in
the code are in scope; volume attacks are not.

## What we promise, and what we do not

Ownerz declares a privacy level for every tool and names its
post-quantum-ready layers exactly. It does not promise absolute anonymity
or full post-quantum security, and reports that assume either will be
answered with the documented model. Sandbox tools see plaintext ephemerally;
that boundary is documented, not a vulnerability by itself. Anything that
crosses a documented boundary — content retained past expiry, charges
without a quote, double settlement, keys stored in plaintext, logs
containing content — is a security bug and we want to hear about it.

## Supported versions

Only the latest release line receives security fixes. Self-hosters should
track releases and redeploy promptly; there is no long-term support branch.
