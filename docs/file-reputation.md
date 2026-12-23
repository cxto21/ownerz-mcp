# File reputation & hash check

`file_reputation` is free (quote 0 credits, signed receipt, daily caps 60/account and 1,000/global, KV cache 1 hour). Input is one SHA-256 fingerprint only; never send the file. A hash can identify a known file, so do not submit hashes of confidential files.

Sources verified 2026-12-23:

- CIRCL hashlookup `GET https://hashlookup.circl.lu/lookup/sha256/{hash}`: keyless, CC-BY, commercial use with attribution to https://www.circl.lu/services/hashlookup/. A match is known-file context; `KnownMalicious` is a malware signal; trust above 50 is known-good context, not a safety guarantee.
- Team Cymru MHR DNS TXT via Cloudflare DoH, SHA-256 split 32+32 under `hash.cymru.com`: implemented but gated by `TEAM_CYMRU_MHR_ENABLED=true` because Team Cymru states MHR is free for non-commercial use. Enable only with permission or in a non-commercial deployment.

Verdicts: `known_malware`, `known_good_context`, `known_file`, `unknown`, `unavailable`.

Paid file unlock computes SHA-256 in the seller browser before encryption/upload, sends only the fingerprint, and blocks `known_malware`. Unknown/unavailable continues with a warning.

## Responsibility

Best-effort known-hash check only. Unknown does not mean safe: new or modified malware will not match. No guarantee. The user/agent remains responsible before opening, executing, buying, or selling any file. Ownerz is not liable for undetected or modified malware, to the maximum extent permitted by applicable law. Report harmful files/listings via support with hash + listing URL only; Ownerz may block the hash/listing.
