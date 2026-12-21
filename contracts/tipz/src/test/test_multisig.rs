//! Tests for multi-signature admin operations

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    vec, Address, Env,
};

use crate::errors::ContractError;
use crate::multisig::Action;
use crate::test::test_init::{setup_test_contract, setup_test_contract_with_admin};
use crate::types::PauseFlag;
use crate::TipzContractClient;

const PAUSE_ALL: u32 = PauseFlag::All as u32;

#[test]
fn test_multisig_pause() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);
    let signer3 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    // Set up multi-sig with 2-of-3 requirement
    let signers = vec![&env, signer1.clone(), signer2.clone(), signer3.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    // Propose pause action
    let proposal_id = client.propose_action(&signer1, &Action::Pause);

    // Not yet executed (1 of 2)
    assert!(!client.is_paused(&PAUSE_ALL));

    // Second signer approves
    client.approve_action(&signer2, &proposal_id);

    // Now executed (2 of 2)
    assert!(client.is_paused(&PAUSE_ALL));
}

#[test]
fn test_proposal_expiry() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    let proposal_id = client.propose_action(&signer1, &Action::Pause);

    // Advance time by 8 days (proposal expires after 7 days)
    let current_time = env.ledger().timestamp();
    env.ledger().set_timestamp(current_time + 8 * 24 * 3600);

    // Try to approve expired proposal
    let result = client.try_approve_action(&signer2, &proposal_id);
    assert!(result.is_err());
}

#[test]
fn test_multisig_fee_change() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    // Propose fee change to 500 bps (5%)
    let proposal_id = client.propose_action(&signer1, &Action::SetFee(500));

    // Approve and create the pending fee-change proposal.
    client.approve_action(&signer2, &proposal_id);

    let pending = client.get_pending_fee_change().unwrap();
    assert_eq!(pending.0, 500);
    assert_eq!(client.get_config().fee_bps, 200);
}

#[test]
fn test_multisig_admin_rotation() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let new_admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    // Propose admin change
    let proposal_id = client.propose_action(&signer1, &Action::SetAdmin(new_admin.clone()));

    // Approve and execute
    client.approve_action(&signer2, &proposal_id);

    // Verify admin was changed
    let config = client.get_config();
    assert_eq!(config.admin, new_admin);
}

#[test]
fn test_get_pending_proposals() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    // Create multiple proposals
    client.propose_action(&signer1, &Action::Pause);
    client.propose_action(&signer1, &Action::SetFee(300));

    // Get pending proposals
    let pending = client.get_pending_proposals();
    assert_eq!(pending.len(), 2);
}

#[test]
fn test_expired_proposals_are_purged() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);
    let signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    let proposal_id = client.propose_action(&signer1, &Action::Pause);
    let current_time = env.ledger().timestamp();
    env.ledger().set_timestamp(current_time + 8 * 24 * 3600);

    let purged = client.purge_expired_proposals();
    assert_eq!(purged, 1);
    assert!(client.get_proposal(&proposal_id).is_none());
    assert_eq!(client.get_pending_proposals().len(), 0);
}

#[test]
fn test_unauthorized_signer() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);
    let unauthorized = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    // Unauthorized user tries to propose
    let result = client.try_propose_action(&unauthorized, &Action::Pause);
    assert!(result.is_err());
}

#[test]
fn test_single_signature_auto_execute() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    // Set up 1-of-1 (auto-execute)
    let signers = vec![&env, signer1.clone()];
    client.set_multisig_config(&admin, &1, &signers);

    // Propose pause - should auto-execute
    client.propose_action(&signer1, &Action::Pause);

    // Should be paused immediately
    assert!(client.is_paused(&PAUSE_ALL));
}

// ── Proposal epoch invalidation (#1154) ──────────────────────────────────

#[test]
fn test_approve_fails_after_signer_set_change() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);
    let signer3 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone(), signer3.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    // 1 of 2 approvals so far, proposal is still pending
    let proposal_id = client.propose_action(&signer1, &Action::Pause);
    assert!(!client.is_paused(&PAUSE_ALL));

    // Signer set changes before the second approval lands
    let new_signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &new_signers);

    // The stale approval can no longer push this proposal through
    let result = client.try_approve_action(&signer2, &proposal_id);
    assert_eq!(result, Err(Ok(ContractError::ProposalEpochMismatch)));
    assert!(!client.is_paused(&PAUSE_ALL));
}

#[test]
fn test_approve_fails_after_threshold_change() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);
    let signer3 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone(), signer3.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    let proposal_id = client.propose_action(&signer1, &Action::Pause);

    // Threshold raised from 2 to 3 with the same signer set
    client.set_multisig_config(&admin, &3, &signers);

    let result = client.try_approve_action(&signer2, &proposal_id);
    assert_eq!(result, Err(Ok(ContractError::ProposalEpochMismatch)));
    assert!(!client.is_paused(&PAUSE_ALL));
}

#[test]
fn test_duplicate_multisig_approval_is_rejected_and_not_counted() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);
    let client = setup_test_contract_with_admin(&env, &admin);
    client.set_multisig_config(&admin, &2, &vec![&env, signer1.clone(), signer2.clone()]);
    let proposal_id = client.propose_action(&signer1, &Action::Pause);
    assert_eq!(client.try_approve_action(&signer1, &proposal_id), Err(Ok(ContractError::AlreadyApproved)));
    assert!(!client.is_paused(&PAUSE_ALL));
    client.approve_action(&signer2, &proposal_id);
    assert!(client.is_paused(&PAUSE_ALL));
}

#[test]
fn test_proposal_created_after_config_change_executes_normally() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let signer1 = Address::generate(&env);
    let signer2 = Address::generate(&env);
    let signer3 = Address::generate(&env);

    let client = setup_test_contract_with_admin(&env, &admin);

    let signers = vec![&env, signer1.clone(), signer2.clone(), signer3.clone()];
    client.set_multisig_config(&admin, &2, &signers);

    // Config changes before any proposal is made
    let new_signers = vec![&env, signer1.clone(), signer2.clone()];
    client.set_multisig_config(&admin, &2, &new_signers);

    // A proposal created under the new config approves and executes as usual
    let proposal_id = client.propose_action(&signer1, &Action::Pause);
    client.approve_action(&signer2, &proposal_id);
    assert!(client.is_paused(&PAUSE_ALL));
}
