//! Tip record storage and transfer logic for the Tipz contract.
//!
//! Tips are stored in temporary storage so they expire automatically after a
//! bounded lifetime, while aggregate counters remain in persistent contract
//! state.

use soroban_sdk::{Address, Env, String, Vec};

use crate::credit;
use crate::errors::ContractError;
use crate::events::emit_tip_sent;
use crate::leaderboard;
use crate::storage::{self, DataKey, ExtendedDataKey};
use crate::streaks;
use crate::token;
use crate::types::{ScheduledTip, Tip, MAX_CREATOR_BLOCKED_TIPPERS};
use crate::validation::{validate_message, validate_tip_for_creator};

/// Create a new [`Tip`] record and store it in temporary storage.
pub fn store_tip(
    env: &Env,
    sender: &Address,
    benefactor: Option<Address>,
    creator: &Address,
    amount: i128,
    message: String,
    is_anonymous: bool,
    is_encrypted: bool,
) -> u32 {
    let tip_id = storage::increment_tip_count(env);
    store_tip_with_id(
        env,
        tip_id,
        sender,
        benefactor,
        creator,
        amount,
        message,
        is_anonymous,
        is_encrypted,
    );
    tip_id
}

fn store_tip_with_id(
    env: &Env,
    tip_id: u32,
    sender: &Address,
    benefactor: Option<Address>,
    creator: &Address,
    amount: i128,
    message: String,
    is_anonymous: bool,
    is_encrypted: bool,
) {
    let key = DataKey::Tip(tip_id);

    // Generate pseudonym for anonymous tips: sha256(sender || creator || contract_salt)
    let pseudonym = if is_anonymous {
        let contract_salt = env.current_contract_address();
        // Convert addresses to their canonical string bytes and concatenate
        // with a separator to keep the input unambiguous.
        let mut data = soroban_sdk::Bytes::new(env);
        for addr in [sender, creator, &contract_salt] {
            let addr_str = addr.to_string();
            let len = addr_str.len() as usize;
            let mut buf = [0u8; 80]; // Max address string length is 64.
            addr_str.copy_into_slice(&mut buf[..len]);
            data.extend_from_slice(&buf[..len]);
            data.extend_from_slice(b"|");
        }

        let hash = env.crypto().sha256(&data);
        Some(soroban_sdk::Bytes::from(hash))
    } else {
        None
    };

    let tip = Tip {
        id: tip_id,
        sender: sender.clone(),
        benefactor: if is_anonymous {
            None
        } else {
            benefactor.or(Some(sender.clone()))
        },
        creator: creator.clone(),
        amount,
        message,
        timestamp: env.ledger().timestamp(),
        ledger: env.ledger().sequence(),
        is_anonymous,
        is_encrypted,
        pseudonym,
    };

    env.storage().temporary().set(&key, &tip);
    storage::set_tip_ttl(env, &key);
}

/// Retrieve a single tip by its ID (internal truth — includes the real sender).
///
/// Used by refund flows that must resolve the actual tipper.
pub fn get_tip(env: &Env, tip_id: u32) -> Option<Tip> {
    env.storage().temporary().get(&DataKey::Tip(tip_id))
}

/// Replace identifying sender data on anonymous tips for public views.
///
/// The stored tip keeps its real sender internally (needed for refunds);
/// only public reads are masked. The stable `pseudonym` hash remains so
/// clients can still group tips from one anonymous tipper.
fn redact_public_tip(env: &Env, mut tip: Tip) -> Tip {
    if tip.is_anonymous {
        tip.sender = env.current_contract_address();
    }
    tip
}

/// Retrieve a single tip by its ID for public display.
///
/// Anonymous tips have their sender replaced with the contract address;
/// non-anonymous tips are returned unchanged.
pub fn get_tip_public(env: &Env, tip_id: u32) -> Option<Tip> {
    get_tip(env, tip_id).map(|tip| redact_public_tip(env, tip))
}

/// Maximum number of tips returned per page.
const MAX_PAGE_LIMIT: u32 = 50;

/// Return up to `limit` recent tips received by `creator`, newest first,
/// starting from `offset` entries back in the creator's tip index.
///
/// - `limit` is capped at 50.
/// - `offset` of 0 means start from the most recent tip.
/// - Expired tips are silently skipped; the result may contain fewer entries.
pub fn get_recent_tips(env: &Env, creator: &Address, limit: u32, offset: u32) -> Vec<Tip> {
    let limit = if limit > MAX_PAGE_LIMIT {
        MAX_PAGE_LIMIT
    } else {
        limit
    };
    let count = storage::get_creator_tip_count(env, creator);
    let mut result = Vec::new(env);
    let mut found = 0_u32;

    // Start iterating from (count - offset) downward
    let start = count.saturating_sub(offset);
    let mut index = start;

    while index > 0 && found < limit {
        index -= 1;
        if let Some(tip_id) = env
            .storage()
            .temporary()
            .get::<DataKey, u32>(&DataKey::CreatorTip(creator.clone(), index))
        {
            if let Some(tip) = get_tip(env, tip_id) {
                result.push_back(redact_public_tip(env, tip));
                found += 1;
            }
        }
    }

    result
}

