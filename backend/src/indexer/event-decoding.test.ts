import { describe, expect, it } from 'vitest';
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  decodeRawEvent,
  decodeTopic,
  decodeValue,
  toJsonSafe,
  type RawSorobanEvent,
} from './sorobanClient.js';
import { parseEventTopic } from './indexer.types.js';
import { parseTip } from './projections/tip.js';
import { parseRefund } from './projections/refund.js';
import { addressArg, subscriptionArgs, tupleArgs } from './projections/helpers.js';
import {
  CONTRACT_EVENT_FIXTURES,
  CREATOR_ADDRESS,
  TIPPER_ADDRESS,
  TOKEN_ADDRESS,
} from './fixtures/contractEvents.js';

describe('Contract event decoding (Soroban XDR fixtures)', () => {
  describe('decodeTopic', () => {
    it('joins two-symbol contract topic tuples with an underscore', () => {
      const topic = [xdr.ScVal.scvSymbol('tip'), xdr.ScVal.scvSymbol('sent')];
      expect(decodeTopic(topic)).toBe('tip_sent');
    });

    it('decodes single-symbol topics without trailing separator', () => {
      expect(decodeTopic([xdr.ScVal.scvSymbol('refund')])).toBe('refund');
    });

    it('returns "unknown" for an empty topic array', () => {
      expect(decodeTopic([])).toBe('unknown');
    });

    it('returns "unknown" when a topic entry fails XDR decoding', () => {
      const malformed = { switch: () => { throw new Error('corrupt xdr'); } } as unknown as xdr.ScVal;
      expect(decodeTopic([malformed])).toBe('unknown');
    });
  });

  describe('parseEventTopic (indexer.types)', () => {
    it('extracts sym property from topic object', () => {
      expect(parseEventTopic({ topic: [{ sym: 'tip_sent' }] })).toBe('tip_sent');
    });

    it('returns "unknown" for empty topics', () => {
      expect(parseEventTopic({ topic: [] })).toBe('unknown');
    });

    it('coerces raw string or primitive topic entries safely', () => {
      expect(parseEventTopic({ topic: ['profile_register'] })).toBe('profile_register');
      expect(parseEventTopic({ topic: [null] })).toBe('unknown');
    });
  });

  describe('toJsonSafe & decodeValue', () => {
    it('converts nested BigInt values into JSON-safe decimal strings', () => {
      const input = {
        amount: 123_456_789_012_345_678_901n,
        nested: [1n, { fee: 500_000n, ok: true }],
      };
      const safe = toJsonSafe(input);
      expect(safe).toEqual({
        amount: '123456789012345678901',
        nested: ['1', { fee: '500000', ok: true }],
      });
      expect(() => JSON.stringify(safe)).not.toThrow();
    });

    it('returns null instead of throwing when given a malformed ScVal', () => {
      const malformed = { switch: () => { throw new Error('bad scval'); } } as unknown as xdr.ScVal;
      expect(decodeValue(malformed)).toBeNull();
    });
  });

  describe('Real contract event fixtures', () => {
    it('decodes tip_sent contract event with all 9 fields in exact order', () => {
      const decoded = decodeRawEvent(CONTRACT_EVENT_FIXTURES.tipSent);
      expect(decoded.topic).toBe('tip_sent');
      expect(decoded.ledger).toBe(500_001);
      expect(decoded.value).toEqual([
        1,
        42,
        TIPPER_ADDRESS,
        CREATOR_ADDRESS,
        '25000000',
        'Great stream!',
        '1735000000',
        false,
        false,
      ]);
      expect(() => JSON.stringify(decoded)).not.toThrow();
    });

    it('decodes tip_withdrawn contract event', () => {
      const decoded = decodeRawEvent(CONTRACT_EVENT_FIXTURES.tipWithdrawn);
      expect(decoded.topic).toBe('tip_withdrawn');
      expect(decoded.value).toEqual([1, CREATOR_ADDRESS, '50000000', '1000000']);
    });

    it('decodes multi-token tip_token contract event', () => {
      const decoded = decodeRawEvent(CONTRACT_EVENT_FIXTURES.tipSentToken);
      expect(decoded.topic).toBe('tip_token');
      expect(decoded.value).toEqual([
        1,
        43,
        TIPPER_ADDRESS,
        CREATOR_ADDRESS,
        '10000000',
        TOKEN_ADDRESS,
        'USDC tip',
        '1735000100',
      ]);
    });

    it('decodes profile lifecycle events (register, updated, deregist)', () => {
      const reg = decodeRawEvent(CONTRACT_EVENT_FIXTURES.profileRegistered);
      expect(reg.topic).toBe('profile_register');
      expect(reg.value).toEqual([1, CREATOR_ADDRESS, 'alice']);

      const upd = decodeRawEvent(CONTRACT_EVENT_FIXTURES.profileUpdated);
      expect(upd.topic).toBe('profile_updated');
      expect(upd.value).toEqual([1, CREATOR_ADDRESS]);

      const dereg = decodeRawEvent(CONTRACT_EVENT_FIXTURES.profileDeregistered);
      expect(dereg.topic).toBe('profile_deregist');
      expect(dereg.value).toEqual([CREATOR_ADDRESS, 'alice']);
    });

    it('decodes goal lifecycle events (set, reached, completed, cancel)', () => {
      const set = decodeRawEvent(CONTRACT_EVENT_FIXTURES.goalSet);
      expect(set.topic).toBe('goal_set');
      expect(set.value).toEqual([CREATOR_ADDRESS, '100000000', 'New microphone', '1760000000']);

      const reached = decodeRawEvent(CONTRACT_EVENT_FIXTURES.goalReached);
      expect(reached.topic).toBe('goal_reached');
      expect(reached.value).toEqual([CREATOR_ADDRESS, '100000000', '105000000']);

      const completed = decodeRawEvent(CONTRACT_EVENT_FIXTURES.goalCompleted);
      expect(completed.topic).toBe('goal_completed');
      expect(completed.value).toEqual([CREATOR_ADDRESS, '1', '100000000', '105000000', 500_009]);

      const cancelled = decodeRawEvent(CONTRACT_EVENT_FIXTURES.goalCancelled);
      expect(cancelled.topic).toBe('goal_cancel');
      expect(cancelled.value).toBe(CREATOR_ADDRESS);
      expect(addressArg(cancelled.value)).toBe(CREATOR_ADDRESS);
    });

    it('decodes subscription lifecycle events (created, change, exec, cancel)', () => {
      const created = decodeRawEvent(CONTRACT_EVENT_FIXTURES.subCreated);
      expect(created.topic).toBe('sub_created');
      expect(created.value).toEqual([1, TIPPER_ADDRESS, CREATOR_ADDRESS, '5000000', 30]);
      expect(subscriptionArgs(created.value)).toEqual([
        TIPPER_ADDRESS,
        CREATOR_ADDRESS,
        '5000000',
        30,
      ]);

      const change = decodeRawEvent(CONTRACT_EVENT_FIXTURES.subChange);
      expect(change.topic).toBe('sub_change');
      expect(subscriptionArgs(change.value)).toEqual([
        TIPPER_ADDRESS,
        CREATOR_ADDRESS,
        '10000000',
        7,
        '1736000000',
      ]);

      const exec = decodeRawEvent(CONTRACT_EVENT_FIXTURES.subExec);
      expect(exec.topic).toBe('sub_exec');
      expect(subscriptionArgs(exec.value)).toEqual([TIPPER_ADDRESS, CREATOR_ADDRESS, '5000000']);

      const cancel = decodeRawEvent(CONTRACT_EVENT_FIXTURES.subCancel);
      expect(cancel.topic).toBe('sub_cancel');
      expect(subscriptionArgs(cancel.value)).toEqual([TIPPER_ADDRESS, CREATOR_ADDRESS]);
    });

    it('decodes credit_updated, refund, fee_collected, and circuit breaker events', () => {
      const credit = decodeRawEvent(CONTRACT_EVENT_FIXTURES.creditUpdated);
      expect(credit.topic).toBe('credit_updated');
      expect(credit.value).toEqual([1, CREATOR_ADDRESS, 45, 72]);

      const refundReq = decodeRawEvent(CONTRACT_EVENT_FIXTURES.refundRequested);
      expect(refundReq.topic).toBe('refund_request');
      expect(refundReq.value).toEqual([
        1,
        42,
        TIPPER_ADDRESS,
        CREATOR_ADDRESS,
        '25000000',
        '24500000',
        '500000',
      ]);

      const refundApp = decodeRawEvent(CONTRACT_EVENT_FIXTURES.refundApproved);
      expect(refundApp.topic).toBe('refund_approved');
      expect(refundApp.value).toEqual([1, 42, CREATOR_ADDRESS, TIPPER_ADDRESS, '24500000']);

      const fee = decodeRawEvent(CONTRACT_EVENT_FIXTURES.feeCollected);
      expect(fee.topic).toBe('fee_collected');
      expect(fee.value).toEqual([
        'withdraw',
        CREATOR_ADDRESS,
        '50000000',
        '1000000',
        '49000000',
        200,
      ]);

      const breaker = decodeRawEvent(CONTRACT_EVENT_FIXTURES.circuitBreakerTripped);
      expect(breaker.topic).toBe('breaker_tripped');
      expect(breaker.value).toEqual(['500000000000', '1200000000000', '1000000000000']);
    });

    it('produces JSON-serializable output for every fixture event', () => {
      for (const fixture of Object.values(CONTRACT_EVENT_FIXTURES)) {
        const decoded = decodeRawEvent(fixture);
        const serialized = JSON.stringify(decoded);
        expect(typeof serialized).toBe('string');
        expect(JSON.parse(serialized)).toEqual(decoded);
      }
    });
  });

  describe('Projection parser compatibility & schema-drift detection', () => {
    it('parses map-shaped and compact versioned tuple tip events via parseTip', () => {
      const decodedMap = decodeRawEvent(CONTRACT_EVENT_FIXTURES.tipSentMap);
      expect(parseTip(decodedMap.value)).toEqual({
        from: TIPPER_ADDRESS,
        to: CREATOR_ADDRESS,
        amount: 15_000_000n,
        message: 'Map payload tip',
      });

      const decodedCompact = decodeRawEvent(CONTRACT_EVENT_FIXTURES.tipSentCompactTuple);
      expect(parseTip(decodedCompact.value)).toEqual({
        from: TIPPER_ADDRESS,
        to: CREATOR_ADDRESS,
        amount: 7_500_000n,
        message: 'Compact tip',
      });
    });

    it('parses decoded tip_refund tuple via parseRefund', () => {
      const decoded = decodeRawEvent(CONTRACT_EVENT_FIXTURES.tipRefundTuple);
      expect(decoded.topic).toBe('tip_refund');
      expect(parseRefund(decoded.value)).toEqual({
        tipTxHash: 'tx-contract-tip-compact-001',
        amount: 7_500_000n,
        reason: 'Duplicate tip',
      });
    });

    it('rejects malformed or schema-drifted payloads safely without throwing', () => {
      // Missing amount / wrong types
      expect(parseTip([TIPPER_ADDRESS, CREATOR_ADDRESS, 'not-a-number'])).toBeNull();
      expect(parseTip([TIPPER_ADDRESS, 12345, '1000000'])).toBeNull();
      expect(parseTip({ from: TIPPER_ADDRESS, amount: '1000000' })).toBeNull();
      expect(parseTip(null)).toBeNull();
      expect(parseTip('unexpected-string')).toBeNull();

      // Malformed refund payloads
      expect(parseRefund(['tx-1', '-500'])).toBeNull();
      expect(parseRefund([123, '500'])).toBeNull();
      expect(parseRefund(undefined)).toBeNull();

      // Helper guards on unexpected shapes
      expect(tupleArgs({ not: 'an-array' })).toEqual([]);
      expect(addressArg(42)).toBeNull();
      expect(addressArg([])).toBeNull();
    });

    it('decodes unknown future event topics cleanly so EventLog can retain them', () => {
      const futureEvent: RawSorobanEvent = {
        ledger: 600_000,
        txHash: 'tx-future-v2-event',
        pagingToken: '600000-0',
        topic: [xdr.ScVal.scvSymbol('tip'), xdr.ScVal.scvSymbol('v2')],
        value: xdr.ScVal.scvVec([
          nativeToScVal(2, { type: 'u32' }),
          nativeToScVal('future-payload', { type: 'string' }),
        ]),
      };

      const decoded = decodeRawEvent(futureEvent);
      expect(decoded.topic).toBe('tip_v2');
      expect(decoded.value).toEqual([2, 'future-payload']);
    });
  });
});
