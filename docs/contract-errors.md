# Contract error codes

This page lists every `ContractError` variant in `contracts/tipz/src/errors.rs`, with its on-chain code, the cause, and the remedy shown to users.

The numeric code is the on-chain value (`Error(Contract, #n)`). Codes are never reused or renumbered. The user-facing messages are the `CONTRACT_ERROR_CODES` table in `frontend-scaffold/src/helpers/error.ts`. That table was cross-checked against `errors.rs` by reading: all 64 codes are present, and each frontend name matches the Rust variant with the same code.

| Code | Variant | Cause | Remedy for the user |
|------|---------|-------|---------------------|
| 1 | `NotInitialized` | The contract has not been set up yet. | Contact support. |
| 2 | `AlreadyInitialized` | Initialisation ran a second time. | No action needed. |
| 3 | `NotAuthorized` | The caller lacks the role for this action. | Check the permissions for the account in use. |
| 4 | `AdminChangePending` | An admin change is already in progress. | Wait for the current admin change to finish. |
| 5 | `AdminTimelockNotMet` | The admin change timelock has not elapsed. | Wait for the required period and retry. |
| 6 | `NoPendingAdmin` | No admin change is waiting to be completed. | Start an admin change first. |
| 7 | `ContractPaused` | The contract is paused. | Try again later. |
| 8 | `NotRegistered` | The account has no profile. | Register a profile first. |
| 9 | `AlreadyRegistered` | The account already has a profile. | No action needed. |
| 10 | `UsernameTaken` | Another profile uses the username. | Choose a different username. |
| 11 | `InvalidUsername` | The username format is not accepted. | Use a valid username format. |
| 12 | `InvalidDisplayName` | The display name format is not accepted. | Use a valid display name. |
| 13 | `InvalidAmount` | The amount is zero, negative or otherwise invalid. | Check the amount and retry. |
| 14 | `InsufficientBalance` | The wallet does not hold enough funds. | Add funds to the wallet and retry. |
| 15 | `BalanceNotZero` | The action needs a zero balance and the balance is not zero. | Withdraw the remaining balance first. |
| 16 | `OverflowError` | An arithmetic result exceeded the supported range. | Use a smaller amount. |
| 17 | `NotFound` | The requested record does not exist. | Check the input and retry. |
| 18 | `ProfileDeactivated` | The profile is deactivated. | Reactivate the profile first. |
| 19 | `ProfileNotDeactivated` | The profile is already active. | No action needed. |
| 20 | `MessageTooLong` | The message exceeds the length limit. | Shorten the message. |
| 21 | `InvalidImageUrl` | The image URL is not accepted. | Use a valid image URL. |
| 22 | `BatchTooLarge` | The batch has too many items. | Send fewer items per request. |
| 23 | `InvalidFee` | The fee value is out of the allowed range. | Check the fee and retry. |
| 24 | `CannotTipSelf` | The tipper and the creator are the same account. | Tip a different creator. |
| 25 | `NotVerified` | The profile has not been verified. | Complete verification first. |
| 26 | `AlreadyVerified` | The profile is already verified. | No action needed. |
| 27 | `RateLimitExceeded` | Too many calls in a short period. | Wait a moment and retry. |
| 28 | `TipBelowMinimum` | The tip is below the platform minimum. | Increase the amount. |
| 29 | `BelowCreatorMinimum` | The tip is below the creator's own minimum. | Increase the amount. |
| 30 | `InvalidDomain` | The domain format is not accepted. | Provide a valid domain. |
| 31 | `InvalidInput` | A generic input check failed. | Check the input and retry. |
| 32 | `TokenNotAccepted` | The token is not on the accepted list. | Use an accepted token. |
| 33 | `MaxProfilesReached` | The registration cap has been reached. | Try again later. |
| 34 | `RefundWindowExpired` | The refund window for the tip has closed. | No refund is possible for this tip. |
| 35 | `RefundAlreadyRequested` | A refund request already exists for the tip. | Wait for it to be processed. |
| 36 | `RefundAlreadyProcessed` | The refund for the tip was already processed. | Check the transaction history. |
| 37 | `NotTipper` | The caller is not the account that sent the tip. | Connect the wallet that sent the tip. |
| 38 | `NotCreator` | The caller is not the creator of the tip. | Connect the creator wallet. |
| 39 | `TipperBlocked` | The creator has blocked this tipper. | Tips to this creator are not possible. |
| 40 | `BlocklistLimitReached` | The creator's blocklist is full. | Try again later. |
| 41 | `ContractNotPaused` | The contract is not paused, so unpausing is not needed. | No action needed. |
| 42 | `EmergencyNotAllowed` | Emergency action is not permitted now. | Contact support if urgent. |
| 43 | `ProposalExpired` | The proposal passed its expiry time. | Start a new proposal. |
| 44 | `MigrationCompleted` | The migration has already run. | No action needed. |
| 45 | `MigrationDowngradeRejected` | A downgrade to an older version was attempted. | Contact support. |
| 46 | `InvalidMigrationVersion` | The migration version does not match the one in progress. | Contact support. |
| 47 | `NoRefundRequest` | No refund request exists for the tip. | Check the tip and retry. |
| 48 | `InvalidMessage` | The tip message contains control characters. | Remove special characters. |
| 49 | `SubscriptionLimitReached` | The account has reached its subscription limit. | Cancel an existing subscription first. |
| 50 | `RefundRequestExpired` | The window to pursue a pending refund has closed. | No refund is possible. |
| 51 | `ProfileInactive` | The profile has been inactive beyond the cleanup threshold. | Reactivate the profile. |
| 52 | `AdminProposalExpired` | The admin change proposal expired before confirmation. | Start a new admin change. |
| 53 | `EmergencyWithdrawalNotAllowed` | An emergency withdrawal is not allowed in the current state. | Contact support. |
| 54 | `Unauthorized` | The caller is not authorised for this admin-only operation. | Check the permissions for the account in use. |
| 55 | `WdrBelowMin` | The withdrawal amount is below the minimum. | Increase the amount. |
| 56 | `MultisigRequired` | The action must go through the multisig flow. | Submit it as a multisig proposal. |
| 57 | `ConfigMismatch` | Configuration values conflict with each other. | Contact support. |
| 58 | `ProposalEpochMismatch` | The proposal was created under a different configuration epoch. | Create a new proposal. |
| 59 | `StorageLimitExceeded` | A variable-size storage entry is over its limit. | Try again later or contact support. |
| 60 | `NonStandardToken` | The token does not transfer the exact amount (fee-on-transfer or rebasing). | Use a standard token. |
| 61 | `ReservedUsername` | The username is reserved. | Choose a different username. |
| 62 | `StalePrice` | The oracle price is older than the allowed maximum age. | Try again once a fresh price is available. |
| 63 | `GoalLimitReached` | Creator has reached the maximum number of active goals allowed. | Complete or cancel an active goal. |
| 64 | `DuplicateRecipient` | A batch tip contains the same creator more than once. | Include each recipient only once. |