/// Return up to `limit` recent tips sent by `tipper`, newest first.
///
/// This is the tipper's own view: senders are NOT redacted, so a tipper
/// always sees the real addresses behind their own tips.
///
/// Expired tips are silently skipped, so the returned vector may contain fewer
/// than `limit` entries.
pub fn get_tips_by_tipper(env: &Env, tipper: &Address, limit: u32) -> Vec<Tip> {
    let count = storage::get_tipper_tip_count(env, tipper);
    let mut result = Vec::new(env);
    let mut found = 0_u32;
    let mut index = count;

    while index > 0 && found < limit {
        index -= 1;
        if let Some(tip_id) = env
            .storage()
            .temporary()
            .get::<DataKey, u32>(&DataKey::TipperTip(tipper.clone(), index))
        {
            if let Some(tip) = get_tip(env, tip_id) {
                result.push_back(tip);
                found += 1;
            }
        }
    }

    result
}

/// Maximum tip amount accepted per single call (100 000 XLM in stroops).
pub const MAX_TIP_AMOUNT: i128 = 1_000_000_000_000_i128;

/// Maximum per-creator tip count stored in the profile.
pub const MAX_TIP_COUNT: u32 = u32::MAX;

/// Block a tipper from sending future tips to `creator`.
pub fn block_tipper(env: &Env, creator: &Address, tipper: &Address) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    creator.require_auth();
    if !storage::has_profile(env, creator) {
        return Err(ContractError::NotRegistered);
    }
    if creator == tipper {
        return Err(ContractError::CannotTipSelf);
    }
    if storage::is_creator_blocked_tipper(env, creator, tipper) {
        return Ok(());
    }
    if storage::get_creator_blocked_tipper_count(env, creator) >= MAX_CREATOR_BLOCKED_TIPPERS {
        return Err(ContractError::BlocklistLimitReached);
    }
    storage::set_creator_blocked_tipper(env, creator, tipper, env.ledger().timestamp());
    crate::events::emit_tipper_blocked(env, creator, tipper);
    Ok(())
}

/// Remove a tipper from `creator`'s blocklist.
pub fn unblock_tipper(env: &Env, creator: &Address, tipper: &Address) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    creator.require_auth();
    if !storage::has_profile(env, creator) {
        return Err(ContractError::NotRegistered);
    }
    storage::remove_creator_blocked_tipper(env, creator, tipper);
    crate::events::emit_tipper_unblocked(env, creator, tipper);
    Ok(())
}

pub fn is_tipper_blocked(env: &Env, creator: &Address, tipper: &Address) -> bool {
    storage::is_creator_blocked_tipper(env, creator, tipper)
}

pub fn get_blocked_tipper_count(env: &Env, creator: &Address) -> u32 {
    storage::get_creator_blocked_tipper_count(env, creator)
}

/// Abort when the caller pinned min-tip or fee values that no longer match
/// current config. Runs before any mutation or event so a rejected tip leaves
/// contract state unchanged. Omitting both params is a no-op.
fn check_pinned_config(
    env: &Env,
    expected_min_tip: Option<i128>,
    expected_fee_bps: Option<u32>,
) -> Result<(), ContractError> {
    if expected_min_tip.is_none() && expected_fee_bps.is_none() {
        return Ok(());
    }

    let config = storage::get_runtime_config(env).ok_or(ContractError::NotInitialized)?;
    if let Some(expected) = expected_min_tip {
        if expected != config.min_tip_amount {
            return Err(ContractError::ConfigMismatch);
        }
    }
    if let Some(expected) = expected_fee_bps {
        if expected != config.fee_bps {
            return Err(ContractError::ConfigMismatch);
        }
    }
    Ok(())
}

