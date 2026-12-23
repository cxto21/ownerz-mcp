//! Marketplace split/dispute primitives for Sepolia rehearsal.
//! Mainnet deployment requires Ethan naming/funding it explicitly.
pub const COMMISSION_BPS: u256 = 210;
pub const DISPUTE_WINDOW_SECONDS: u64 = 172800;
pub fn commission(amount: u256) -> u256 { amount * COMMISSION_BPS / 10000 }
pub fn seller_amount(amount: u256) -> u256 { amount - commission(amount) }
pub fn dispute_open(paid_at: u64, now: u64) -> bool { now >= paid_at && now <= paid_at + DISPUTE_WINDOW_SECONDS }
