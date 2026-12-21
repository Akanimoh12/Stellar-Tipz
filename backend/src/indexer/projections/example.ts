/**
 * Example showing how a projection can be instrumented with the duration
 * metric and the `projection:<name>` trace span.
 *
 * This is illustrative only — the real dispatcher in `../projections.ts`
 * times every projection through the same helpers.
 */
import { timeProjection, projectionTracer } from './index.js';
import type { DecodedEvent } from '../sorobanClient.js';

/** Time a projection with only the Prometheus duration metric. */
export async function processTips(
  events: DecodedEvent[],
  project: (event: DecodedEvent) => Promise<void>,
): Promise<number> {
  let processed = 0;

  for (const event of events) {
    const timer = timeProjection('process_tips');
    try {
      await project(event);
      processed += 1;
    } finally {
      timer.end();
    }
  }

  return processed;
}

/** Time a projection with both the metric and an OpenTelemetry span. */
export async function updateIndexes(
  events: DecodedEvent[],
  project: (event: DecodedEvent) => Promise<void>,
): Promise<number> {
  const timer = projectionTracer.timeWithSpan('update_indexes');
  try {
    for (const event of events) {
      await project(event);
    }
    return events.length;
  } finally {
    timer.end();
  }
}
