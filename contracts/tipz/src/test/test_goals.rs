//! Tests for goal tracking functionality

#![cfg(test)]

use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events},
    token, Address, Env, String, Symbol,
};

use crate::test::test_init::setup_test_contract_default;
use crate::TipzContractClient;

fn fund_tipper(client: &TipzContractClient, env: &Env, tipper: &Address) {
    let token = client.get_config().native_token;
    token::StellarAssetClient::new(env, &token).mint(tipper, &100_000_000_000);
}

/// Find the `goal_completed` event in `env.events().all()` and return its data.
/// Panics if the event is not found.
fn find_goal_completed_event(env: &Env) -> (Address, u64, i128, i128, u32) {
    let all = env.events().all();
    for i in 0..all.len() {
        let (_contract, topics, data) = all.get(i).unwrap();
        if topics.len() == 2 {
            let t0 = topics.get(0).unwrap();
            let t1 = topics.get(1).unwrap();
            if Symbol::new(env, "goal").shallow_eq(&t0)
                && symbol_short!("completed").to_val().shallow_eq(&t1)
            {
                return soroban_sdk::FromVal::from_val(env, &data);
            }
        }
    }
    panic!("goal_completed event not found");
}

/// Assert that no `goal_completed` event exists in `env.events().all()`.
fn assert_no_goal_completed_event(env: &Env) {
    let all = env.events().all();
    for i in 0..all.len() {
        let (_contract, topics, _data) = all.get(i).unwrap();
        if topics.len() == 2 {
            let t0 = topics.get(0).unwrap();
            let t1 = topics.get(1).unwrap();
            if Symbol::new(env, "goal").shallow_eq(&t0)
                && symbol_short!("completed").to_val().shallow_eq(&t1)
            {
                panic!("unexpected goal_completed event found at index {}", i);
            }
        }
    }
}

#[test]
fn test_set_and_track_goal() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);
    let tipper = Address::generate(&env);
    fund_tipper(&client, &env, &tipper);

    // Register creator
    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    // Set goal (target > MIN_TIP so the tip doesn't fully reach it)
    let desc = String::from_str(&env, "Raise funds for new equipment");
    let deadline = env.ledger().timestamp() + 86400; // 1 day from now
    client.set_goal(&creator, &2_000_000, &desc, &deadline);

    // Send tip (must be >= MIN_TIP = 1_000_000)
    client.send_tip(&tipper, &creator, &1_000_000, &String::from_str(&env, "Good luck!"), &false, &false, &None, &None);

    // Check goal progress
    let goal = client.get_goal(&creator);
    assert_eq!(goal.raised, 1_000_000);
    assert_eq!(goal.target, 2_000_000);
    assert!(goal.active);
    assert!(goal.reached_at.is_none());
}

#[test]
fn test_goal_reached_event() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);
    let tipper = Address::generate(&env);
    fund_tipper(&client, &env, &tipper);

    // Register creator
    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    // Set goal
    let desc = String::from_str(&env, "Small goal");
    client.set_goal(&creator, &1_000_000, &desc, &0);

    // Send tip that reaches goal
    client.send_tip(&tipper, &creator, &1_000_000, &String::from_str(&env, "Here you go!"), &false, &false, &None, &None);

    // Check goal is reached
    let goal = client.get_goal(&creator);
    assert_eq!(goal.raised, 1_000_000);
    assert!(goal.reached_at.is_some());
}

#[test]
fn test_cancel_goal() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);

    // Register creator
    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    // Set goal
    let desc = String::from_str(&env, "Test goal");
    client.set_goal(&creator, &1_000_000, &desc, &0);

    // Cancel goal
    client.cancel_goal(&creator);

    // Check goal is inactive
    let goal = client.get_goal(&creator);
    assert!(!goal.active);
}

#[test]
fn test_get_goal_when_none_exists() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);

    // Register creator
    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    // Try to get goal when none exists
    let result = client.try_get_goal(&creator);
    assert_eq!(result, Err(Ok(crate::errors::ContractError::NotFound)));
}

#[test]
fn test_multiple_sequential_goals() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);

    // Register creator
    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    // Set first goal
    let desc1 = String::from_str(&env, "First goal");
    client.set_goal(&creator, &1_000_000, &desc1, &0);

    // Set second goal (should archive first)
    let desc2 = String::from_str(&env, "Second goal");
    client.set_goal(&creator, &2_000_000, &desc2, &0);

    // Check active goal is the second one
    let goal = client.get_goal(&creator);
    assert_eq!(goal.target, 2_000_000);
    assert_eq!(goal.description, desc2);

    // Check archived goals
    let archived = client.get_archived_goals(&creator);
    assert_eq!(archived.len(), 1);
}

