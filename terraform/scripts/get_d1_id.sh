#!/usr/bin/env bash
set -euo pipefail

: "${cloudflare_account_id:?cloudflare_account_id is required}"
: "${cloudflare_token:?cloudflare_token is required}"
: "${d1_name:?d1_name is required}"

if ! command -v jq >/dev/null 2>&1; then
  echo "jq is required to resolve D1 database ids" >&2
  exit 1
fi

response="$(curl --silent --show-error --fail --location \
  "https://api.cloudflare.com/client/v4/accounts/${cloudflare_account_id}/d1/database?name=${d1_name}&per_page=100&page=1" \
  --header "Authorization: Bearer ${cloudflare_token}")"

success="$(printf '%s' "$response" | jq -r '.success // false')"
if [ "$success" != "true" ]; then
  echo "Cloudflare API did not return success=true while looking up D1 database '${d1_name}'" >&2
  printf '%s\n' "$response" >&2
  exit 1
fi

uuid="$(printf '%s' "$response" | jq -r --arg name "$d1_name" '.result[] | select(.name == $name) | .uuid' | head -n 1)"
if [ -z "$uuid" ] || [ "$uuid" = "null" ]; then
  available_names="$(printf '%s' "$response" | jq -r '[.result[]?.name] | join(", ")')"
  if [ -z "$available_names" ]; then
    available_names="<none>"
  fi
  echo "No D1 database found with exact name '${d1_name}' in account '${cloudflare_account_id}'. Available names from lookup: ${available_names}" >&2
  exit 1
fi

printf '%s' "$uuid" > "$d1_name"
