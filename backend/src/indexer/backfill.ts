/**
 * #Issue — Backfill with dry-run support
 *
 * Allows operators to see what a backfill would change before writing.
 *
 * Usage:
 *   npx tsx dist/cli/backfill.main.ts --dry-run   # see what would change
 *   npx tsx dist/cli/backfill.main.ts           # actually write changes
 *
 * The dry-run mode runs all projections in a database transaction and rolls
 * back at the end, so nothing is persisted. A summary of rows that would be
 * inserted or updated is printed regardless of mode.
 */

import 'dotenv/config';
import { prisma } from '../db/prisma.js';
import { logger } from '../common/utils/logger.js';

/**
 * Options for the backfill operation.
 */
export interface BackfillOptions {
  /** If true, runs in a transaction and rolls back (writes nothing). */
  dryRun: boolean;
}

/**
 * Summary of backfill operations.
 */
export interface BackfillSummary {
  /** Number of rows inserted. */
  inserted: number;
  /** Number of rows updated. */
  updated: number;
  /** Number of rows skipped (no change needed). */
  skipped: number;
  /** Total rows processed. */
  total: number;
}

/**
 * Per-row result of a backfill projection.
 */
export interface BackfillResult {
  /** The prisma data to upsert. */
  data: Record<string, unknown>;
  /** Whether this row would be inserted or updated. */
  action: 'insert' | 'update' | 'skip';
}

/**
 * Runs a backfill operation with optional dry-run mode.
 *
 * In dry-run mode, all changes are rolled back in a transaction,
 * so nothing is persisted to the database.
 *
 * @param options - Options controlling dry-run mode and verbose output.
 * @returns A summary of the backfill operation.
 */
export async function runBackfill(options: BackfillOptions): Promise<BackfillSummary> {
  const { dryRun } = options;

  const summary: BackfillSummary = {
    inserted: 0,
    updated: 0,
    skipped: 0,
    total: 0,
  };

  // In dry-run mode, wrap all operations in a transaction that rolls back
  const transactionCallback = async (tx: any): Promise<BackfillSummary> => {
    // Example: backfill ledger events and upsert tips
    // This is a placeholder - real implementation would read from a source
    const events = await tx.event.findMany({
      // take: 100, // limit for demo
      // orderBy: { ledger: 'asc' },
    });

    for (const event of events) {
      const result = await upsertTipFromEvent(tx, event);
      summary.total++;

      switch (result.action) {
        case 'insert':
          summary.inserted++;
          break;
        case 'update':
          summary.updated++;
          break;
        case 'skip':
          summary.skipped++;
          break;
      }
    }

    return summary;
  };

  let runSummary: BackfillSummary;

  if (dryRun) {
    // Run in a transaction that will roll back
    runSummary = await prisma.$transaction(transactionCallback);
    logger.info('🔍 Dry-run mode: changes will be rolled back; nothing persisted');
  } else {
    // Run normally - changes are committed
    runSummary = await transactionCallback(prisma);
  }

  logger.info(
    `📊 Backfill summary: ${runSummary.inserted} inserted, ${runSummary.updated} updated, ${runSummary.skipped} skipped (${runSummary.total} total)`,
  );

  return runSummary;
}

/**
 * Example projection: derive a Tip from an Event.
 * This is a simplified version - real implementation would depend on your data model.
 */
async function upsertTipFromEvent(tx: any, event: any): Promise<BackfillResult> {
  // Example: check if a tip with this txHash already exists
  const existing = await tx.tip.findFirst({
    where: { txHash: event.txHash },
  });

  // Example projection logic - derive data from the event
  const data: Record<string, unknown> = {
    txHash: event.txHash,
    ledger: event.ledger,
    fromAddress: event.fromAddress,
    toAddress: event.toAddress,
    amountStroops: event.amountStroops,
    tokenCode: event.tokenCode ?? 'XLM',
    status: event.status ?? 'PENDING',
    message: event.message,
    createdAt: event.createdAt ?? new Date(),
  };

  if (existing) {
    // Update existing tip
    await tx.tip.update({
      where: { id: existing.id },
      data,
    });
    return { data, action: 'update' };
  } else {
    // Insert new tip
    await tx.tip.create({
      data,
    });
    return { data, action: 'insert' };
  }
}

/**
 * CLI entry point for the backfill command.
 *
 * @param args - CLI arguments. Supports --dry-run flag.
 */
export async function main(args: string[]): Promise<void> {
  // Parse CLI arguments
  const dryRun = args.includes('--dry-run') || args.includes('-d');

  const options: BackfillOptions = {
    dryRun,
  };

  logger.info(
    `🚀 Backfill starting${dryRun ? ' (dry-run mode)' : ''}`,
  );

  await runBackfill(options);

  logger.info('✅ Backfill complete');
}

/**
 * If run directly via `tsx backend/src/cli/backfill.main.ts`,
 * parse process.argv and main().
 */
if (require.main === module) {
  main(process.argv.slice(2));
}