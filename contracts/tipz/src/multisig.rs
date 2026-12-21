//! Multi-signature admin operations for critical contract functions.
//!
//! Implements a multi-signature approval system where critical operations
//! require N-of-M signatures from authorized signers before execution.

use soroban_sdk::{contracttype, Address, Env, Vec};

use crate::errors::ContractError;
use crate::storage::{self, DataKey, ExtendedDataKey};

/// Default proposal expiry time in seconds (7 days)
pub const DEFAULT_PROPOSAL_EXPIRY: u64 = 7 * 24 * 3600;

/// Action types that can be proposed for multi-sig approval
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    /// Pause the contract
    Pause,
    /// Unpause the contract
    Unpause,
    /// Upgrade contract to new WASM hash
    Upgrade(soroban_sdk::BytesN<32>),
    /// Change fee in basis points
    SetFee(u32),
    /// Rotate admin to new address
    SetAdmin(Address),
}

/// Multi-signature configuration
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct MultisigConfig {
    /// Number of signatures required for execution
    pub required_signatures: u32,
    /// List of authorized signers
    pub signers: Vec<Address>,
    /// Monotonically increasing counter bumped on every config change.
    /// Proposals record the epoch they were created under; a config change
    /// invalidates approvals collected under a prior epoch (#1154).
    pub epoch: u32,
}

/// Proposal state
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Proposal {
    /// Unique proposal ID
    pub id: u32,
    /// Action to execute
    pub action: Action,
    /// Addresses that have approved
    pub approvals: Vec<Address>,
    /// Timestamp when proposal was created
    pub created_at: u64,
    /// Timestamp when proposal expires
    pub expires_at: u64,
    /// Whether the proposal has been executed
    pub executed: bool,
    /// Address that originally proposed the action
    pub proposer: Address,
    /// Whether the proposal has been cancelled
    pub cancelled: bool,
    /// Configuration epoch when the proposal was created (#1154).
    pub epoch: u32,
}

/// Set the multi-signature configuration (admin only)
pub fn set_multisig_config(
    env: &Env,
    admin: &Address,
    required_signatures: u32,
    signers: Vec<Address>,
) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    crate::admin::require_admin(env, admin)?;

    if required_signatures == 0 || required_signatures > signers.len() {
        return Err(ContractError::InvalidAmount);
    }

    let epoch = get_multisig_config(env).map(|c| c.epoch + 1).unwrap_or(0);

    let config = MultisigConfig {
        required_signatures,
        signers,
        epoch,
    };

    env.storage()
        .instance()
        .set(&ExtendedDataKey::MultisigConfig, &config);

    crate::admin::log_admin_action(
        env,
        admin,
        soroban_sdk::Symbol::new(env, "set_multisig_config"),
        soroban_sdk::String::from_str(env, ""),
        crate::admin::u32_to_string(env, required_signatures),
    );

    Ok(())
}

/// Get the current multi-signature configuration
pub fn get_multisig_config(env: &Env) -> Option<MultisigConfig> {
    env.storage().instance().get(&ExtendedDataKey::MultisigConfig)
}

/// Check if multi-sig is enabled
pub fn is_multisig_enabled(env: &Env) -> bool {
    get_multisig_config(env).is_some()
}