// ── goal_completed event tests ────────────────────────────────────────────────

#[test]
fn test_goal_completed_emitted_on_exact_target_hit() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    client.set_goal(&creator, &1000, &String::from_str(&env, "Exact hit"), &0);

    // Tip exactly to the target
    client.send_tip(&tipper, &creator, &1000, &String::from_str(&env, "Exact!"), &false, &false, &None, &None);

    let (ev_creator, _goal_id, ev_target, ev_final, _ledger) = find_goal_completed_event(&env);
    assert_eq!(ev_creator, creator);
    assert_eq!(ev_target, 1000);
    assert_eq!(ev_final, 1000);
}

#[test]
fn test_goal_completed_emitted_on_overshoot() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);
    let tipper = Address::generate(&env);

    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    client.set_goal(&creator, &500, &String::from_str(&env, "Small goal"), &0);

    // Tip exceeds the target
    client.send_tip(&tipper, &creator, &800, &String::from_str(&env, "Big tip!"), &false, &false, &None, &None);

    let (ev_creator, _goal_id, ev_target, ev_final, _ledger) = find_goal_completed_event(&env);
    assert_eq!(ev_creator, creator);
    assert_eq!(ev_target, 500);
    assert_eq!(ev_final, 800);
}

#[test]
fn test_goal_completed_not_re_emitted_after_completion() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);
    let tipper1 = Address::generate(&env);
    let tipper2 = Address::generate(&env);

    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    client.set_goal(&creator, &1000, &String::from_str(&env, "Goal"), &0);

    // First tip completes the goal
    client.send_tip(&tipper1, &creator, &1000, &String::from_str(&env, "Done!"), &false, &false, &None, &None);

    // Drain events from the first tip
    let _ = env.events().all();

    // Second tip after completion should NOT emit goal_completed
    client.send_tip(&tipper2, &creator, &500, &String::from_str(&env, "Extra"), &false, &false, &None, &None);

    assert_no_goal_completed_event(&env);
}


fn count_goal_reached_events(env: &Env) -> u32 {
    let all = env.events().all();
    let mut count = 0_u32;
    for i in 0..all.len() {
        let (_contract, topics, _data) = all.get(i).unwrap();
        if topics.len() == 2 {
            let t0 = topics.get(0).unwrap();
            let t1 = topics.get(1).unwrap();
            if Symbol::new(env, "goal").shallow_eq(&t0)
                && symbol_short!("reached").to_val().shallow_eq(&t1)
            {
                count += 1;
            }
        }
    }
    count
}

#[test]
fn test_goal_completion_is_idempotent_on_overshoot() {
    let env = Env::default();
    env.mock_all_auths();

    let (client, _admin, _fee_collector, _native_token) = setup_test_contract_default(&env);

    let creator = Address::generate(&env);
    let tipper1 = Address::generate(&env);
    let tipper2 = Address::generate(&env);
    fund_tipper(&client, &env, &tipper1);
    fund_tipper(&client, &env, &tipper2);

    client.register_profile(
        &creator,
        &String::from_str(&env, "creator"),
        &String::from_str(&env, "Creator"),
        &String::from_str(&env, "Bio"),
        &String::from_str(&env, ""),
        &String::from_str(&env, ""),
    );

    client.set_goal(&creator, &1_000_000, &String::from_str(&env, "Goal"), &0);

    client.send_tip(&tipper1, &creator, &1_200_000, &String::from_str(&env, "Overshoot"), &false, &false, &None, &None);
    let first_raised = client.get_goal(&creator).raised;
    assert_eq!(first_raised, 1_200_000);

    let reached_before = count_goal_reached_events(&env);
    let _ = env.events().all();

    client.send_tip(&tipper2, &creator, &500_000, &String::from_str(&env, "Extra"), &false, &false, &None, &None);

    let goal = client.get_goal(&creator);
    assert_eq!(goal.raised, 1_700_000);
    assert!(goal.completed);
    assert!(goal.reached_at.is_some());
    assert_eq!(count_goal_reached_events(&env), reached_before);
    assert_no_goal_completed_event(&env);
}
