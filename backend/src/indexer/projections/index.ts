/**
 * Per-projection duration metrics and tracing.
 *
 * Exposes `indexer_projection_duration_seconds{projection}` through the
 * shared Prometheus registry, and a `projection:<name>` span for each
 * timed projection when OpenTelemetry is enabled.
 *
 * Usage:
 *   import { timeProjection } from './projections/index.js';
 *
 *   const timer = timeProjection('tip');
 *   try {
 *     await project(event);
 *   } finally {
 *     timer.end();
 *   }
 */
import { trace } from '@opentelemetry/api';
import { createHistogram } from '../../common/observability/prometheus.js';
import { logger } from '../../common/utils/logger.js';

/** Tracer name; uses the provider initialised by the app, else a no-op tracer. */
const tracer = trace.getTracer('stellar-tipz-indexer');

/** Buckets in seconds, covering sub-millisecond projections up to 10s stalls. */
const DURATION_BUCKETS = [
  0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;

/**
 * Histogram of time spent in each projection, labelled by projection name.
 * Registered once in the shared registry, so it is exported on /metrics.
 */
export const projectionDurationHistogram = createHistogram({
  name: 'indexer_projection_duration_seconds',
  help: 'Time spent processing an indexer projection, in seconds',
  labelNames: ['projection'] as const,
  buckets: DURATION_BUCKETS,
});

/** A timer returned by {@link timeProjection}. */
export interface ProjectionTimer {
  /** Name of the projection being timed. */
  readonly projection: string;
  /** Record the elapsed duration. Safe to call from a `finally` block. */
  end(): number;
}

/**
 * Start timing a projection. Call `end()` once the projection finishes;
 * the elapsed seconds are observed on the histogram under `projection`.
 *
 * @param projectionName - Stable label, e.g. the event topic (`tip`, `goal_set`).
 */
export function timeProjection(projectionName: string): ProjectionTimer {
  const startedAt = process.hrtime.bigint();
  return {
    projection: projectionName,
    end(): number {
      const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      projectionDurationHistogram.observe(
        { projection: projectionName },
        durationSeconds,
      );
      logger.debug(
        { projection: projectionName, duration_ms: Math.round(durationSeconds * 1000) },
        'Projection duration recorded',
      );
      return durationSeconds;
    },
  };
}

/** A projection timer that also closes an OpenTelemetry span on `end()`. */
export interface ProjectionSpanTimer extends ProjectionTimer {
  /** Ends the span (when tracing is active) and records the duration. */
  end(): number;
}

/**
 * Wrap a projection with a `projection:<name>` span plus the duration metric.
 * When tracing is disabled this degrades to {@link timeProjection}.
 */
export class ProjectionTracer {
  timeWithSpan(projectionName: string): ProjectionSpanTimer {
    const span = tracer.startSpan(`projection:${projectionName}`);
    const timer = timeProjection(projectionName);

    return {
      projection: projectionName,
      end(): number {
        const duration = timer.end();
        span?.end();
        return duration;
      },
    };
  }
}

/** Shared tracer for callers that prefer a singleton. */
export const projectionTracer = new ProjectionTracer();

export default projectionDurationHistogram;
