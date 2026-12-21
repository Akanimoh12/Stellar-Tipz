import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import type { RawSorobanEvent } from '../sorobanClient.js';

/**
 * Deterministic, valid Stellar StrKey addresses derived from fixed seeds so
 * `Address.fromString()` and XDR `ScVal` round-tripping behave identically to
 * real Soroban RPC payloads.
 */
export const TIPPER_ADDRESS = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).publicKey();
export const CREATOR_ADDRESS = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2)).publicKey();
export const TOKEN_ADDRESS = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3)).publicKey();

function sym(name: string): xdr.ScVal {
  return xdr.ScVal.scvSymbol(name);
}

function addr(address: string): xdr.ScVal {
  return nativeToScVal(Address.fromString(address), { type: 'address' });
}

function u32(val: number): xdr.ScVal {
  return nativeToScVal(val, { type: 'u32' });
}

function u64(val: bigint): xdr.ScVal {
  return nativeToScVal(val, { type: 'u64' });
}

function i128(val: bigint): xdr.ScVal {
  return nativeToScVal(val, { type: 'i128' });
}

function str(val: string): xdr.ScVal {
  return nativeToScVal(val, { type: 'string' });
}

function bool(val: boolean): xdr.ScVal {
  return nativeToScVal(val, { type: 'bool' });
}

function vec(items: xdr.ScVal[]): xdr.ScVal {
  return xdr.ScVal.scvVec(items);
}

/**
 * Round-trip an `xdr.ScVal` through base64 XDR serialization just like a
 * Soroban RPC JSON response payload.
 */
export function roundTripScVal(scVal: xdr.ScVal): xdr.ScVal {
  return xdr.ScVal.fromXDR(scVal.toXDR('base64'), 'base64');
}

function makeRawEvent(
  ledger: number,
  txHash: string,
  topics: string[],
  value: xdr.ScVal,
): RawSorobanEvent {
  return {
    ledger,
    txHash,
    pagingToken: `${ledger}-0`,
    topic: topics.map((t) => roundTripScVal(sym(t))),
    value: roundTripScVal(value),
  };
}

/**
 * Real Soroban XDR contract event fixtures mirroring the exact `env.events().publish(...)`
 * schemas in `contracts/tipz/src/events_parts/`.
 */
