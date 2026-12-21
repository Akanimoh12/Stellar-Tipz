#![cfg(test)]

use soroban_sdk::{testutils::Address as _, token, Address, Env, String};

use crate::errors::ContractError;
use crate::types::PauseFlag;
use crate::TipzContract;
use crate::TipzContractClient;

const PAUSE_ALL: u32 = PauseFlag::All as u32;
const PAUSE_TIPS: u32 = PauseFlag::Tips as u32;
const PAUSE_WITHDRAWALS: u32 = PauseFlag::Withdrawals as u32;

fn setup_env() -> (
    Env,
    TipzContractClient<'static>,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register_contract(None, TipzContract);
    let client = TipzContractClient::new(&env, &contract_id);

    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin.clone());
    let token_address = token_contract.address();

    let admin = Address::generate(&env);
    let fee_collector = Address::generate(&env);
    client.initialize(&admin, &fee_collector, &200_u32, &token_address);

    let tipper = Address::generate(&env);
    let creator = Address::generate(&env);

    // Register profile through public API so pause guard is exercised.
    let username = String::from_str(&env, "alice");
    let display_name = String::from_str(&env, "Alice");
    let bio = String::from_str(&env, "");
    let image_url = String::from_str(&env, "");
    let x_handle = String::from_str(&env, "");
    client.register_profile(
        &creator,
        &username,
        &display_name,
        &bio,
        &image_url,
        &x_handle,
    );

    let token_admin_client = token::StellarAssetClient::new(&env, &token_address);
    token_admin_client.mint(&tipper, &500_000_000);
    token_admin_client.mint(&contract_id, &500_000_000);

    (
        env,
        client,
        contract_id,
        admin,
        tipper,
        creator,
        token_address,
    )
}

#[test]
fn test_pause_blocks_tips() {
    let (env, client, _contract_id, admin, tipper, creator, _sac) = setup_env();

    client.pause(&admin, &PAUSE_TIPS);
    assert!(client.is_paused(&PAUSE_TIPS));

    let message = String::from_str(&env, "tip");
    let amount: i128 = 100_000_000;

    let res = client.try_send_tip(&tipper, &creator, &amount, &message, &false, &false, &None, &None);
    assert_eq!(res, Err(Ok(ContractError::ContractPaused)));
}

#[test]
fn test_unpause_allows_tips() {
    let (env, client, _contract_id, admin, tipper, creator, _sac) = setup_env();

    client.pause(&admin, &PAUSE_TIPS);
    client.unpause(&admin, &PAUSE_TIPS);
    assert!(!client.is_paused(&PAUSE_TIPS));

    let message = String::from_str(&env, "tip");
    let amount: i128 = 100_000_000;

    client.send_tip(&tipper, &creator, &amount, &message, &false, &false, &None, &None);
}

#[test]
fn test_only_admin_can_pause() {
    let (env, client, _contract_id, _admin, _tipper, _creator, _sac) = setup_env();

    let attacker = Address::generate(&env);
    let res = client.try_pause(&attacker, &PAUSE_ALL);
    assert_eq!(res, Err(Ok(ContractError::NotAuthorized)));
}


#[test]
fn test_withdraw_blocked_while_paused_and_allowed_after_unpause() {
    let (env, client, contract_id, admin, tipper, creator, sac) = setup_env();

    let amount: i128 = 100_000_000;
    let message = String::from_str(&env, "tip");
    client.send_tip(&tipper, &creator, &amount, &message, &false, &false, &None, &None);

    let token_client = token::Client::new(&env, &sac);
    let creator_before_pause = client.get_profile(&creator).profile.balance;
    let collector_before_pause = token_client.balance(&client.get_config().fee_collector);
    let contract_before_pause = token_client.balance(&contract_id);
    assert_eq!(creator_before_pause, amount);

    client.pause(&admin, &PAUSE_WITHDRAWALS);
    let res = client.try_withdraw_tips(&creator, &amount);
    assert_eq!(res, Err(Ok(ContractError::ContractPaused)));

    assert_eq!(client.get_profile(&creator).profile.balance, creator_before_pause);
    assert_eq!(token_client.balance(&client.get_config().fee_collector), collector_before_pause);
    assert_eq!(token_client.balance(&contract_id), contract_before_pause);

    client.unpause(&admin, &PAUSE_WITHDRAWALS);
    client.withdraw_tips(&creator, &amount);

    let (fee, net) = crate::fees::calculate_fee(amount, 200).unwrap();
    assert_eq!(client.get_profile(&creator).profile.balance, 0);
    assert_eq!(token_client.balance(&creator), net);
    assert_eq!(token_client.balance(&client.get_config().fee_collector), collector_before_pause + fee);
    assert_eq!(token_client.balance(&contract_id), contract_before_pause - amount);
}
