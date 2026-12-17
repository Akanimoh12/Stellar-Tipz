//! Solvency invariant (#1872): across random sequences of tips and withdrawals,
//! the sum of creator balances always equals the contract's token balance.

#![cfg(test)]

use proptest::prelude::*;
use std::{format, vec::Vec};
use soroban_sdk::{testutils::Address as _, token, Address, Env, String};

use crate::{TipzContract, TipzContractClient};

const CREATORS: usize = 3;
const MAX_STEP: i128 = 50_000_000;

#[derive(Clone, Debug)]
enum Action {
    Tip { creator: usize, amount: i128 },
    Withdraw { creator: usize, amount: i128 },
}

fn action_strategy() -> impl Strategy<Value = Action> {
    prop_oneof![
        (0..CREATORS, 1..=MAX_STEP)
            .prop_map(|(creator, amount)| Action::Tip { creator, amount }),
        (0..CREATORS, 1..=MAX_STEP)
            .prop_map(|(creator, amount)| Action::Withdraw { creator, amount }),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(16))]

    /// Rejected actions are ignored with `try_`, so only accepted ones move funds.
    #[test]
    fn fuzz_solvency_creator_balances_equal_contract_token_balance(
        actions in prop::collection::vec(action_strategy(), 1..=24),
    ) {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register_contract(None, TipzContract);
        let client = TipzContractClient::new(&env, &contract_id);

        let token_admin = Address::generate(&env);
        let token_address = env.register_stellar_asset_contract_v2(token_admin).address();
        let token_admin_client = token::StellarAssetClient::new(&env, &token_address);
        let token_client = token::TokenClient::new(&env, &token_address);

        let admin = Address::generate(&env);
        let fee_collector = Address::generate(&env);
        client.initialize(&admin, &fee_collector, &250_u32, &token_address);

        let mut creators: Vec<Address> = Vec::new();
        for i in 0..CREATORS {
            let creator = Address::generate(&env);
            let username = String::from_str(&env, &format!("creator{i}"));
            client.register_profile(
                &creator,
                &username,
                &String::from_str(&env, "Creator"),
                &String::from_str(&env, "Bio"),
                &String::from_str(&env, ""),
                &String::from_str(&env, "x_handle"),
            );
            creators.push(creator);
        }

        let tipper = Address::generate(&env);
        token_admin_client.mint(&tipper, &(MAX_STEP * 48));
        let message = String::from_str(&env, "tip");

        for action in actions {
            match action {
                Action::Tip { creator, amount } => {
                    let _ = client.try_send_tip(
                        &tipper,
                        &creators[creator],
                        &amount,
                        &message,
                        &false,
                        &false,
                        &None,
                        &None,
                    );
                }
                Action::Withdraw { creator, amount } => {
                    let _ = client.try_withdraw_tips(&creators[creator], &amount);
                }
            }

            let owed: i128 = creators
                .iter()
                .map(|c| client.get_profile(c).profile.balance)
                .sum();
            prop_assert_eq!(owed, token_client.balance(&contract_id));
        }
    }
}
