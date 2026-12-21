/**
 * Handler for backfill CLI operations.
 *
 * Exports the main backfill logic so it can be invoked from the CLI
 * or used programmatically.
 */

import { runBackfill, BackfillOptions, BackfillSummary } from '../indexer/backfill.js';
import { logger } from '../common/utils/logger.js';

/**
 * CLI entry point for backfill.
 *
 * @param args - CLI arguments. Supports --dry-run flag.
 * @returns Promise resolving when backfill is complete.
 */
export async function main(args: string[]): Promise<void> {
  const dryRun = args.includes('--dry-run') || args.includes('-d');

  const options: BackfillOptions = {
    dryRun,
  };

  logger.info(
    `🚀 Backfill starting${dryRun ? ' (dry-run mode)' : ''}`,
  );

  const summary = await runBackfill(options);

  logger.info(
    `📊 Backfill summary: ${summary.inserted} inserted, ${summary.updated} updated, ${summary.skipped} skipped (${summary.total} total)`,
  );
}