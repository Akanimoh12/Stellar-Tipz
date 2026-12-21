import { describe, expect, it } from 'vitest';
import { renderMetrics } from '../../common/observability/prometheus.js';
import { projectionTracer, timeProjection } from './index.js';

describe('projection duration metrics (issue: projection duration metrics)', () => {
  it('records a duration against the projection label', async () => {
    const timer = timeProjection('tip_created');

    const seconds = timer.end();

    expect(timer.projection).toBe('tip_created');
    expect(seconds).toBeGreaterThanOrEqual(0);

    const text = await renderMetrics();
    expect(text).toContain('# TYPE tipz_indexer_projection_duration_seconds histogram');
    expect(text).toMatch(
      /tipz_indexer_projection_duration_seconds_count\{[^}]*projection="tip_created"[^}]*\} [1-9]\d*/,
    );
  });

  it('observes separate series per projection', async () => {
    timeProjection('goal_set').end();
    timeProjection('refund_processed').end();

    const text = await renderMetrics();
    expect(text).toMatch(/projection="goal_set"/);
    expect(text).toMatch(/projection="refund_processed"/);
  });

  it('keeps distinct projections independent when one is timed twice', async () => {
    const before = await renderMetrics();
    const countBefore = before.match(
      /tipz_indexer_projection_duration_seconds_count\{[^}]*projection="credit_updated"[^}]*\} (\d+)/,
    )?.[1];

    timeProjection('credit_updated').end();
    timeProjection('credit_updated').end();

    const after = await renderMetrics();
    const countAfter = after.match(
      /tipz_indexer_projection_duration_seconds_count\{[^}]*projection="credit_updated"[^}]*\} (\d+)/,
    )?.[1];
    expect(Number(countAfter)).toBe(Number(countBefore ?? 0) + 2);
  });

  it('ProjectionTracer times a projection without a configured tracing provider', () => {
    const timer = projectionTracer.timeWithSpan('sub_created');

    const seconds = timer.end();

    expect(seconds).toBeGreaterThanOrEqual(0);
    expect(timer.projection).toBe('sub_created');
  });
});
