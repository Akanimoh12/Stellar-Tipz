# Oracle price staleness

Token oracle prices are accepted only while their `updated_at` timestamp is
within `max_price_age_ledgers` of the current ledger time. The default is 720
ledgers (approximately one hour at five seconds per ledger).

The admin can inspect or change the threshold with:

- `get_max_price_age_ledgers`
- `set_max_price_age_ledgers(caller, max_age_ledgers)`

`fetch_oracle_price` returns `Error::StalePrice` for an expired oracle quote.
Ranking conversion remains fail-open: it may use a still-fresh cached quote and
otherwise excludes that token from the XLM-equivalent total. A stale quote is
never cached or used.
