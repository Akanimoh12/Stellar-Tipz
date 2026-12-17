/** Tests for #1900 — mismatch gauge + threshold. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../db/prisma.js', () => ({ prisma: { tip: { aggregate: vi.fn() } } }));

import { mismatchGauge, runFinancialReconciliation, thresholdGauge } from './financialReconciliation.js';
import { renderMetrics } from '../../common/utils/metrics.js';

describe('runFinancialReconciliation', () => {
  it('exports the absolute mismatch and flags it above threshold', async () => {
    const r = await runFinancialReconciliation({
      fetchOnChainTotal: async () => 1_000n,
      fetchDbTotal: async () => 5_000n,
      threshold: 3_000,
    });
    expect(r.mismatchStroops).toBe(4_000n);
    expect(r.exceedsThreshold).toBe(true);
    expect(mismatchGauge.get()).toBe(4_000);
    expect(thresholdGauge.get()).toBe(3_000);
    expect(renderMetrics()).toContain('reconciliation_mismatch_stroops 4000');
  });

  it('does not flag at or below threshold', async () => {
    const r = await runFinancialReconciliation({
      fetchOnChainTotal: async () => 10n,
      fetchDbTotal: async () => 10n,
      threshold: 0,
    });
    expect(r.exceedsThreshold).toBe(false);
    expect(mismatchGauge.get()).toBe(0);
  });
});
