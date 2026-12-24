#!/usr/bin/env bash
set -euo pipefail

image=${1:?Usage: smoke-container.sh IMAGE}
container_name="merm8-splash-smoke-${GITHUB_RUN_ID:-local}-$$"
port=18080

trap 'docker rm --force "$container_name" >/dev/null 2>&1 || true' EXIT
trap 'docker rm --force "$container_name" >/dev/null 2>&1 || true' EXIT
docker run --detach --name "$container_name" --publish "127.0.0.1:${port}:80" "$image" >/dev/null

for attempt in {1..30}; do
  if curl --silent --show-error --fail "http://127.0.0.1:${port}/" >/dev/null; then
    break
  fi
  if [[ "$attempt" == 30 ]]; then
    echo 'Container did not serve the root route.' >&2
    exit 1
  fi
  sleep 1
done

for route in /diagram-preview-isolation /diagram-preview-isolation/; do
  response_file=$(mktemp)
  if ! curl --silent --show-error --fail "http://127.0.0.1:${port}${route}" --output "$response_file"; then
    rm -f "$response_file"
    docker logs "$container_name" >&2 || true
    echo "Container did not serve ${route}." >&2
    exit 1
  fi
  if ! grep --quiet --fixed-strings 'left-invalid-btn' "$response_file"; then
    rm -f "$response_file"
    docker logs "$container_name" >&2 || true
    echo "Container served the wrong content at ${route}." >&2
    exit 1
  fi
  rm -f "$response_file"
done
