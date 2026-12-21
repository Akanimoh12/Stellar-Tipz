#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
SPEC_FILE="$BACKEND_DIR/openapi-generated.json"
SDK_DIR="$ROOT_DIR/sdk/stellar-tipz-sdk"
SDK_PACKAGE="$SDK_DIR/package.json"
CURRENT_SPEC="$(mktemp)"
trap 'rm -f "$CURRENT_SPEC"' EXIT

echo "Verifying the OpenAPI document and generated SDK..."
(
  cd "$BACKEND_DIR"
  npx tsx scripts/generate-openapi-spec.ts "$CURRENT_SPEC"
)

if [[ ! -s "$SPEC_FILE" ]]; then
  echo "Missing committed OpenAPI document: $SPEC_FILE" >&2
  echo "Run npm run sdk:generate and commit the generated document." >&2
  exit 1
fi

if ! diff -u "$SPEC_FILE" "$CURRENT_SPEC"; then
  echo "The committed OpenAPI document is out of date." >&2
  echo "Run npm run sdk:generate and commit the updated document and SDK." >&2
  exit 1
fi

if [[ ! -s "$SDK_PACKAGE" ]]; then
  echo "Generated SDK package is missing: $SDK_PACKAGE" >&2
  echo "Run npm run sdk:generate." >&2
  exit 1
fi

if [[ ! -s "$SDK_DIR/dist/index.js" && ! -s "$SDK_DIR/dist/index.ts" ]]; then
  echo "Generated SDK build output is missing under $SDK_DIR/dist." >&2
  echo "Run npm run sdk:generate." >&2
  exit 1
fi

echo "OpenAPI document and SDK package are present and current."
