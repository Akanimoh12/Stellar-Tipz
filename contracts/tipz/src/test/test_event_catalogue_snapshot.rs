//! Snapshot coverage for the complete contract event catalogue (#1877).
//!
//! Every event helper is invoked once with deterministic representative values.
//! The snapshot intentionally records the topic values and the serialized
//! payload `Val`; changing either the topic tuple or payload tuple shape fails
//! this test.

#![cfg(test)]

extern crate alloc;

use alloc::format;
use alloc::string::String as RustString;
use alloc::vec::Vec as RustVec;

use soroban_sdk::{
    testutils::{Address as _, Events},
    xdr::ScVal,
    Address, BytesN, Env, FromVal, String, Symbol, TryFromVal, Val,
};

use crate::{events, multisig::Action, types::*, TipzContract};

fn snapshot_event_lines(env: &Env) -> RustVec<RustString> {
    env.events()
        .all()
        .iter()
        .map(|(_, topics, data)| {
            let topic_values: RustVec<RustString> = topics
                .iter()
                .map(|value| {
                    format!(
                        "{:?}",
                        ScVal::try_from_val(env, &value)
                            .expect("event topic must be convertible to ScVal")
                    )
                })
                .collect();
            let payload: soroban_sdk::Vec<Val> = soroban_sdk::Vec::from_val(env, &data);
            let payload_shape: RustVec<RustString> = payload
                .iter()
                .map(|value| {
                    format!(
                        "{}",
                        ScVal::try_from_val(env, &value)
                            .expect("event payload must be convertible to ScVal")
                            .name()
                    )
                })
                .collect();
            format!("topics={topic_values:?}; payload_shape={payload_shape:?}")
        })
        .collect()
}

