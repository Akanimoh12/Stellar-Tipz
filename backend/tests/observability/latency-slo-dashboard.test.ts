import { describe, expect, it } from 'vitest';
import dashboard from '../../../monitoring/grafana/dashboards/api-latency-slo.json';

describe('API latency SLO dashboard (issue #1918)', () => {
  it('defines p50/p95/p99 and burn-rate panels for top routes', () => {
    expect(dashboard.title).toContain('Latency SLO');
    const titles = dashboard.panels.map((p: any) => p.title.toLowerCase());
    expect(titles.some((t: string) => t.includes('p50'))).toBe(true);
    expect(titles.some((t: string) => t.includes('p95'))).toBe(true);
    expect(titles.some((t: string) => t.includes('p99'))).toBe(true);
    expect(titles.some((t: string) => t.includes('burn rate'))).toBe(true);
    expect(titles.some((t: string) => t.includes('top 10'))).toBe(true);

    const exprs = dashboard.panels.flatMap((p: any) => (p.targets ?? []).map((t: any) => t.expr)).join('\n');
    expect(exprs).toContain('histogram_quantile(0.50');
    expect(exprs).toContain('histogram_quantile(0.95');
    expect(exprs).toContain('histogram_quantile(0.99');
    expect(exprs).toContain('topk(10');
    expect(exprs).toContain('tipz_http_request_duration_seconds_bucket');
  });

  it('uses a provisioned Prometheus datasource variable', () => {
    const routeVar = dashboard.templating.list.find((v: any) => v.name === 'route');
    expect(routeVar).toBeTruthy();
    expect(routeVar.query.query).toContain('label_values(tipz_http_requests_total, route)');
    const datasources = dashboard.panels.map((p: any) => p.datasource?.uid);
    expect(datasources.every((d: string) => d === '${DS_PROMETHEUS}')).toBe(true);
  });
});