/// Propose a new action for multi-sig approval
pub fn propose_action(env: &Env, signer: &Address, action: Action) -> Result<u32, ContractError> {
    storage::extend_instance_ttl(env);
    signer.require_auth();

    let config = get_multisig_config(env).ok_or(ContractError::NotInitialized)?;

    // Verify signer is authorized
    if !config.signers.contains(signer) {
        return Err(ContractError::NotAuthorized);
    }

    // Get next proposal ID
    let proposal_id: u32 = env
        .storage()
        .instance()
        .get(&ExtendedDataKey::NextProposalId)
        .unwrap_or(0);

    let now = env.ledger().timestamp();
    let mut approvals = Vec::new(env);
    approvals.push_back(signer.clone());

    let proposal = Proposal {
        id: proposal_id,
        action: action.clone(),
        approvals,
        created_at: now,
        expires_at: now + DEFAULT_PROPOSAL_EXPIRY,
        executed: false,
        proposer: signer.clone(),
        cancelled: false,
        epoch: config.epoch,
    };

    // Store proposal
    env.storage()
        .instance()
        .set(&ExtendedDataKey::Proposal(proposal_id), &proposal);

    // Increment proposal ID counter
    env.storage()
        .instance()
        .set(&ExtendedDataKey::NextProposalId, &(proposal_id + 1));

    // Emit event
    crate::events::emit_proposal_created(env, proposal_id, signer, &action);

    // Check if we can auto-execute (if required_signatures == 1)
    if config.required_signatures == 1 {
        execute_proposal_internal(env, proposal_id, &config)?;
    }

    Ok(proposal_id)
}

/// Approve an existing proposal
pub fn approve_action(env: &Env, signer: &Address, proposal_id: u32) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    signer.require_auth();

    let config = get_multisig_config(env).ok_or(ContractError::NotInitialized)?;

    // Verify signer is authorized
    if !config.signers.contains(signer) {
        return Err(ContractError::NotAuthorized);
    }

    // Get proposal
    let mut proposal: Proposal = env
        .storage()
        .instance()
        .get(&ExtendedDataKey::Proposal(proposal_id))
        .ok_or(ContractError::NotFound)?;

    // Check if already executed
    if proposal.executed {
        return Err(ContractError::AlreadyVerified);
    }

    // Check if cancelled
    if proposal.cancelled {
        return Err(ContractError::ProposalExpired);
    }

    // Check if expired
    let now = env.ledger().timestamp();
    if now > proposal.expires_at {
        return Err(ContractError::ProposalExpired);
    }

    // Reject if the signer set/threshold changed since this proposal was created (#1154)
    if proposal.epoch != config.epoch {
        return Err(ContractError::ProposalEpochMismatch);
    }

    // Check if already approved by this signer
    if proposal.approvals.contains(signer) {
        return Err(ContractError::AlreadyVerified);
    }

    // Add approval
    proposal.approvals.push_back(signer.clone());

    // Update proposal
    env.storage()
        .instance()
        .set(&ExtendedDataKey::Proposal(proposal_id), &proposal);

    // Emit event
    crate::events::emit_proposal_approved(env, proposal_id, signer);

    // Check if we have enough approvals to execute
    if proposal.approvals.len() >= config.required_signatures {
        execute_proposal_internal(env, proposal_id, &config)?;
    }

    Ok(())
}

/// Cancel a proposal (only the proposer can cancel)
pub fn cancel_proposal(
    env: &Env,
    proposer: &Address,
    proposal_id: u32,
) -> Result<(), ContractError> {
    storage::extend_instance_ttl(env);
    proposer.require_auth();

    let mut proposal: Proposal = env
        .storage()
        .instance()
        .get(&ExtendedDataKey::Proposal(proposal_id))
        .ok_or(ContractError::NotFound)?;

    // Check if already executed
    if proposal.executed {
        return Err(ContractError::AlreadyVerified);
    }

    // Check if already cancelled
    if proposal.cancelled {
        return Err(ContractError::AlreadyVerified);
    }

    // Only the proposer can cancel
    if proposal.proposer != *proposer {
        return Err(ContractError::NotAuthorized);
    }

    // Cancel the proposal
    proposal.cancelled = true;
    env.storage()
        .instance()
        .set(&ExtendedDataKey::Proposal(proposal_id), &proposal);

    // Emit event
    crate::events::emit_proposal_cancelled(env, proposal_id, proposer);

    Ok(())
}

