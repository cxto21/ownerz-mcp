//! Ownerz soulbound badge contracts.
//!
//! Version 1 is `badge`. Version 2 is `badge_v2`. Version 2 uses
//! signed issuer terms. A claim requires a valid issuer signature.
//! The signature binds the chain and the contract. Version 1 source
//! stays in place. The deployed version 1 class stays reproducible
//! from that source. `mock_account` is a
//! test-only SRC6 account. Do not deploy the mock in production.
//! See README.md for the claim-link design and trust assumptions.

pub mod badge;
pub mod badge_v2;
pub mod interfaces;
pub mod mock_account;