/// Send an XLM tip from `tipper` to a registered `creator`.
///
/// `expected_min_tip` and `expected_fee_bps` let the caller pin the config the
/// UI displayed. A mismatch aborts with [`ContractError::ConfigMismatch`]
/// before any state change. Omitting either value (passing `None`) skips that
/// check.
pub fn send_tip(
    env: &Env,
    tipper: &Address,
    creator: &Address,
    amount: i128,
    message: &String,
    is_anonymous: bool,
    is_encrypted: bool,
    expected_min_tip: Option<i128>,
    expected_fee_bps: Option<u32>,
) -> Result<(), ContractError> {
    check_pinned_config(env, expected_min_tip, expected_fee_bps)?;
    storage::extend_instance_ttl(env);
    let config = storage::get_runtime_config(env).ok_or(ContractError::NotInitialized)?;
    if storage::is_paused(env, crate::types::PauseFlag::Tips) || storage::is_paused(env, crate::types::PauseFlag::All) {
        return Err(ContractError::ContractPaused);
    }
    tipper.require_auth();
    crate::validation::check_rate_limit_with_config(
        env,
        tipper,
        &config.admin,
        &config.rate_limit,
    )?;

    let mut profile = storage::get_profile_opt(env, creator).ok_or(ContractError::NotRegistered)?;

    if tipper == creator {
        return Err(ContractError::CannotTipSelf);
    }

    if storage::is_profile_deactivated(env, creator) {
        return Err(ContractError::ProfileDeactivated);
    }
    if storage::is_creator_blocked_tipper(env, creator, tipper) {
        return Err(ContractError::TipperBlocked);
    }

    validate_tip_for_creator(env, creator, amount)?;
    validate_message(message)?;

    let contract_address = env.current_contract_address();
    // Set reentrancy guard before external token call
    storage::set_reentrancy_guard(env, true);
    // Security: native SAC transfer has no callback path into this contract.
    token::transfer_xlm_with_token(env, &config.native_token, tipper, &contract_address, amount)?;
    // Clear reentrancy guard after the transfer completes
    storage::set_reentrancy_guard(env, false);

    profile.balance = profile
        .balance
        .checked_add(amount)
        .ok_or(ContractError::OverflowError)?;
    profile.total_tips_received = profile
        .total_tips_received
        .checked_add(amount)
        .ok_or(ContractError::OverflowError)?;
    profile.total_tips_count = profile
        .total_tips_count
        .checked_add(1)
        .ok_or(ContractError::OverflowError)?;

    // Update streak tracking before recomputing the creator score.
    streaks::record_tip_streak(env, tipper, creator);

    // Update credit score based on new tip totals
    profile.credit_score =
        credit::calculate_credit_score_with_streak(env, &profile, env.ledger().timestamp());

    storage::set_profile(env, &profile);
    // Record when this score was stored for staleness reporting (#1186).
    credit::mark_credit_computed(env, creator);

    // Track sender-creator volume for leaderboard concentration cap
    let sender_creator_volume = storage::add_sender_creator_volume(env, tipper, creator, amount);
    let max_contribution_bps = config.max_sender_contribution_bps;

    // Calculate the amount that counts towards leaderboard (apply concentration cap)
    let leaderboard_amount = if max_contribution_bps >= 10000 {
        amount // No cap
    } else {
        let max_allowed = profile.total_tips_received
            .checked_mul(max_contribution_bps as i128)
            .and_then(|v| v.checked_div(10000))
            .unwrap_or(amount);
        let previous_sender_volume = sender_creator_volume.saturating_sub(amount);
        if previous_sender_volume >= max_allowed {
            0 // Sender already at cap, no leaderboard credit
        } else {
            let remaining = max_allowed.saturating_sub(previous_sender_volume);
            if amount > remaining {
                remaining
            } else {
                amount
            }
        }
    };

    leaderboard::update_all_leaderboards_for_active(env, &profile, leaderboard_amount);

    // Update goal progress
    crate::goals::update_goal_progress(env, creator, amount);

    // Bump TTL for both Profile and UsernameToAddress together.
    storage::bump_existing_profile_ttl(env, creator);
    storage::bump_username_ttl(env, &profile.username);

    let mut tip_state = storage::get_or_build_send_tip_state(env);
    let tip_id = tip_state.tip_count;
    tip_state.tip_count += 1;
    tip_state.total_tips_volume = tip_state
        .total_tips_volume
        .checked_add(amount)
        .ok_or(ContractError::OverflowError)?;

    let now = env.ledger().timestamp();
    if now - tip_state.stats_window_start > 86400 {
        tip_state.stats_window_start = now;
        tip_state.tips_last_24h = 1;
        tip_state.volume_last_24h = amount;
    } else {
        // Saturating: the 24h counters are accumulators that must never
        // overflow under overflow-checks = true (issue #042).
        tip_state.tips_last_24h = tip_state.tips_last_24h.saturating_add(1);
        tip_state.volume_last_24h = tip_state.volume_last_24h.saturating_add(amount);
    }

    store_tip_with_id(
        env,
        tip_id,
        tipper,
        None,
        creator,
        amount,
        message.clone(),
        is_anonymous,
        is_encrypted,
    );
    storage::add_tipper_tip(env, tipper, tip_id);
    storage::add_creator_tip(env, creator, tip_id);
    let timestamp = now;

    storage::apply_send_tip_state(env, &tip_state);
    storage::set_creator_last_active(env, creator, now);

    emit_tip_sent(
        env,
        tip_id,
        tipper,
        creator,
        amount,
        message,
        timestamp,
        is_anonymous,
        is_encrypted,
    );

    Ok(())
}

