# Proton integration

Ownerz is Proton-ready without pretending Proton has a public Mail API.

- Proton Mail: encrypted email link, mail-order simulator, Proton Free manual order drafts, and unsent receipt drafts are live. Ethan already has a Proton account, so the first Free manual test can use that address; a dedicated Ownerz mailbox is optional separation. Real automation requires Proton Bridge on a paid plan or a future official API. PQC applies only to eligible encrypted mail when enabled by both accounts.
- Proton Drive: bring-your-own-account backup manifest with SHA-256. The user uploads evidence through the official Drive CLI. Ownerz never receives Drive session tokens or key password. Drive SDK remains a prototype track until third-party commercial terms are ready.
- Proton Pass: operator secret references only, for result encryption, receipt signing, and future paymaster credentials. Secret values never enter the repository or MCP responses.
- Lumo API: disabled external-AI provider track. Enabling it requires a Proton plan with API access, prepaid credits, explicit provider labeling, and a separate privacy level in the catalog.

Version 0.5.0 adds authenticated mail import, explicit approval/rejection, exactly-once execution, result drafts, key lifecycle, rate limits, kill switches, and account export/deletion safeguards.
