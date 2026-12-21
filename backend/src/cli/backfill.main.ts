/**
 * #Issue — Backfill CLI with dry-run support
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

import { runBackfill, BackfillOptions } from '../indexer/backfill.js';
import { logger } from '../common/utils/logger.js';

// Simple CLI entry point
const args = process.argv.slice(2);

const dryRun = args.includes('--dry-run') || args.includes('-d');

const options: BackfillOptions = {
  dryRun,
};

logger.info(
  `🚀 Backfill starting${dryRun ? ' (dry-run mode)' : ''}`,
);

await runBackfill(options);

logger.info('✅ Backfill complete');