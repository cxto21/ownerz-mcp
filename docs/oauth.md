# MCP OAuth 2.1

Ownerz implements the MCP authorization specification for HTTP
transports: OAuth 2.1 authorization-code flow with PKCE, so MCP
clients connect by URL alone and no API key is ever pasted into a
config file. Legacy Bearer API keys remain as a fallback for scripts,
CI, and clients without OAuth support.

## Discovery

- `POST /mcp` without a credential returns `401` with
  `WWW-Authenticate: Bearer resource_metadata="https://ownerz.naiamstudio.com/.well-known/oauth-protected-resource", scope="tools:run"`.
- `GET /.well-known/oauth-protected-resource` (and `.../mcp`) — RFC 9728
  protected-resource metadata: `resource` is the canonical MCP URL,
  `authorization_servers` names this origin.
- `GET /.well-known/oauth-authorization-server` — RFC 8414 metadata:
  authorization, token, registration and revocation endpoints,
  `code_challenge_methods_supported: ["S256"]`,
  `client_id_metadata_document_supported: true`,
  `authorization_response_iss_parameter_supported: true`.

## Client registration

Two paths, in the order the MCP spec prefers:

1. **Client ID Metadata Document (CIMD):** `client_id` is an `https://`
   URL serving a JSON document whose `client_id` matches the URL, with
   `redirect_uris` and `token_endpoint_auth_method: "none"`. The
   document is fetched server-side (private/loopback hosts refused),
   validated, and cached in KV for one hour. `private_key_jwt` clients
   are not supported yet.
2. **Dynamic Client Registration (RFC 7591):** `POST /oauth/register`
   with `redirect_uris` (https, or http on loopback for native
   clients), optional `client_name`, `grant_types`, `scope`, and
   `token_endpoint_auth_method` (`none`, `client_secret_post`, or
   `client_secret_basic`). Confidential clients receive a secret once;
   only its SHA-512 hash is stored. Registration is rate-limited per IP.

Redirect URIs must match exactly, except loopback URIs may use any
port (RFC 8252 §7.3). Fragments and userinfo are refused.

## Authorization

`GET /oauth/authorize` requires `response_type=code`, a registered
`client_id` + `redirect_uri`, PKCE `code_challenge` with
`code_challenge_method=S256`, optional `scope` (subset of
`catalog:read`, `tools:run`, `balance:read`, `topup:create`),
`state`, and the RFC 8707 `resource` indicator naming the MCP URL.

The consent page is authenticated by the existing wallet web session
(SNIP-12 signature, 7-day httpOnly cookie) — the Starknet wallet is
the login. Without a session, the page sends the human to connect on
the home page and reload. The human approves a subset of the requested
scopes and a spending cap (100–10,000 credits). The consent form is
CSRF-protected with a token derived from the session cookie, which a
cross-site form cannot know.

Approval creates a grant backed by an internal `api_keys` row
(`kind = 'oauth'`, random unusable key material) so the existing
scope/spending-cap accounting applies unchanged, plus a single-use
authorization code (5 minutes, hash-only storage). The redirect back
to the client carries `code`, `state`, and `iss` (RFC 9207). Denial
redirects with `error=access_denied`. Errors are only redirected to a
validated redirect URI; unknown clients get an error page instead.

## Tokens

`POST /oauth/token` (form-encoded):

- `grant_type=authorization_code`: verifies client authentication (if
  confidential), redirect URI, resource, and the PKCE verifier; the
  code is consumed atomically, so replays fail.
- `grant_type=refresh_token`: rotates on every use. Presenting an
  already-rotated or revoked refresh token revokes the whole token
  family and the grant (RFC 9700 reuse detection).

Access tokens (`ownerz_oat_…`) last 1 hour. Refresh tokens
(`ownerz_ort_…`) last 30 days, bounded by the 90-day grant lifetime.
Only SHA-512 hashes are stored. `POST /oauth/revoke` (RFC 7009)
revokes an access token, or the whole family + grant for a refresh
token.

OAuth access tokens authenticate `/mcp` and `/api/*` exactly like
legacy API keys, with the grant's scopes and spending cap. Grants do
not appear in the API-key list and do not count toward the API-key
limit. Revoking/rotating account API keys does not kill OAuth grants;
revoke the grant itself via `/oauth/revoke` or let it expire.

## Legacy API keys

Still supported for scripts and CI. Store the key in a secret store or
the `OWNERZ_API_KEY` environment variable and reference only the
variable in client config (`Bearer ${OWNERZ_API_KEY}` in Claude Code,
`${env:OWNERZ_API_KEY}` in Cursor, `bearer_token_env_var` in Codex).
Never write the key value into a repo config file.

## Limits, honestly

- Consent requires an existing wallet session; there is no embedded
  wallet-connect on the consent page yet (connect on the home page,
  then reload).
- Scope enforcement matches legacy keys: `tools:run` gates paid tool
  execution and other spend paths; some account actions only require
  authentication. The spending cap always applies to credit spend.
- CIMD `private_key_jwt` client authentication is not implemented.
- Tokens are opaque and server-side (revocable), not JWTs; there is no
  introspection endpoint because Ownerz is both authorization and
  resource server.
