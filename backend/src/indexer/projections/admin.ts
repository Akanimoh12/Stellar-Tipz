import { logger } from '../../common/utils/logger.js';
import { invalidateContractConfigCache } from '../../modules/admin/configCache.js';
import type { DecodedEvent } from '../sorobanClient.js';

/**
 * Admin events that change contract config read by the backend (issue #1920).
 * Topics are the `_`-joined symbols emitted in `contracts/tipz/src/events_parts/`.
 */
export const CONFIG_EVENT_TOPICS: ReadonlySet<string> = new Set([
  'fee_updated',
  'fee_propose',
  'fee_apply',
  'fee_cancel',
  'fee_split',
  'fee_collector',
  'tip_min',
  'withdraw_min',
  'contract_paused',
  'contract_unpaused',
]);

/**
 * Admin-events projection: drops the cached contract config so the next read
 * goes to the RPC and sees the change. Runs on replays too: invalidation is
 * idempotent and cheap, and a replay may follow a lost invalidation.
 */
export async function projectAdminConfigEvent(event: DecodedEvent): Promise<void> {
  await invalidateContractConfigCache();
  logger.info(
    { topic: event.topic, ledger: event.ledger, txHash: event.txHash },
    'Contract config changed on-chain; config cache invalidated',
  );
}
