use soroban_sdk::{Address, Env, String, Vec};

use crate::errors::ContractError;
use crate::events;
use crate::storage::{self, ExtendedDataKey};
use crate::tips;
use crate::types::Subscription;

/// Change the amount of an active subscription immediately. No proration is
/// applied; the new amount is charged at the next renewal, preserving its ID
/// and due date.
pub fn change_tier(env: &Env, subscriber: Address, creator: Address, new_amount: i128) -> Result<Subscription, ContractError> {
    subscriber.require_auth();
    if new_amount <= 0 { return Err(ContractError::InvalidAmount); }
    let key = ExtendedDataKey::Subscription(subscriber.clone(), creator.clone());
    let mut sub: Subscription = env.storage().persistent().get(&key).ok_or(ContractError::NotFound)?;
    if !sub.active { return Err(ContractError::NotFound); }
    let old_amount = sub.amount;
    sub.amount = new_amount;
    env.storage().persistent().set(&key, &sub);
    storage::bump_subscription_ttl(env, &subscriber, &creator);
    events::emit_subscription_tier_changed(env, &subscriber, &creator, old_amount, new_amount);
    Ok(sub)
}

/// Create a new recurring tip subscription.
pub fn create_subscription(
    env: &Env,
    subscriber: Address,
    creator: Address,
    amount: i128,
    interval_days: u32,
) -> Result<Subscription, ContractError> {
    if storage::is_paused(env, crate::types::PauseFlag::Subscriptions)
        || storage::is_paused(env, crate::types::PauseFlag::All)
    {
        return Err(ContractError::ContractPaused);
    }
    subscriber.require_auth();

    if amount <= 0 {
        return Err(ContractError::InvalidAmount);
    }

    if !storage::has_profile(env, &creator) {
        return Err(ContractError::NotRegistered);
    }

    if storage::is_profile_deactivated(env, &creator) {
        return Err(ContractError::ProfileDeactivated);
    }

    if subscriber == creator {
        return Err(ContractError::CannotTipSelf);
    }

    if ![1, 7, 30].contains(&interval_days) {
        return Err(ContractError::InvalidInput);
    }
    let sub_key = ExtendedDataKey::Subscription(subscriber.clone(), creator.clone());
    let existing: Option<Subscription> = env.storage().persistent().get(&sub_key);
    if let Some(ref current) = existing {
        if current.active {
            // Never reset the current period or increase its charge mid-period.
            // Overdue charges must be settled before scheduling different terms.
            if env.ledger().timestamp() >= current.next_due {
                return Err(ContractError::InvalidInput);
            }
            env.storage().persistent().set(
                &ExtendedDataKey::SubscriptionChange(subscriber.clone(), creator.clone()),
                &(amount, interval_days),
            );
            events::emit_subscription_change(
                env,
                &subscriber,
                &creator,
                amount,
                interval_days,
                current.next_due,
            );
            return Ok(current.clone());
        }
    }

    // Check subscription limit
    let sub_count = get_active_subscription_count(env, &subscriber);
    let limit = storage::get_subscription_limit(env);
    if sub_count >= limit {
        return Err(ContractError::SubscriptionLimitReached);
    }

    let next_due = env.ledger().timestamp() + (interval_days as u64 * 86400);

    let sub = Subscription {
        subscriber: subscriber.clone(),
        creator: creator.clone(),
        amount,
        interval_days,
        next_due,
        active: true,
    };

    env.storage().persistent().set(&sub_key, &sub);

    // Update indices
    if existing.is_none() {
        add_subscriber_to_creator(env, &creator, &subscriber);
        add_creator_to_subscriber(env, &subscriber, &creator);
    }
    storage::bump_subscription_ttl(env, &subscriber, &creator);

    // Add to active subscriptions list
    storage::add_active_subscription(env, &subscriber, &creator);

    events::emit_subscription_created(env, &subscriber, &creator, amount, interval_days, next_due);

    Ok(sub)
}

/// Cancel an existing subscription.
pub fn cancel_subscription(
    env: &Env,
    subscriber: Address,
    creator: Address,
) -> Result<(), ContractError> {
    subscriber.require_auth();

    let sub_key = ExtendedDataKey::Subscription(subscriber.clone(), creator.clone());
    if !env.storage().persistent().has(&sub_key) {
        return Err(ContractError::NotFound);
    }

    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&sub_key)
        .ok_or(ContractError::NotFound)?;
    if !sub.active {
        return Err(ContractError::NotFound);
    }

    // Recurring tips are donations: cancellation stops future charges, with no
    // automatic refund of completed tips. Pending changes are discarded.
    env.storage().persistent().remove(&ExtendedDataKey::SubscriptionChange(
        subscriber.clone(),
        creator.clone(),
    ));
    sub.active = false;
    env.storage().persistent().set(&sub_key, &sub);
    storage::bump_subscription_ttl(env, &subscriber, &creator);

    // Remove from active subscriptions list
    storage::remove_active_subscription(env, &subscriber, &creator);

    // Drop the pair from both indices so they only hold active subscriptions (#1869).
    remove_creator_from_subscriber(env, &subscriber, &creator);
    remove_subscriber_from_creator(env, &creator, &subscriber);

    events::emit_subscription_cancelled(env, &subscriber, &creator);

    Ok(())
}