/// Send a tip on behalf of someone else.
pub fn send_tip_on_behalf(
    env: &Env,
    sender: &Address,
    on_behalf_of: &Address,
    creator: &Address,
    amount: i128,
    message: &String,
) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    crate::admin::require_not_paused(env)?;
    sender.require_auth();
    on_behalf_of.require_auth();
    crate::validation::check_rate_limit(env, sender)?;

    if !storage::has_profile(env, creator) {
        return Err(ContractError::NotRegistered);
    }

    if storage::is_profile_deactivated(env, creator) {
        return Err(ContractError::ProfileDeactivated);
    }

    if sender == creator || on_behalf_of == creator {
        return Err(ContractError::CannotTipSelf);
    }

    validate_tip_for_creator(env, creator, amount)?;
    validate_message(message)?;

    let contract_address = env.current_contract_address();
    // Set reentrancy guard before external token call
    storage::set_reentrancy_guard(env, true);
    token::transfer_xlm(env, sender, &contract_address, amount)?;
    // Clear reentrancy guard after the transfer completes
    storage::set_reentrancy_guard(env, false);

    let mut profile = storage::get_profile(env, creator);
    profile.balance = profile
        .balance
        .checked_add(amount)
        .ok_or(ContractError::OverflowError)?;
    profile.total_tips_received = profile
        .total_tips_received
        .checked_add(amount)
        .ok_or(ContractError::OverflowError)?;
    profile.total_tips_count = profile
        .total_tips_count
        .checked_add(1)
        .ok_or(ContractError::OverflowError)?;

    profile.credit_score = credit::calculate_credit_score(&profile, env.ledger().timestamp());

    storage::set_profile(env, &profile);
    credit::mark_credit_computed(env, creator);
    leaderboard::update_all_leaderboards(env, &profile, amount);

    storage::bump_profile_ttl(env, creator);
    storage::bump_username_ttl(env, &profile.username);

    let tip_id = store_tip(
        env,
        sender,
        Some(on_behalf_of.clone()),
        creator,
        amount,
        message.clone(),
        false,
        false,
    );
    storage::add_tipper_tip(env, sender, tip_id);
    storage::add_tipper_tip(env, on_behalf_of, tip_id); // Also show in benefactor's history
    storage::add_creator_tip(env, creator, tip_id);
    let timestamp = env.ledger().timestamp();

    storage::add_to_tips_volume(env, amount)?;
    crate::stats::update_24h_stats(env, amount);
    crate::stats::mark_creator_active(env, creator);

    emit_tip_sent(
        env, tip_id, sender, creator, amount, message, timestamp, false, false,
    );

    Ok(())
}

/// Withdraw accumulated tips from the caller's profile balance.
///
/// The withdrawal amount is split into a protocol fee (sent to the fee
/// collector) and the net amount (sent to the creator). The fee is calculated
/// using the current `fee_bps` setting.
///
/// # Parameters
/// - `caller` – the creator withdrawing their tips (must be registered)
/// - `amount` – the gross withdrawal amount in stroops (must be > 0 and ≤ balance)
///
/// # Errors
/// - [`ContractError::NotRegistered`] if `caller` has no profile
/// - [`ContractError::InvalidAmount`] if `amount` is ≤ 0
/// - [`ContractError::InsufficientBalance`] if `amount` > profile balance or contract lacks XLM
pub fn withdraw_tips(env: &Env, caller: &Address, amount: i128) -> Result<(), ContractError> {
    if storage::is_paused(env, crate::types::PauseFlag::Withdrawals) || storage::is_paused(env, crate::types::PauseFlag::All) {
        return Err(ContractError::ContractPaused);
    }
    caller.require_auth();

    if !storage::has_profile(env, caller) {
        return Err(ContractError::NotRegistered);
    }

    let mut profile = storage::get_profile(env, caller);
    let amount = crate::validation::validate_withdrawal_amount(
        amount,
        storage::get_min_withdrawal_amount(env),
        profile.balance,
    )?;

    // Calculate fee and net amount
    let fee_bps = storage::get_fee_bps(env);
    // Security: fee path is mandatory for all withdrawals (no fee bypass branch).
    let (fee, net) = crate::fees::calculate_fee(amount, fee_bps)?;

    let contract_address = env.current_contract_address();
    let fee_collector = storage::get_fee_collector(env);

    crate::circuit_breaker::record_withdrawal_or_trip(env, amount)?;
    // Set reentrancy guard before external token calls
    storage::set_reentrancy_guard(env, true);
    // Transfer net amount to creator
    token::transfer_xlm(env, &contract_address, caller, net)?;
    // Clear reentrancy guard after first transfer
    storage::set_reentrancy_guard(env, false);

    // Transfer fee to collector (if fee > 0)
    if fee > 0 {
        storage::set_reentrancy_guard(env, true);
        token::transfer_xlm(env, &contract_address, &fee_collector, fee)?;
        // Clear reentrancy guard after second transfer
        storage::set_reentrancy_guard(env, false);
    }

    // Update profile balance
    profile.balance -= amount;
    storage::set_profile(env, &profile);

    // Bump TTL for both Profile and UsernameToAddress together.
    storage::bump_profile_ttl(env, caller);
    storage::bump_username_ttl(env, &profile.username);

    // Update global fees counter
    if fee > 0 {
        storage::add_to_fees(env, fee)?;
    }

    // Emit withdrawal event: (creator, net, fee)
    crate::events::emit_tips_withdrawn(env, caller, net, fee);

    // Emit fee collection event with operation kind and fee_bps for historical reconciliation
    crate::events::emit_fee_collected(env, "withdrawal", caller, amount, fee, net, fee_bps);

    Ok(())
}

