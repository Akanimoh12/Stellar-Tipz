# IPFS pinning redundancy

Issue #1934. A single pinning provider is a single point of failure for avatars and
metadata, so uploads can be pinned to a second provider.

## Providers

`src/modules/ipfs/ipfs.providers.ts` defines `IpfsPinProvider` (`pin`, `pinByCid`,
`isPinned`). `KuboPinProvider` implements it for any Kubo-compatible HTTP API.

| Variable | Meaning |
|---|---|
| `IPFS_API_URL` | Primary provider. Unset keeps the development fallback-CID mode. |
| `IPFS_SECONDARY_API_URL` | Secondary provider. Unset disables redundancy entirely. |
| `IPFS_SECONDARY_API_TOKEN` | Optional bearer token sent to the secondary. |
| `IPFS_SECONDARY_GATEWAY_URL` | Gateway that serves the secondary's content. |

## Behaviour

- **Upload:** the image is pinned to the primary and the request completes. The same
  bytes are then pinned to the secondary in the background; a failure is logged and
  counted (`tipz_ipfs_secondary_pins_total`) but never fails or delays the upload.
  A CID that differs between providers is logged as `cid_mismatch`.
- **Verification:** `verifyAllPins` (run by `ipfs-verify.worker`) checks every avatar
  CID on **both** providers and asks a provider that lost the content to `pin/add` it
  by CID. A CID counts as `failed` if any provider still lacks it afterwards.
- **Retrieval:** `GET /api/v1/ipfs/gateway/:cid` returns the primary gateway URL, or the
  secondary gateway URL when the primary does not answer. Without a secondary gateway
  no probe is made and the URL is returned as before.
