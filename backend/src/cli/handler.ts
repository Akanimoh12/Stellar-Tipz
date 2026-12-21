/**
 * Programmatic handler for the indexer backfill.
 *
 * The CLI entry point lives in `../indexer/backfill.main.ts`; this module lets
 * other scripts invoke the same backfill flow with a small, typed surface.
 */
import { runBackfill, type BackfillOptions } from '../indexer/backfill.js';
import { logger } from '../common/utils/logger.js';

/**
 * Run a backfill from code.
 *
 * @param args - CLI-style flags; `--from/-f`, `--to/-t`, `--dry-run`, `--force`.
 */
export async function main(args: string[] = []): Promise<void> {
  const options: BackfillOptions = {};

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if ((arg === '--from' || arg === '-f') && args[i + 1] !== undefined) {
      options.from = Number(args[++i]);
    } else if ((arg === '--to' || arg === '-t') && args[i + 1] !== undefined) {
      options.to = Number(args[++i]);
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--force') {
      options.force = true;
    }
  }

  logger.info(
    { ...options },
    options.dryRun ? 'Backfill starting (dry-run mode)' : 'Backfill starting',
  );

  const { report, summary } = await runBackfill(options);

  logger.info(
    {
      fromLedger: report.fromLedger,
      toLedger: report.toLedger,
      dryRun: report.dryRun,
      eventsProjected: report.eventsProjected,
      eventsSkipped: report.eventsSkipped,
      eventsFailed: report.eventsFailed,
      newCursorLedger: report.newCursorLedger,
      byTopic: summary.byTopic,
    },
    'Backfill summary',
  );
}