/// Time-delayed emergency withdrawal that survives contract pause (#1178).
///
/// If the contract remains paused past `EMERGENCY_WITHDRAWAL_DELAY_SECS` (7 days),
/// creators may withdraw their accrued tips fee-free even while paused.
pub fn emergency_withdraw_tips(
    env: &Env,
    caller: &Address,
    amount: i128,
) -> Result<(), ContractError> {
    caller.require_auth();

    if !storage::is_paused(env, crate::types::PauseFlag::All) {
        return Err(ContractError::ContractNotPaused);
    }

    let paused_at = storage::get_paused_at(env).ok_or(ContractError::ContractNotPaused)?;
    let now = env.ledger().timestamp();
    let threshold = paused_at.saturating_add(crate::admin::EMERGENCY_WITHDRAWAL_DELAY_SECS);

    if now < threshold {
        return Err(ContractError::EmergencyWithdrawalNotAllowed);
    }

    if !storage::has_profile(env, caller) {
        return Err(ContractError::NotRegistered);
    }

    if amount <= 0 {
        return Err(ContractError::InvalidAmount);
    }

    let mut profile = storage::get_profile(env, caller);
    if profile.balance < amount {
        return Err(ContractError::InsufficientBalance);
    }

    let contract_address = env.current_contract_address();

    // Set reentrancy guard before external token call
    storage::set_reentrancy_guard(env, true);
    // Transfer full requested amount without charging fees (fee-free emergency exit)
    token::transfer_xlm(env, &contract_address, caller, amount)?;
    // Clear reentrancy guard after the transfer completes
    storage::set_reentrancy_guard(env, false);

    profile.balance -= amount;
    storage::set_profile(env, &profile);

    storage::bump_profile_ttl(env, caller);
    storage::bump_username_ttl(env, &profile.username);

    // Emit distinct emergency withdrawal event
    crate::events::emit_emergency_withdrawal(env, caller, amount);

    Ok(())
}

/// Schedule a tip for future delivery.
///
/// The tip amount is locked in the contract until the delivery time.
/// The sender can cancel the tip before delivery (with a cancellation fee).
///
/// # Parameters
/// - `sender` – the address scheduling the tip
/// - `creator` – the recipient creator address
/// - `amount` – the tip amount in stroops
/// - `message` – optional message for the tip
/// - `deliver_at` – timestamp when the tip should be delivered
///
/// # Errors
/// - [`ContractError::NotInitialized`] if contract not initialized
/// - [`ContractError::ContractPaused`] if contract is paused
/// - [`ContractError::NotRegistered`] if creator has no profile
/// - [`ContractError::ProfileDeactivated`] if creator profile is deactivated
/// - [`ContractError::CannotTipSelf`] if sender == creator
/// - [`ContractError::InvalidAmount`] if amount <= 0
/// - [`ContractError::InvalidInput`] if deliver_at is in the past
pub fn send_scheduled_tip(
    env: &Env,
    sender: &Address,
    creator: &Address,
    amount: i128,
    message: &String,
    deliver_at: u64,
) -> Result<u32, ContractError> {
    storage::extend_instance_ttl(env);
    let config = storage::get_runtime_config(env).ok_or(ContractError::NotInitialized)?;
    if storage::is_paused(env, crate::types::PauseFlag::Tips) || storage::is_paused(env, crate::types::PauseFlag::All) {
        return Err(ContractError::ContractPaused);
    }
    sender.require_auth();
    crate::validation::check_rate_limit_with_config(
        env,
        sender,
        &config.admin,
        &config.rate_limit,
    )?;

    if !storage::has_profile(env, creator) {
        return Err(ContractError::NotRegistered);
    }

    if storage::is_profile_deactivated(env, creator) {
        return Err(ContractError::ProfileDeactivated);
    }

    if sender == creator {
        return Err(ContractError::CannotTipSelf);
    }

    if amount <= 0 {
        return Err(ContractError::InvalidAmount);
    }

    let now = env.ledger().timestamp();
    if deliver_at <= now {
        return Err(ContractError::InvalidInput);
    }

    validate_message(message)?;

    // Lock the funds in the contract
    let contract_address = env.current_contract_address();
    token::transfer_xlm_with_token(env, &config.native_token, sender, &contract_address, amount)?;

    // Create scheduled tip
    let scheduled_tip_id = storage::increment_scheduled_tip_count(env);
    let scheduled_tip = ScheduledTip {
        id: scheduled_tip_id,
        sender: sender.clone(),
        creator: creator.clone(),
        amount,
        message: message.clone(),
        deliver_at,
        delivered: false,
        delivered_at: None,
        cancelled: false,
        cancelled_at: None,
        created_at: now,
    };

    storage::set_scheduled_tip(env, scheduled_tip_id, &scheduled_tip);
    storage::add_sender_scheduled_tip(env, sender, scheduled_tip_id);
    storage::add_creator_scheduled_tip(env, creator, scheduled_tip_id);

    // Emit event
    crate::events::emit_scheduled_tip_created(
        env,
        scheduled_tip_id,
        sender,
        creator,
        amount,
        deliver_at,
    );

    Ok(scheduled_tip_id)
}

