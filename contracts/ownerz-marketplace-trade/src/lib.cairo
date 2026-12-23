//! Ownerz marketplace + trade contracts.
//!
//! - `OwnerzMarketplaceEscrow`: policy-bound split escrow (for example
//!   97.9% seller / 2.1% Ownerz for paid file unlock, 80/20 for
//!   contributed tools) with a contract-enforced dispute window, freeze,
//!   arbiter resolution between the parties bound at payment time, and
//!   expiry / arbiter-SLA refunds.
//! - `OwnerzMarketplaceHelper`: STRK20 `privacy_invoke` helper that
//!   escrows pool-withdrawn funds into the marketplace escrow under a
//!   poseidon commitment binding secret, seller, token, amount, policy.
//! - `OwnerzTradeEscrow`: conditional atomic swap escrow. No operator,
//!   no arbiter, no admin withdraw: every portion settles to its bound
//!   recipient in one transaction, or every locked portion refunds to
//!   its depositor. Confirmations only count over fully locked funds.
//! - `OwnerzTradeHelper`: STRK20 `privacy_invoke` helper that locks one
//!   private trade portion from shielded funds.
//!
//! Sepolia lab code, unaudited. Mainnet deployment requires the explicit
//! per-rail owner approval plus legal/audit gates in
//! `docs/mainnet-rails-checklist.md`. See README.md and
//! SEPOLIA_DEPLOYMENT.md in this package.

pub mod interfaces;
pub mod marketplace_escrow;
pub mod marketplace_helper;
pub mod mock_erc20;
pub mod mocks;
pub mod trade_escrow;
pub mod trade_helper;
