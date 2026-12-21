# Grafana Dashboards

## API latency SLO dashboard

- File: `monitoring/grafana/dashboards/api-latency-slo.json`
- Datasource: Prometheus datasource variable (`DS_PROMETHEUS`)
- Metrics source: `tipz_http_request_duration_seconds_*` and `tipz_http_requests_total` from `backend/src/common/observability/httpMetrics.ts`

### Panels

- p50/p95/p99 latency per route (from histogram buckets)
- Top 10 routes by request rate
- SLO compliance: share of requests under 500ms (99% target)
- SLO burn rate (1h window) for a 99% < 500ms objective

### Import

1. In Grafana, go to **Dashboards -> Import**.
2. Upload `monitoring/grafana/dashboards/api-latency-slo.json`.
3. Select the Prometheus datasource when prompted.

The dashboard loads with the provisioned Prometheus datasource and supports filtering by route.