/// Deliver a scheduled tip at or after the scheduled time.
///
/// This can be called by anyone after the delivery time has passed.
/// The tip is transferred to the creator's balance.
///
/// # Parameters
/// - `scheduled_tip_id` – the ID of the scheduled tip to deliver
///
/// # Errors
/// - [`ContractError::NotFound`] if scheduled tip doesn't exist
/// - [`ContractError::InvalidInput`] if tip already delivered or cancelled
/// - [`ContractError::InvalidInput`] if delivery time hasn't passed yet
pub fn deliver_scheduled_tip(env: &Env, scheduled_tip_id: u32) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    crate::admin::require_not_paused(env)?;

    let mut scheduled_tip =
        storage::get_scheduled_tip(env, scheduled_tip_id).ok_or(ContractError::NotFound)?;

    if scheduled_tip.delivered {
        return Err(ContractError::InvalidInput);
    }

    if scheduled_tip.cancelled {
        return Err(ContractError::InvalidInput);
    }

    let now = env.ledger().timestamp();
    if now < scheduled_tip.deliver_at {
        return Err(ContractError::InvalidInput);
    }

    // Mark as delivered
    scheduled_tip.delivered = true;
    scheduled_tip.delivered_at = Some(now);
    storage::set_scheduled_tip(env, scheduled_tip_id, &scheduled_tip);

    // Update creator profile
    let mut profile = storage::get_profile(env, &scheduled_tip.creator);
    profile.balance = profile
        .balance
        .checked_add(scheduled_tip.amount)
        .ok_or(ContractError::OverflowError)?;
    profile.total_tips_received = profile
        .total_tips_received
        .checked_add(scheduled_tip.amount)
        .ok_or(ContractError::OverflowError)?;
    profile.total_tips_count = profile
        .total_tips_count
        .checked_add(1)
        .ok_or(ContractError::OverflowError)?;

    // Update streak tracking
    streaks::record_tip_streak(env, &scheduled_tip.sender, &scheduled_tip.creator);

    // Update credit score
    profile.credit_score = credit::calculate_credit_score_with_streak(env, &profile, now);

    storage::set_profile(env, &profile);
    credit::mark_credit_computed(env, &scheduled_tip.creator);
    leaderboard::update_all_leaderboards_for_active(env, &profile, scheduled_tip.amount);

    // Update goal progress
    crate::goals::update_goal_progress(env, &scheduled_tip.creator, scheduled_tip.amount);

    // Bump TTL
    storage::bump_existing_profile_ttl(env, &scheduled_tip.creator);
    storage::bump_username_ttl(env, &profile.username);

    // Create a regular tip record
    let tip_id = store_tip(
        env,
        &scheduled_tip.sender,
        None,
        &scheduled_tip.creator,
        scheduled_tip.amount,
        scheduled_tip.message.clone(),
        false,
        false,
    );
    storage::add_tipper_tip(env, &scheduled_tip.sender, tip_id);
    storage::add_creator_tip(env, &scheduled_tip.creator, tip_id);

    // Update stats
    storage::add_to_tips_volume(env, scheduled_tip.amount)?;
    crate::stats::update_24h_stats(env, scheduled_tip.amount);
    crate::stats::mark_creator_active(env, &scheduled_tip.creator);

    // Emit tip sent event
    emit_tip_sent(
        env,
        tip_id,
        &scheduled_tip.sender,
        &scheduled_tip.creator,
        scheduled_tip.amount,
        &scheduled_tip.message,
        now,
        false,
        false,
    );

    // Emit scheduled tip delivered event
    crate::events::emit_scheduled_tip_delivered(env, scheduled_tip_id, &scheduled_tip.creator);

    Ok(())
}

/// Cancel a scheduled tip before delivery.
///
/// The sender can cancel the tip and receive a refund minus a cancellation fee.
///
/// # Parameters
/// - `scheduled_tip_id` – the ID of the scheduled tip to cancel
///
/// # Errors
/// - [`ContractError::NotFound`] if scheduled tip doesn't exist
/// - [`ContractError::InvalidInput`] if tip already delivered or cancelled
/// - [`ContractError::InvalidInput`] if delivery time has already passed
/// - [`ContractError::Unauthorized`] if caller is not the sender
pub fn cancel_scheduled_tip(
    env: &Env,
    caller: &Address,
    scheduled_tip_id: u32,
) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    crate::admin::require_not_paused(env)?;
    caller.require_auth();

    let mut scheduled_tip =
        storage::get_scheduled_tip(env, scheduled_tip_id).ok_or(ContractError::NotFound)?;

    if scheduled_tip.sender != *caller {
        return Err(ContractError::NotAuthorized);
    }

    if scheduled_tip.delivered {
        return Err(ContractError::InvalidInput);
    }

    if scheduled_tip.cancelled {
        return Err(ContractError::InvalidInput);
    }

    let now = env.ledger().timestamp();
    if now >= scheduled_tip.deliver_at {
        return Err(ContractError::InvalidInput);
    }

    // Mark as cancelled
    scheduled_tip.cancelled = true;
    scheduled_tip.cancelled_at = Some(now);
    storage::set_scheduled_tip(env, scheduled_tip_id, &scheduled_tip);

    // Calculate refund with cancellation fee (1% fee)
    let cancellation_fee = scheduled_tip.amount / 100;
    let refund_amount = scheduled_tip.amount - cancellation_fee;

    // Set reentrancy guard before external token calls
    storage::set_reentrancy_guard(env, true);
    // Refund the sender
    let contract_address = env.current_contract_address();
    token::transfer_xlm(env, &contract_address, &scheduled_tip.sender, refund_amount)?;
    // Clear reentrancy guard after refund
    storage::set_reentrancy_guard(env, false);

    // Send cancellation fee to fee collector
    if cancellation_fee > 0 {
        storage::set_reentrancy_guard(env, true);
        let fee_collector = storage::get_fee_collector(env);
        token::transfer_xlm(env, &contract_address, &fee_collector, cancellation_fee)?;
        // Clear reentrancy guard after fee transfer
        storage::set_reentrancy_guard(env, false);
        storage::add_to_fees(env, cancellation_fee)?;
    }

    // Emit event
    crate::events::emit_scheduled_tip_cancelled(
        env,
        scheduled_tip_id,
        &scheduled_tip.sender,
        refund_amount,
        cancellation_fee,
    );

    Ok(())
}

