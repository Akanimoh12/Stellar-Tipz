#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
SPEC_FILE="$BACKEND_DIR/openapi-generated.json"
OUTPUT_DIR="$ROOT_DIR/sdk/stellar-tipz-sdk"
GENERATOR_CONFIG="$ROOT_DIR/sdk/openapi-generator-config.json"

echo "Generating the Stellar Tipz TypeScript SDK..."
(
  cd "$BACKEND_DIR"
  npx tsx scripts/generate-openapi-spec.ts "$SPEC_FILE"
)

if [[ ! -s "$SPEC_FILE" ]]; then
  echo "OpenAPI generation did not produce $SPEC_FILE" >&2
  exit 1
fi

ROUTE_COUNT="$(jq '.paths | length' "$SPEC_FILE")"
if [[ "$ROUTE_COUNT" -lt 1 ]]; then
  echo "Generated OpenAPI document contains no routes" >&2
  exit 1
fi
echo "OpenAPI document contains $ROUTE_COUNT routes."

rm -rf "$OUTPUT_DIR"
mkdir -p "$OUTPUT_DIR"
npx --yes @openapitools/openapi-generator-cli@2.x generate \
  -i "$SPEC_FILE" -g typescript-axios -o "$OUTPUT_DIR" -c "$GENERATOR_CONFIG"

if [[ ! -s "$OUTPUT_DIR/package.json" ]]; then
  echo "OpenAPI Generator did not produce an SDK package.json" >&2
  exit 1
fi

(
  cd "$OUTPUT_DIR"
  npm install
  npm run build
)

if [[ ! -s "$OUTPUT_DIR/dist/index.js" && ! -s "$OUTPUT_DIR/dist/index.ts" ]]; then
  echo "Generated SDK entry point was not found under $OUTPUT_DIR/dist" >&2
  exit 1
fi

echo "SDK generated and built successfully: $OUTPUT_DIR"
