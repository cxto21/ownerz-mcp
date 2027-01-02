//! Ownerz checkout contracts: an exactly-once payment escrow, the STRK20
//! privacy helper that deposits pool funds into it, and the STRK20 gate
//! anonymizer that proves a shielded-STRK threshold for token-gated
//! private channels.
//!
//! Sepolia lab code, unaudited. See README.md for the deployment runbook,
//! trust assumptions, and the gates that must clear before mainnet use.

pub mod checkout;
pub mod checkout_v2;
pub mod gate;
pub mod helper;
pub mod helper_v2;
pub mod helper_v3;
pub mod helper_v4;
pub mod interfaces;
pub mod mock_erc20;

pub mod marketplace;