## Alias constants

`errors.rs` also defines associated constants that alias existing codes. An alias is not a separate on-chain code. The code returned on-chain is the discriminant of the variant it points to.

| Alias | Points to | Code |
|-------|-----------|------|
| `AdminChangeAlreadyPending` | `AdminChangePending` | 4 |
| `AdminChangeTimelockNotMet` | `AdminTimelockNotMet` | 5 |
| `EmergencyWithdrawalNotAllowed` | `EmergencyNotAllowed` | 42 |
| `AdminProposalExpired` | `ProposalExpired` | 43 |
| `MigrationAlreadyCompleted` | `MigrationCompleted` | 44 |
| `Unauthorized` | `NotAuthorized` | 3 |
| `MultisigRequired` | `InvalidInput` | 31 |
| `WdrBelowMin` | `ProposalExpired` (also a variant name, see note) | 43 or 55 |
| `WithdrawalBelowMinimum` | `WdrBelowMin` (see note) | 43 or 55 |

Several alias names are also enum variant names (`EmergencyWithdrawalNotAllowed`, `AdminProposalExpired`, `Unauthorized`, `MultisigRequired`, `WdrBelowMin`). Those names are listed in the table above under their variant codes (53, 52, 54, 56, 55). Their alias targets differ. Treat the variant code as the on-chain value and check the alias target before reusing the name.