#[test]
fn snapshot_full_contract_event_catalogue() {
    let env = Env::default();
    let contract_id = env.register_contract(None, TipzContract);
    let admin = Address::generate(&env);
    let creator = Address::generate(&env);
    let supporter = Address::generate(&env);
    let token = Address::generate(&env);
    let oracle = Address::generate(&env);
    let text = String::from_str(&env, "catalogue");
    let hash = BytesN::from_array(&env, &[7; 32]);
    let batch_skips = soroban_sdk::vec![
        &env,
        BatchSkip {
            address: creator.clone(),
            reason: 1
        },
    ];
    let audit = AdminAuditEntry {
        id: 1,
        actor: admin.clone(),
        action_kind: Symbol::new(&env, "set_fee"),
        before_value: String::from_str(&env, "1"),
        after_value: String::from_str(&env, "2"),
        ledger_sequence: 3,
        timestamp: 4,
    };

    env.as_contract(&contract_id, || {
        events::emit_admin_audit_log(&env, &audit);
        events::emit_admin_changed(&env, &admin, &creator);
        events::emit_admin_proposed(&env, &admin, &creator);
        events::emit_admin_accepted(&env, &creator);
        events::emit_admin_proposal_cancelled(&env, &admin);
        events::emit_admin_change_proposed(&env, &admin, &creator, 5);
        events::emit_admin_change_confirmed(&env, &admin, &creator);
        events::emit_upgrade_proposed(&env, &hash);
        events::emit_upgrade_cancelled(&env, &admin);
        events::emit_credit_score_updated(&env, &creator, 40, 50);
        events::emit_streak_milestone(&env, &supporter, &creator, 3);
        events::emit_fee_updated(&env, 1, 2);
        events::emit_fee_change_proposed(&env, 1, 2, 10, false);
        events::emit_fee_change_applied(&env, 1, 2);
        events::emit_fee_change_cancelled(&env, &admin, 2);
        events::emit_fee_collector_updated(&env, &creator);
        events::emit_fee_collected(&env, "withdrawal", &creator, 100, 2, 98, 200);
        events::emit_contract_paused(&env, &admin, PauseFlag::Tips);
        events::emit_contract_unpaused(&env, &admin, PauseFlag::Tips);
        events::emit_circuit_breaker_tripped(&env, 100, 200, 300);
        events::emit_emergency_withdrawal(&env, &creator, 400);
        events::emit_migration_started(&env, 1, 2);
        events::emit_migration_completed(&env, 1, 2);
        events::emit_min_tip_amount_updated(&env, 1, 2);
        events::emit_min_withdrawal_amount_updated(&env, 1, 2);
        events::emit_withdrawal_scheduled(&env, &creator, 1, 100, 500);
        events::emit_withdrawal_executed(&env, &creator, 1, 100);
        events::emit_withdrawal_cancelled(&env, &creator, 1);
        events::emit_fee_split_updated(&env, 70, 30);
        events::emit_fee_distributed(&env, 100, true);
        events::emit_pool_distribution(&env, 100, 2);
        events::emit_proposal_created(&env, 1, &admin, &Action::SetFee(2));
        events::emit_proposal_approved(&env, 1, &creator);
        events::emit_proposal_executed(&env, 1);
        events::emit_proposal_cancelled(&env, 1, &admin);
        events::emit_donation_page_updated(&env, &creator);
        events::emit_creator_min_tip_updated(&env, &creator, Some(10));
        events::emit_domain_set(&env, &creator, &text);
        events::emit_domain_verified(&env, &creator, &text);
        events::emit_domain_verification_expired(&env, &creator);
        events::emit_goal_set(&env, &creator, 1_000, &text, 500);
        events::emit_goal_reached(&env, &creator, 1_000, 500);
        events::emit_goal_completed(&env, &creator, 1, 1_000, 1_000, 10);
        events::emit_goal_cancelled(&env, &creator);
        events::emit_x_metrics_batch_skipped(&env, &creator, 1);
        events::emit_x_metrics_batch_completed(&env, 1, 1, batch_skips);
        events::emit_verification_requested(&env, &creator, &VerificationType::Identity);
        events::emit_verification_approved(&env, &creator, &VerificationType::Identity);
        events::emit_verification_revoked(&env, &creator);
        events::emit_subscription_created(&env, &supporter, &creator, 10, 7, 500);
        events::emit_subscription_cancelled(&env, &supporter, &creator);
        events::emit_subscription_executed(&env, &supporter, &creator, 10, 7, 500);
        events::emit_subscription_change(&env, &supporter, &creator, 20, 14, 600);
        events::emit_profile_registered(&env, &creator, &text);
        events::emit_profile_updated(&env, &creator);
        events::emit_profile_deregistered(&env, &creator, &text);
        events::emit_profile_deactivated(&env, &creator, &admin);
        events::emit_profile_reactivated(&env, &creator, &admin);
        events::emit_tipper_blocked(&env, &creator, &supporter);
        events::emit_tipper_unblocked(&env, &creator, &supporter);
        events::emit_tip_sent(&env, 1, &supporter, &creator, 100, &text, 500, false, false);
        events::emit_tips_withdrawn(&env, &creator, 100, 2);
        events::emit_scheduled_tip_created(&env, 1, &supporter, &creator, 100, 500);
        events::emit_scheduled_tip_delivered(&env, 1, &creator);
        events::emit_scheduled_tip_cancelled(&env, 1, &supporter, 98, 2);
        events::emit_token_added(&env, &token, &Some(oracle.clone()));
        events::emit_token_removed(&env, &token);
        events::emit_tip_sent_token(&env, 1, &supporter, &creator, 100, &token, &text, 500);
        events::emit_refund_requested(&env, 1, &supporter, &creator, 100, 98, 2);
        events::emit_refund_approved(&env, 1, &creator, &supporter, 98);
        events::emit_refund_rejected(&env, 1, &creator, &supporter);
        events::emit_refund_auto_approved(&env, 1, &supporter, 98);
        events::emit_refund_expired(&env, 1, &supporter);
        events::emit_refund_config_updated(&env, &admin, 10, 20, 2, 30);
        events::emit_subscription_charge_failed(&env, &supporter, &creator);
    });

    let snapshot = snapshot_event_lines(&env);
    assert_eq!(
        snapshot.len(),
        75,
        "the catalogue must emit every helper exactly once"
    );
    insta::assert_debug_snapshot!(snapshot);
}