/// Execute up to `limit` due subscriptions in a batched sweep.
/// Returns the number of subscriptions charged.
/// Subscriptions that fail are skipped with an event emitted.
pub fn execute_subscriptions(env: &Env, limit: u32) -> Result<u32, ContractError> {
    let active_subs = storage::get_active_subscriptions(env);
    let mut charged_count = 0_u32;
    let now = env.ledger().timestamp();

    for (subscriber, creator) in active_subs.iter() {
        if charged_count >= limit {
            break;
        }

        let sub_key = ExtendedDataKey::Subscription(subscriber.clone(), creator.clone());
        if let Some(mut sub) = env
            .storage()
            .persistent()
            .get::<ExtendedDataKey, Subscription>(&sub_key)
        {
            if sub.active && now >= sub.next_due {
                // Attempt to execute the due subscription
                match execute_due_subscription_internal(env, &mut sub, now) {
                    Ok(_) => {
                        charged_count += 1;
                        env.storage().persistent().set(&sub_key, &sub);
                        storage::bump_subscription_ttl(env, &subscriber, &creator);
                        events::emit_subscription_executed(
                            env,
                            &subscriber,
                            &creator,
                            sub.amount,
                            sub.interval_days,
                            sub.next_due,
                        );
                    }
                    Err(_) => {
                        // Subscription charge failed - skip and emit event
                        events::emit_subscription_charge_failed(env, &subscriber, &creator);
                    }
                }
            }
        }
    }

    Ok(charged_count)
}

pub fn execute_due_subscription(
    env: &Env,
    subscriber: Address,
    creator: Address,
) -> Result<(), ContractError> {
    let sub_key = ExtendedDataKey::Subscription(subscriber.clone(), creator.clone());
    if !env.storage().persistent().has(&sub_key) {
        return Err(ContractError::NotFound);
    }

    let mut sub: Subscription = env
        .storage()
        .persistent()
        .get(&sub_key)
        .ok_or(ContractError::NotFound)?;
    if !sub.active {
        return Ok(());
    }

    let now = env.ledger().timestamp();
    if now >= sub.next_due {
        execute_due_subscription_internal(env, &mut sub, now)?;
        env.storage().persistent().set(&sub_key, &sub);
        storage::bump_subscription_ttl(env, &subscriber, &creator);
        events::emit_subscription_executed(
            env,
            &subscriber,
            &creator,
            sub.amount,
            sub.interval_days,
            sub.next_due,
        );
    }

    storage::bump_subscription_ttl(env, &subscriber, &creator);
    Ok(())
}

fn execute_due_subscription_internal(
    env: &Env,
    sub: &mut Subscription,
    _now: u64,
) -> Result<(), ContractError> {
    let change_key = ExtendedDataKey::SubscriptionChange(sub.subscriber.clone(), sub.creator.clone());
    if let Some((amount, interval)) = env
        .storage()
        .persistent()
        .get::<ExtendedDataKey, (i128, u32)>(&change_key)
    {
        sub.amount = amount;
        sub.interval_days = interval;
    }
    tips::send_tip(
        env,
        &sub.subscriber,
        &sub.creator,
        sub.amount,
        &String::from_str(env, "Recurring Tip"),
        false,
        false,
        None::<i128>,
        None::<u32>,
    )?;

    env.storage().persistent().remove(&change_key);
    // Advance next_due by exactly one interval, no drift
    sub.next_due = sub
        .next_due
        .saturating_add(sub.interval_days as u64 * 86400);
    Ok(())
}

/// Active subscriptions for `subscriber` (#1869). The subscriber index only
/// holds active pairs, so the scan is bounded by the subscription limit.
pub fn get_subscriptions(env: &Env, subscriber: Address) -> Vec<Subscription> {
    let count = env
        .storage()
        .persistent()
        .get(&ExtendedDataKey::SubscriberSubCount(subscriber.clone()))
        .unwrap_or(0);
    let mut result = Vec::new(env);
    for i in 0..count {
        if let Some(creator) = env
            .storage()
            .persistent()
            .get::<ExtendedDataKey, Address>(&ExtendedDataKey::SubscriberSub(subscriber.clone(), i))
        {
            if let Some(sub) = env
                .storage()
                .persistent()
                .get::<ExtendedDataKey, Subscription>(&ExtendedDataKey::Subscription(subscriber.clone(), creator.clone()))
            {
                if sub.active {
                    storage::bump_subscription_ttl(env, &subscriber, &creator);
                    result.push_back(sub);
                }
            }
        }
    }
    result
}