export const CONTRACT_EVENT_FIXTURES = {
  /**
   * `contracts/tipz/src/events_parts/profile.rs::emit_tip_sent`
   * Topics: `("tip", "sent")`
   * Data: `(1u32, tip_id: u32, tipper: Address, creator: Address, amount: i128, message: String, timestamp: u64, is_anonymous: bool, is_encrypted: bool)`
   */
  tipSent: makeRawEvent(
    500_001,
    'tx-contract-tip-sent-001',
    ['tip', 'sent'],
    vec([
      u32(1),
      u32(42),
      addr(TIPPER_ADDRESS),
      addr(CREATOR_ADDRESS),
      i128(25_000_000n),
      str('Great stream!'),
      u64(1_735_000_000n),
      bool(false),
      bool(false),
    ]),
  ),

  /**
   * `contracts/tipz/src/events_parts/profile.rs::emit_tips_withdrawn`
   * Topics: `("tip", "withdrawn")`
   * Data: `(1u32, creator: Address, amount: i128, fee: i128)`
   */
  tipWithdrawn: makeRawEvent(
    500_002,
    'tx-contract-tip-withdrawn-001',
    ['tip', 'withdrawn'],
    vec([u32(1), addr(CREATOR_ADDRESS), i128(50_000_000n), i128(1_000_000n)]),
  ),

  /**
   * `contracts/tipz/src/events_parts/token.rs::emit_tip_sent_token`
   * Topics: `("tip", "token")`
   * Data: `(1u32, tip_id: u32, tipper: Address, creator: Address, amount: i128, token: Address, message: String, timestamp: u64)`
   */
  tipSentToken: makeRawEvent(
    500_003,
    'tx-contract-tip-token-001',
    ['tip', 'token'],
    vec([
      u32(1),
      u32(43),
      addr(TIPPER_ADDRESS),
      addr(CREATOR_ADDRESS),
      i128(10_000_000n),
      addr(TOKEN_ADDRESS),
      str('USDC tip'),
      u64(1_735_000_100n),
    ]),
  ),

  /**
   * `contracts/tipz/src/events_parts/profile.rs::emit_profile_registered`
   * Topics: `("profile", "register")`
   * Data: `(1u32, owner: Address, username: String)`
   */
  profileRegistered: makeRawEvent(
    500_004,
    'tx-contract-profile-register-001',
    ['profile', 'register'],
    vec([u32(1), addr(CREATOR_ADDRESS), str('alice')]),
  ),

  /**
   * `contracts/tipz/src/events_parts/profile.rs::emit_profile_updated`
   * Topics: `("profile", "updated")`
   * Data: `(1u32, owner: Address)`
   */
  profileUpdated: makeRawEvent(
    500_005,
    'tx-contract-profile-updated-001',
    ['profile', 'updated'],
    vec([u32(1), addr(CREATOR_ADDRESS)]),
  ),

  /**
   * `contracts/tipz/src/events_parts/profile.rs::emit_profile_deregistered`
   * Topics: `("profile", "deregist")`
   * Data: `(owner: Address, username: String)`
   */
  profileDeregistered: makeRawEvent(
    500_006,
    'tx-contract-profile-deregist-001',
    ['profile', 'deregist'],
    vec([addr(CREATOR_ADDRESS), str('alice')]),
  ),

  /**
   * Goal set event: `("goal", "set")`
   * Data: `(creator: Address, target: i128, description: String, deadline: u64)`
   */
  goalSet: makeRawEvent(
    500_007,
    'tx-contract-goal-set-001',
    ['goal', 'set'],
    vec([addr(CREATOR_ADDRESS), i128(100_000_000n), str('New microphone'), u64(1_760_000_000n)]),
  ),

  /**
   * Goal reached event: `("goal", "reached")`
   * Data: `(creator: Address, target: i128, raised: i128)`
   */
  goalReached: makeRawEvent(
    500_008,
    'tx-contract-goal-reached-001',
    ['goal', 'reached'],
    vec([addr(CREATOR_ADDRESS), i128(100_000_000n), i128(105_000_000n)]),
  ),

  /**
   * Goal completed event: `("goal", "completed")`
   * Data: `(creator: Address, goal_id: u64, target: i128, final_amount: i128, ledger: u32)`
   */
  goalCompleted: makeRawEvent(
    500_009,
    'tx-contract-goal-completed-001',
    ['goal', 'completed'],
    vec([addr(CREATOR_ADDRESS), u64(1n), i128(100_000_000n), i128(105_000_000n), u32(500_009)]),
  ),

  /**
   * Goal cancel event: `("goal", "cancel")`
   * Data: `creator: Address`
   */
  goalCancelled: makeRawEvent(
    500_010,
    'tx-contract-goal-cancel-001',
    ['goal', 'cancel'],
    addr(CREATOR_ADDRESS),
  ),

  /**
   * Subscription created: `("sub", "created")`
   * Data: `(1u32, subscriber: Address, creator: Address, amount: i128, interval_days: u32)`
   */
  subCreated: makeRawEvent(
    500_011,
    'tx-contract-sub-created-001',
    ['sub', 'created'],
    vec([u32(1), addr(TIPPER_ADDRESS), addr(CREATOR_ADDRESS), i128(5_000_000n), u32(30)]),
  ),

  /**
   * `contracts/tipz/src/events_parts/subscription.rs::emit_subscription_change`
   * Topics: `("sub", "change")`
   * Data: `(1u32, subscriber: Address, creator: Address, amount: i128, interval_days: u32, effective_at: u64)`
   */
  subChange: makeRawEvent(
    500_012,
    'tx-contract-sub-change-001',
    ['sub', 'change'],
    vec([
      u32(1),
      addr(TIPPER_ADDRESS),
      addr(CREATOR_ADDRESS),
      i128(10_000_000n),
      u32(7),
      u64(1_736_000_000n),
    ]),
  ),

  /**
   * Subscription executed: `("sub", "exec")`
   * Data: `(1u32, subscriber: Address, creator: Address, amount: i128)`
   */
  subExec: makeRawEvent(
    500_013,
    'tx-contract-sub-exec-001',
    ['sub', 'exec'],
    vec([u32(1), addr(TIPPER_ADDRESS), addr(CREATOR_ADDRESS), i128(5_000_000n)]),
  ),

  /**
   * Subscription cancelled: `("sub", "cancel")`
   * Data: `(1u32, subscriber: Address, creator: Address)`
   */
  subCancel: makeRawEvent(
    500_014,
    'tx-contract-sub-cancel-001',
    ['sub', 'cancel'],
    vec([u32(1), addr(TIPPER_ADDRESS), addr(CREATOR_ADDRESS)]),
  ),

  /**
   * `contracts/tipz/src/events_parts/credit.rs::emit_credit_score_updated`
   * Topics: `("credit", "updated")`
   * Data: `(1u32, creator: Address, old_score: u32, new_score: u32)`
   */
  creditUpdated: makeRawEvent(
    500_015,
    'tx-contract-credit-updated-001',
    ['credit', 'updated'],
    vec([u32(1), addr(CREATOR_ADDRESS), u32(45), u32(72)]),
  ),

  /**
   * `contracts/tipz/src/events_parts/token.rs::emit_refund_requested`
   * Topics: `("refund", "request")`
   * Data: `(1u32, tip_id: u32, tipper: Address, creator: Address, amount: i128, refund_amount: i128, non_refundable_fee: i128)`
   */
  refundRequested: makeRawEvent(
    500_016,
    'tx-contract-refund-request-001',
    ['refund', 'request'],
    vec([
      u32(1),
      u32(42),
      addr(TIPPER_ADDRESS),
      addr(CREATOR_ADDRESS),
      i128(25_000_000n),
      i128(24_500_000n),
      i128(500_000n),
    ]),
  ),

  /**
   * `contracts/tipz/src/events_parts/token.rs::emit_refund_approved`
   * Topics: `("refund", "approved")`
   * Data: `(1u32, tip_id: u32, creator: Address, tipper: Address, refund_amount: i128)`
   */
  refundApproved: makeRawEvent(
    500_017,
    'tx-contract-refund-approved-001',
    ['refund', 'approved'],
    vec([u32(1), u32(42), addr(CREATOR_ADDRESS), addr(TIPPER_ADDRESS), i128(24_500_000n)]),
  ),

  /**
   * `contracts/tipz/src/events_parts/finance.rs::emit_fee_collected`
   * Topics: `("fee", "collected")`
   * Data: `(operation: String, payer: Address, gross: i128, fee: i128, net: i128, fee_bps: u32)`
   */
  feeCollected: makeRawEvent(
    500_018,
    'tx-contract-fee-collected-001',
    ['fee', 'collected'],
    vec([
      str('withdraw'),
      addr(CREATOR_ADDRESS),
      i128(50_000_000n),
      i128(1_000_000n),
      i128(49_000_000n),
      u32(200),
    ]),
  ),

  /**
   * `contracts/tipz/src/events_parts/finance.rs::emit_circuit_breaker_tripped`
   * Topics: `("breaker", "tripped")`
   * Data: `(attempted_amount: i128, rolling_total: i128, threshold: i128)`
   */
  circuitBreakerTripped: makeRawEvent(
    500_019,
    'tx-contract-breaker-tripped-001',
    ['breaker', 'tripped'],
    vec([i128(500_000_000_000n), i128(1_200_000_000_000n), i128(1_000_000_000_000n)]),
  ),

  /**
   * Legacy map-shaped tip event (`{ from, to, amount, message }`) supported by `parseTip`.
   */
  tipSentMap: makeRawEvent(
    500_020,
    'tx-contract-tip-map-001',
    ['tip', 'sent'],
    nativeToScVal(
      {
        from: Address.fromString(TIPPER_ADDRESS),
        to: Address.fromString(CREATOR_ADDRESS),
        amount: 15_000_000n,
        message: 'Map payload tip',
      },
      {
        type: {
          from: ['symbol', 'address'],
          to: ['symbol', 'address'],
          amount: ['symbol', 'i128'],
          message: ['symbol', 'string'],
        },
      },
    ),
  ),

  /**
   * Compact tuple-shaped tip event (`(1u32, from, to, amount, message)`) accepted by `parseTip`.
   */
  tipSentCompactTuple: makeRawEvent(
    500_021,
    'tx-contract-tip-compact-001',
    ['tip', 'sent'],
    vec([u32(1), addr(TIPPER_ADDRESS), addr(CREATOR_ADDRESS), i128(7_500_000n), str('Compact tip')]),
  ),

  /**
   * Refund projection tuple (`(tipTxHash, amount, reason)`) accepted by `parseRefund`.
   */
  tipRefundTuple: makeRawEvent(
    500_022,
    'tx-contract-tip-refund-001',
    ['tip', 'refund'],
    vec([str('tx-contract-tip-compact-001'), i128(7_500_000n), str('Duplicate tip')]),
  ),
};
