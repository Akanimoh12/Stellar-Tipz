// ──────────────────────────────────────────────────────────────────────────────
// TTL constants
// ──────────────────────────────────────────────────────────────────────────────
//
// All Soroban TTL parameters live here so storage lifetimes are governed by one
// documented table instead of scattered ledger literals.
//
// | Entry class                 | Min threshold | Extend-to target |
// |-----------------------------|---------------|------------------|
// | Contract instance           | ~7 days       | ~31 days         |
// | Temporary tip records       | ~7 days       | ~7 days          |
// | Profile / balance entries   | ~7 days       | ~31 days         |
// | Standard persistent entries | ~7 days       | ~15 days         |
// | Subscription entries        | ~7 days       | ~31 days         |

/// Approximate 7-day TTL in ledgers at ~5 seconds per ledger.
pub const INSTANCE_TTL_MIN_LEDGERS: u32 = 120_960;

/// Approximate 31-day TTL in ledgers at ~5 seconds per ledger.
pub const INSTANCE_TTL_MAX_LEDGERS: u32 = 535_680;

/// TTL for short-lived temporary tip records (~7 days).
pub const TIP_TTL_LEDGERS: u32 = 120_960;

/// Minimum TTL threshold before a profile entry is extended (~7 days).
pub const PROFILE_TTL_MIN_LEDGERS: u32 = BALANCE_TTL_MIN_LEDGERS;

/// Target TTL for profile entries after a bump (~31 days).
pub const PROFILE_TTL_MAX_LEDGERS: u32 = BALANCE_TTL_MAX_LEDGERS;

/// Minimum remaining TTL before a balance-bearing entry is extended (~7 days).
pub const BALANCE_TTL_MIN_LEDGERS: u32 = 120_960;

/// Extend-to target for balance-bearing entries after a bump (~31 days).
pub const BALANCE_TTL_MAX_LEDGERS: u32 = 535_680;

/// Minimum remaining TTL before a standard persistent entry is extended (~7 days).
pub const PERSISTENT_TTL_MIN_LEDGERS: u32 = 120_960;

/// Extend-to target for standard persistent entries after a bump (~15 days).
pub const PERSISTENT_TTL_MAX_LEDGERS: u32 = 267_840;

/// Subscription records and their indexes use the long-lived persistent TTL
/// policy, matching profile storage.
pub const SUBSCRIPTION_TTL_MIN_LEDGERS: u32 = PROFILE_TTL_MIN_LEDGERS;
pub const SUBSCRIPTION_TTL_MAX_LEDGERS: u32 = PROFILE_TTL_MAX_LEDGERS;

/// TTL for pending refund requests (~30 days).
pub const REFUND_REQUEST_TTL_LEDGERS: u32 = 518_400;

/// Ledger validity window for refund requests (~1 day).
pub const REFUND_WINDOW_LEDGERS: u32 = 12_096;
