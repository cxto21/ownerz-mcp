//! Ownerz checkout contracts: an exactly-once payment escrow plus the
//! STRK20 privacy helper that deposits pool funds into it.
//!
//! Sepolia lab code, unaudited. See README.md for the deployment runbook,
//! trust assumptions, and the gates that must clear before mainnet use.

pub mod checkout;
pub mod helper;
pub mod interfaces;
pub mod mock_erc20;
