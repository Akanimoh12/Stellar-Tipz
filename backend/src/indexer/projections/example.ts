/**
 * Example projection demonstrating metric and tracing usage.
 *
 * This shows how projections can use the timeProjection helper
 * to record duration metrics that are visible per projection.
 */
import { timeProjection } from './index.js';
import { projectionTracer } from './index.js';

// Example projection: process tips
export async function processTips(events: any[]) {
  let processed = 0;

  for (const event of events) {
    // Wrap projection logic with timing metric
    const end = timeProjection('process_tips');

    try {
      // Simulate projection work
      await processEvent(event);
      processed++;
    } finally {
      // Record the duration - end() returns a number but we just need to call it
      end();
    }
  }

  return { processed };
}

// Example projection: update indexes
export async function updateIndexes(events: any[]) {
  // Use the tracer for spans if OpenTelemetry is enabled
  const timer = projectionTracer.timeWithSpan('update_indexes');

  for (const event of events) {
    try {
      // Simulate index update work
      await updateEventIndexes(event);
    } finally {
      timer.end();
    }
  }

  return { updated: events.length };
}

// Helper functions (placeholder implementations)
async function processEvent(event: any) {
  // Actual projection logic would go here
  await new Promise((resolve) => setTimeout(resolve, 10));
}

async function updateEventIndexes(event: any) {
  // Actual index update logic would go here
  await new Promise((resolve) => setTimeout(resolve, 5));
}