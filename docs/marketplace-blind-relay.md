# Marketplace and Blind Relay

Marketplace: listed previews public; unlisted by link; private by password. Search title or SHA-256. Sale listing pays size × time + margin; commission 2.1%; dispute report holds payout review 24–48 hours. Transfer mode pays size × TTL, no commission. License terms are shown before purchase and bound to the signed receipt.

Blind Relay MVP: browser/PC node registers an ML-KEM-768 public key; Ownerz queues bounded ciphertext chunks only (ML-KEM-768 + AES-256-GCM + HKDF-SHA-512), expires in 1 hour. Private keys stay on the node. Metadata timing/size is visible; content is not.

Contracts: Sepolia rehearsal first. Marketplace escrow split/dispute and trade conditional estimates: 15–27 STRK total mainnet deploy. No mainnet contract deployment without Ethan naming and funding it.