/// Get a scheduled tip by ID.
pub fn get_scheduled_tip(env: &Env, scheduled_tip_id: u32) -> Option<ScheduledTip> {
    storage::get_scheduled_tip(env, scheduled_tip_id)
}

/// Get scheduled tips for a sender.
pub fn get_scheduled_tips_by_sender(
    env: &Env,
    sender: &Address,
    limit: u32,
    offset: u32,
) -> Vec<ScheduledTip> {
    let limit = if limit > MAX_PAGE_LIMIT {
        MAX_PAGE_LIMIT
    } else {
        limit
    };
    let ids = storage::get_sender_scheduled_tip_ids(env, sender);
    let mut result = Vec::new(env);
    let mut found = 0_u32;

    for (i, tip_id) in ids.iter().enumerate() {
        if (i as u32) < offset {
            continue;
        }
        if found >= limit {
            break;
        }
        if let Some(tip) = storage::get_scheduled_tip(env, tip_id) {
            result.push_back(tip);
            found += 1;
        }
    }

    result
}

/// Get scheduled tips for a creator.
pub fn get_scheduled_tips_by_creator(
    env: &Env,
    creator: &Address,
    limit: u32,
    offset: u32,
) -> Vec<ScheduledTip> {
    let limit = if limit > MAX_PAGE_LIMIT {
        MAX_PAGE_LIMIT
    } else {
        limit
    };
    let ids = storage::get_creator_scheduled_tip_ids(env, creator);
    let mut result = Vec::new(env);
    let mut found = 0_u32;

    for (i, tip_id) in ids.iter().enumerate() {
        if (i as u32) < offset {
            continue;
        }
        if found >= limit {
            break;
        }
        if let Some(tip) = storage::get_scheduled_tip(env, tip_id) {
            result.push_back(tip);
            found += 1;
        }
    }

    result
}

