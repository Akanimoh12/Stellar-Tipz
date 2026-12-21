# Prometheus rules

These rules implement the production SLOs in [docs/SLO.md](../../docs/SLO.md).
They can be loaded into Prometheus; they do not configure scrape targets or
provision alert receivers.

## Rule files

- `rules/slo-alerts.yml`: 30-day error ratios and remaining budgets for API
  availability, API latency, and indexer freshness, plus multi-window burn
  alerts and missing-telemetry detection.
- `rules/queue-alerts.yml`: old waiting jobs in critical background queues.
- `rules/reconciliation-alerts.yml`: on-chain/database reconciliation
  mismatches above the configured threshold.
- `tests/*.test.yml`: deterministic rule tests for the alert groups.

## SLO thresholds

| SLO | Good event | Allowed bad ratio | Alert behaviour |
| --- | --- | ---: | --- |
| API availability | Eligible production API request is not a 5xx/timeout. | 0.5% | Fast burn: 5m and 1h above 14.4x; slow burn: 30m and 6h above 6x. |
| API latency | Eligible production API request completes within 1 second. | 1% | Fast burn: 5m and 1h above 14.4x. |
| Indexer freshness | One-minute observation is no more than 60 seconds behind the finalized ledger. | 0.1% | Fast burn: 5m and 1h above 14.4x. |

SLO expressions filter to `environment="production"`; staging and synthetic
traffic must not consume the production error budget. Exporters must emit the
metric names and labels documented in [docs/SLO.md](../../docs/SLO.md).

## Load the rules

Add the files to the Prometheus configuration:

```yaml
rule_files:
  - /etc/prometheus/rules/slo-alerts.yml
  - /etc/prometheus/rules/queue-alerts.yml
  - /etc/prometheus/rules/reconciliation-alerts.yml
```

Mount or copy the files into the configured rules directory and reload
Prometheus. Configure Alertmanager separately for paging, tickets, or Slack;
the `severity` labels classify alerts but do not deliver notifications.

## Validate locally

Run from the repository root (Docker required):

```bash
docker run --rm -v "$PWD:/repo:ro" -w /repo prom/prometheus:v2.54.1 \
  promtool check rules monitoring/prometheus/rules/slo-alerts.yml \
  monitoring/prometheus/rules/queue-alerts.yml \
  monitoring/prometheus/rules/reconciliation-alerts.yml

for test_file in monitoring/prometheus/tests/*.test.yml; do
  docker run --rm -v "$PWD:/repo:ro" -w /repo prom/prometheus:v2.54.1 \
    promtool test rules "$test_file"
done
```

The monitoring GitHub Actions workflow runs the same checks when rules or
tests change.