pub fn get_subscribers(env: &Env, creator: Address) -> Vec<Subscription> {
    let count = env
        .storage()
        .persistent()
        .get(&ExtendedDataKey::CreatorSubCount(creator.clone()))
        .unwrap_or(0);
    let mut result = Vec::new(env);
    for i in 0..count {
        if let Some(subscriber) = env
            .storage()
            .persistent()
            .get::<ExtendedDataKey, Address>(&ExtendedDataKey::CreatorSub(creator.clone(), i))
        {
            if let Some(sub) = env
                .storage()
                .persistent()
                .get::<ExtendedDataKey, Subscription>(&ExtendedDataKey::Subscription(subscriber.clone(), creator.clone()))
            {
                storage::bump_subscription_ttl(env, &subscriber, &creator);
                result.push_back(sub);
            }
        }
    }
    result
}

fn get_active_subscription_count(env: &Env, subscriber: &Address) -> u32 {
    get_subscriptions(env, subscriber.clone())
        .iter()
        .filter(|sub| sub.active)
        .count() as u32
}

// Internal helpers for indexing
fn add_subscriber_to_creator(env: &Env, creator: &Address, subscriber: &Address) {
    let count: u32 = env
        .storage()
        .persistent()
        .get(&ExtendedDataKey::CreatorSubCount(creator.clone()))
        .unwrap_or(0);
    env.storage()
        .persistent()
        .set(&ExtendedDataKey::CreatorSub(creator.clone(), count), subscriber);
    env.storage()
        .persistent()
        .set(&ExtendedDataKey::CreatorSubCount(creator.clone()), &(count + 1));
}

fn add_creator_to_subscriber(env: &Env, subscriber: &Address, creator: &Address) {
    let count: u32 = env
        .storage()
        .persistent()
        .get(&ExtendedDataKey::SubscriberSubCount(subscriber.clone()))
        .unwrap_or(0);
    env.storage()
        .persistent()
        .set(&ExtendedDataKey::SubscriberSub(subscriber.clone(), count), creator);
    env.storage().persistent().set(
        &ExtendedDataKey::SubscriberSubCount(subscriber.clone()),
        &(count + 1),
    );
}

/// Swap-removes `creator` from the subscriber's index so it stays bounded (#1869).
fn remove_creator_from_subscriber(env: &Env, subscriber: &Address, creator: &Address) {
    let count_key = ExtendedDataKey::SubscriberSubCount(subscriber.clone());
    let count: u32 = env.storage().persistent().get(&count_key).unwrap_or(0);
    let found = (0..count).find(|&i| {
        env.storage()
            .persistent()
            .get::<_, Address>(&ExtendedDataKey::SubscriberSub(subscriber.clone(), i))
            .is_some_and(|addr| addr == *creator)
    });
    if let Some(index) = found {
        swap_remove_index(env, &count_key, count, index, |i| {
            ExtendedDataKey::SubscriberSub(subscriber.clone(), i)
        });
    }
}

/// Swap-removes `subscriber` from the creator's index so it stays bounded (#1869).
fn remove_subscriber_from_creator(env: &Env, creator: &Address, subscriber: &Address) {
    let count_key = ExtendedDataKey::CreatorSubCount(creator.clone());
    let count: u32 = env.storage().persistent().get(&count_key).unwrap_or(0);
    let found = (0..count).find(|&i| {
        env.storage()
            .persistent()
            .get::<_, Address>(&ExtendedDataKey::CreatorSub(creator.clone(), i))
            .is_some_and(|addr| addr == *subscriber)
    });
    if let Some(index) = found {
        swap_remove_index(env, &count_key, count, index, |i| {
            ExtendedDataKey::CreatorSub(creator.clone(), i)
        });
    }
}

/// Moves the last entry into `index`, removes the last slot and decrements the count.
fn swap_remove_index<F: Fn(u32) -> ExtendedDataKey>(
    env: &Env,
    count_key: &ExtendedDataKey,
    count: u32,
    index: u32,
    key_at: F,
) {
    let last = count - 1;
    if index != last {
        if let Some(last_addr) = env.storage().persistent().get::<_, Address>(&key_at(last)) {
            env.storage().persistent().set(&key_at(index), &last_addr);
        }
    }
    env.storage().persistent().remove(&key_at(last));
    if last == 0 {
        env.storage().persistent().remove(count_key);
    } else {
        env.storage().persistent().set(count_key, &last);
    }
}