/// Send tips to multiple creators in a single atomic transaction.
///
/// All-or-nothing semantics: if any recipient is invalid or other check fails,
/// the entire batch reverts. Per-tip events emit individually so the indexer
/// needs no changes.
///
/// # Parameters
/// - `tipper` – the address sending all tips (must authenticate)
/// - `recipients` – Vec<(creator_address, amount_in_stroops)>, max 5 entries
/// - `message` – single message for all tips in the batch (max 280 chars)
///
/// # Returns
/// Ok with number of tips processed on success, or ContractError on any failure
/// (which reverts the entire batch).
///
/// # Errors
/// - [`ContractError::BatchTooLarge`] if more than MAX_BATCH_TIP_SIZE recipients
/// - [`ContractError::InvalidInput`] if recipients is empty
/// - [`ContractError::NotRegistered`] if any recipient doesn't have a profile
/// - [`ContractError::CannotTipSelf`] if tipper tries to tip themselves
/// - [`ContractError::TipperBlocked`] if any creator has blocked the tipper
/// - [`ContractError::BelowCreatorMinimum`] if any tip is below creator's minimum
/// - Any other error from send_tip logic (paused, rate limited, etc.)
pub fn batch_tip(
    env: &Env,
    tipper: &Address,
    recipients: Vec<(Address, i128)>,
    message: &String,
) -> Result<u32, ContractError> {
    use crate::types::MAX_BATCH_TIP_SIZE;

    // Validation: check batch size
    let batch_len = recipients.len() as u32;
    if batch_len == 0 {
        return Err(ContractError::InvalidInput);
    }
    if batch_len > MAX_BATCH_TIP_SIZE {
        return Err(ContractError::BatchTooLarge);
    }

    // Pre-flight checks (before any state mutations)
    storage::extend_instance_ttl(env);
    let config = storage::get_runtime_config(env).ok_or(ContractError::NotInitialized)?;
    
    if storage::is_paused(env, crate::types::PauseFlag::Tips)
        || storage::is_paused(env, crate::types::PauseFlag::All)
    {
        return Err(ContractError::ContractPaused);
    }
    
    tipper.require_auth();
    crate::validation::check_rate_limit_with_config(
        env,
        tipper,
        &config.admin,
        &config.rate_limit,
    )?;

    // Validate message once
    validate_message(message)?;

    // Validate all recipients exist and pass pre-flight checks before any transfers
    // This ensures all-or-nothing: if any recipient is invalid, entire batch reverts
    let mut profiles = Vec::new(env);
    for i in 0..batch_len {
        let (creator, amount) = recipients.get(i).ok_or(ContractError::InvalidInput)?;
        
        // Check creator exists
        let profile = storage::get_profile_opt(env, &creator)
            .ok_or(ContractError::NotRegistered)?;

        // Check self-tipping
        if tipper == &creator {
            return Err(ContractError::CannotTipSelf);
        }

        // Check profile not deactivated
        if storage::is_profile_deactivated(env, &creator) {
            return Err(ContractError::ProfileDeactivated);
        }

        // Check if creator blocked tipper
        if storage::is_creator_blocked_tipper(env, &creator, tipper) {
            return Err(ContractError::TipperBlocked);
        }

        // Validate tip amount
        validate_tip_for_creator(env, &creator, amount)?;

        profiles.push_back(profile);
    }

    if profiles.len() != batch_len {
        return Err(ContractError::InvalidInput);
    }

    // Transfer all tokens (set reentrancy guard once for batch)
    let contract_address = env.current_contract_address();
    storage::set_reentrancy_guard(env, true);
    
    let mut total_amount: i128 = 0;
    for i in 0..batch_len {
        let (_, amount) = recipients.get(i).ok_or(ContractError::InvalidInput)?;
        total_amount = total_amount
            .checked_add(amount)
            .ok_or(ContractError::OverflowError)?;
    }

    // Single transfer of total amount
    token::transfer_xlm_with_token(env, &config.native_token, tipper, &contract_address, total_amount)?;
    storage::set_reentrancy_guard(env, false);

    // Process each tip (state mutations, events)
    let now = env.ledger().timestamp();
    let mut tip_state = storage::get_or_build_send_tip_state(env);

    for i in 0..batch_len {
        let (creator, amount) = recipients.get(i).ok_or(ContractError::InvalidInput)?;
        let mut profile = storage::get_profile(env, &creator);

        // Update profile balance and counts
        profile.balance = profile
            .balance
            .checked_add(amount)
            .ok_or(ContractError::OverflowError)?;
        profile.total_tips_received = profile
            .total_tips_received
            .checked_add(amount)
            .ok_or(ContractError::OverflowError)?;
        profile.total_tips_count = profile
            .total_tips_count
            .checked_add(1)
            .ok_or(ContractError::OverflowError)?;

        // Update streak tracking
        streaks::record_tip_streak(env, tipper, &creator);

        // Update credit score
        profile.credit_score =
            credit::calculate_credit_score_with_streak(env, &profile, now);

        // Persist profile
        storage::set_profile(env, &profile);
        credit::mark_credit_computed(env, &creator);

        // Track sender-creator volume for leaderboard concentration cap
        let sender_creator_volume = storage::add_sender_creator_volume(env, tipper, &creator, amount);
        let max_contribution_bps = config.max_sender_contribution_bps;

        // Calculate leaderboard amount (apply concentration cap)
        let leaderboard_amount = if max_contribution_bps >= 10000 {
            amount
        } else {
            let max_allowed = profile
                .total_tips_received
                .checked_mul(max_contribution_bps as i128)
                .and_then(|v| v.checked_div(10000))
                .unwrap_or(amount);
            let previous_sender_volume = sender_creator_volume.saturating_sub(amount);
            if previous_sender_volume >= max_allowed {
                0
            } else {
                let remaining = max_allowed.saturating_sub(previous_sender_volume);
                if amount > remaining {
                    remaining
                } else {
                    amount
                }
            }
        };

        // Update leaderboards
        leaderboard::update_all_leaderboards_for_active(env, &profile, leaderboard_amount);

        // Update goal progress
        crate::goals::update_goal_progress(env, &creator, amount);

        // Allocate tip ID
        let tip_id = tip_state.tip_count;
        tip_state.tip_count = tip_state.tip_count.checked_add(1)
            .ok_or(ContractError::OverflowError)?;
        tip_state.total_tips_volume = tip_state
            .total_tips_volume
            .checked_add(amount)
            .ok_or(ContractError::OverflowError)?;

        // Update 24h stats
        if now - tip_state.stats_window_start > 86400 {
            tip_state.stats_window_start = now;
            tip_state.tips_last_24h = 1;
            tip_state.volume_last_24h = amount;
        } else {
            tip_state.tips_last_24h = tip_state.tips_last_24h.saturating_add(1);
            tip_state.volume_last_24h = tip_state.volume_last_24h.saturating_add(amount);
        }

        // Store tip record
        store_tip_with_id(
            env,
            tip_id,
            tipper,
            None,
            &creator,
            amount,
            message.clone(),
            false,
            false,
        );
        storage::add_tipper_tip(env, tipper, tip_id);
        storage::add_creator_tip(env, &creator, tip_id);

        // Bump TTLs
        storage::bump_existing_profile_ttl(env, &creator);
        storage::bump_username_ttl(env, &profile.username);
        storage::set_creator_last_active(env, &creator, now);

        // Emit individual tip event (indexer compatibility)
        emit_tip_sent(
            env,
            tip_id,
            tipper,
            &creator,
            amount,
            message,
            now,
            false,
            false,
        );
    }

    // Persist updated state
    storage::apply_send_tip_state(env, &tip_state);

    Ok(batch_len)
}