/// Internal function to execute a proposal
fn execute_proposal_internal(
    env: &Env,
    proposal_id: u32,
    config: &MultisigConfig,
) -> Result<(), ContractError> {
    let mut proposal: Proposal = env
        .storage()
        .instance()
        .get(&ExtendedDataKey::Proposal(proposal_id))
        .ok_or(ContractError::NotFound)?;

    // Verify we have enough approvals
    if proposal.approvals.len() < config.required_signatures {
        return Err(ContractError::NotAuthorized);
    }

    // Reject if the signer set/threshold changed since this proposal was created (#1154)
    if proposal.epoch != config.epoch {
        return Err(ContractError::ProposalEpochMismatch);
    }

    // Mark as executed
    proposal.executed = true;
    env.storage()
        .instance()
        .set(&ExtendedDataKey::Proposal(proposal_id), &proposal);

    // Execute the action
    match proposal.action {
        Action::Pause => {
            storage::set_pause_flag(env, crate::types::PauseFlag::All, true);
            crate::events::emit_contract_paused(env, &env.current_contract_address(), crate::types::PauseFlag::All);
        }
        Action::Unpause => {
            storage::set_pause_flag(env, crate::types::PauseFlag::All, false);
            crate::events::emit_contract_unpaused(env, &env.current_contract_address(), crate::types::PauseFlag::All);
        }
        Action::Upgrade(wasm_hash) => {
            env.deployer().update_current_contract_wasm(wasm_hash);
            let new_version = storage::get_version(env) + 1;
            storage::set_version(env, new_version);
        }
        Action::SetFee(fee_bps) => {
            crate::admin::propose_fee_change_inner(env, fee_bps)?;
        }
        Action::SetAdmin(new_admin) => {
            let old_admin = storage::get_admin(env);
            storage::set_admin(env, &new_admin);
            crate::events::emit_admin_changed(env, &old_admin, &new_admin);
        }
    }

    // Emit execution event
    crate::events::emit_proposal_executed(env, proposal_id);

    Ok(())
}

/// Get all pending (non-executed, non-expired, non-cancelled) proposals
pub fn get_pending_proposals(env: &Env) -> Vec<Proposal> {
    let next_id: u32 = env
        .storage()
        .instance()
        .get(&ExtendedDataKey::NextProposalId)
        .unwrap_or(0);

    let mut pending = Vec::new(env);
    let now = env.ledger().timestamp();

    for id in 0..next_id {
        if let Some(proposal) = env
            .storage()
            .instance()
            .get::<ExtendedDataKey, Proposal>(&ExtendedDataKey::Proposal(id))
        {
            if !proposal.executed && !proposal.cancelled && now <= proposal.expires_at {
                pending.push_back(proposal);
            }
        }
    }

    pending
}

/// Remove all proposals that have already expired to keep storage bounded.
///
/// Expired proposals are deleted from instance storage and not returned again by
/// [`get_pending_proposals`]. Calls are intentionally idempotent: the function
/// returns the count of purged records and leaves active proposals untouched.
pub fn purge_expired_proposals(env: &Env) -> u32 {
    let next_id: u32 = env
        .storage()
        .instance()
        .get(&ExtendedDataKey::NextProposalId)
        .unwrap_or(0);

    let now = env.ledger().timestamp();
    let mut purged = 0_u32;

    for id in 0..next_id {
        if let Some(proposal) = env
            .storage()
            .instance()
            .get::<ExtendedDataKey, Proposal>(&ExtendedDataKey::Proposal(id))
        {
            if !proposal.executed && now > proposal.expires_at {
                env.storage().instance().remove(&ExtendedDataKey::Proposal(id));
                purged += 1;
            }
        }
    }

    purged
}

/// Get a specific proposal by ID
pub fn get_proposal(env: &Env, proposal_id: u32) -> Option<Proposal> {
    env.storage()
        .instance()
        .get(&ExtendedDataKey::Proposal(proposal_id))
}
