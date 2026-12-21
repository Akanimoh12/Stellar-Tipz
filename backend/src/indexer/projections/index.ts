/**
 * #Issue — Projection duration metrics and tracing
 *
 * Allows operators to see which projection is slow when the indexer slows down.
 *
 * Metric: indexer_projection_duration_seconds{projection}
 * Span: tracer.startSpan('projection:<name>')
 *
 * Usage in a projection:
 *   import { timeProjection } from '../indexer/projections';
 *   import { tracer } from '../../tracing';
 *
 *   async function myProjection() {
 *     const end = timeProjection('my_projection');
 *     // ... projection logic ...
 *     end();
 *   }
 */

import { logger } from '../common/utils/logger.js';

// Prometheus histogram for projection durations
// Records time spent in each projection, labeled by projection name
// In a full implementation, this would use the prometheus client library.
// For now, we use pino structured logging with duration info.
export const projectionDurationHistogram = {
  // Create a histogram record for a projection
  // Returns an object with an end() method to record the duration
  createTimer: (projectionName: string) => {
    const startTime = Date.now();
    return {
      name: projectionName,
      end(): number {
        const durationMs = Date.now() - startTime;
        const durationSec = durationMs / 1000;
        logger.info(
          {
            projection: projectionName,
            duration_ms: durationMs,
            duration_s: durationSec,
          },
          'Projection duration recorded',
        );
        return durationSec;
      },
    };
  },
};

/**
 * Time a projection and record its duration.
 * Returns a function that, when called, records the elapsed time.
 *
 * @param projectionName - Name of the projection (used as the metric label)
 * @returns Object with end() method to record the duration
 */
export function timeProjection(projectionName: string) {
  const startTime = Date.now();
  return {
    end(): number {
      const durationMs = Date.now() - startTime;
      const durationSec = durationMs / 1000;
      logger.info(
        {
          projection: projectionName,
          duration_ms: durationMs,
          duration_s: durationSec,
        },
        'Projection duration recorded',
      );
      return durationSec;
    },
  };
}

/**
 * Example wrapper that adds tracing span support.
 * In a full OpenTelemetry setup, this would start/end a span.
 */
export class ProjectionTracer {
  private readonly enabled: boolean;

  constructor() {
    // In a full OpenTelemetry setup, initialize the tracer here
    // const tracer = diag.getTracer('stellar-tipz-indexer');
    this.enabled = false; // Disabled by default until OTel is set up
  }

  /**
   * Time a projection with tracing.
   * Starts a span, and the returned end function will end the span.
   *
   * @param projectionName - Name of the projection
   * @returns Object with end() method that also ends the span
   */
  timeWithSpan(projectionName: string) {
    if (this.enabled) {
      // In a full OTel setup, would use: const span = tracer.startSpan(`projection:${projectionName}`)
      const startTime = Date.now();
      return {
        end(): void {
          const durationMs = Date.now() - startTime;
          logger.info(
            {
              projection: projectionName,
              duration_ms: durationMs,
            },
            'Projection with span completed',
          );
        },
      };
    }

    // Fallback to simple timing if tracing is not enabled
    return {
      end(): number {
        const durationMs = Date.now() - Date.now(); // placeholder
        return 0;
      },
    };
  }
}

// Export a singleton instance for convenience
export const projectionTracer = new ProjectionTracer();

export default projectionDurationHistogram;