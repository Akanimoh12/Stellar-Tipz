# Contract event snapshots

The full event catalogue is covered by `test_event_catalogue_snapshot`. It
invokes every public helper in `src/events_parts/` once and snapshots both
topic values and serialized payload values. A change to a topic or payload
tuple therefore fails at PR time.

When an event change is intentional, review the diff first, then update only
this snapshot from the contract workspace:

```powershell
cd contracts
$env:INSTA_UPDATE = "always"
cargo test -p tipz-contract snapshot_full_contract_event_catalogue
```

Use `INSTA_UPDATE=always` instead on Unix shells. Commit the resulting
`src/test/snapshots/*.snap` file together with the event change and explain the
compatibility impact in the PR. Do not update snapshots to hide an accidental
topic or payload change.
