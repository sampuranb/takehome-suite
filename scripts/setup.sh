#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"
USE_PROXY=false
SKIP_BUILD=false

usage() {
  cat <<'EOF'
Usage: ./scripts/setup.sh [--proxy] [--skip-build]

  --proxy       Also start Caddy for configured public HTTPS hostnames.
  --skip-build  Reuse existing local images.
EOF
}

while (($#)); do
  case "$1" in
    --proxy) USE_PROXY=true ;;
    --skip-build) SKIP_BUILD=true ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

for command in docker openssl curl; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "Missing required command: $command" >&2
    exit 1
  fi
done

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 is required (the 'docker compose' command)." >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker is installed but the daemon is not running." >&2
  exit 1
fi

cd "$ROOT_DIR"

read_env() {
  local key="$1"
  awk -F= -v key="$key" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$ENV_FILE"
}

if [[ ! -f "$ENV_FILE" ]]; then
  umask 077
  auth_port="${AUTH_PORT:-3005}"
  orders_port="${ORDERS_PORT:-5174}"
  tracker_port="${TRACKER_PORT:-5175}"
  pricing_port="${PRICING_PORT:-8000}"

  cat >"$ENV_FILE" <<EOF
COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-takehome-suite}
AUTH_PORT=$auth_port
ORDERS_PORT=$orders_port
TRACKER_PORT=$tracker_port
PRICING_PORT=$pricing_port
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
DJANGO_SECRET_KEY=$(openssl rand -hex 32)
AUTH_DB_PASSWORD=$(openssl rand -hex 24)
ORDERS_DB_PASSWORD=$(openssl rand -hex 24)
TRACKER_DB_PASSWORD=$(openssl rand -hex 24)
PRICING_DB_PASSWORD=$(openssl rand -hex 24)
ACME_EMAIL=${ACME_EMAIL:-admin@example.com}
AUTH_HOST=${AUTH_HOST:-auth.example.com}
ORDERS_HOST=${ORDERS_HOST:-orders.example.com}
TRACKER_HOST=${TRACKER_HOST:-tracker.example.com}
PRICING_HOST=${PRICING_HOST:-pricing.example.com}
EOF
  chmod 600 "$ENV_FILE"
  echo "Generated .env with private random secrets."
else
  chmod 600 "$ENV_FILE"
  echo "Reusing existing .env; no secrets were changed."
fi

compose=(docker compose --env-file "$ENV_FILE" -f "$ROOT_DIR/compose.yaml")
if $USE_PROXY; then
  if grep -Eq '=(.*\.)?example\.com$' "$ENV_FILE"; then
    echo "Replace the example hostnames and ACME email in .env before using --proxy." >&2
    exit 1
  fi
  compose+=(-f "$ROOT_DIR/compose.proxy.yaml" --profile proxy)
fi

"${compose[@]}" config --quiet

if ! $SKIP_BUILD; then
  echo "Building application images sequentially to keep memory usage predictable..."
  "${compose[@]}" --parallel "${COMPOSE_PARALLEL_LIMIT:-1}" build --pull
fi

echo "Starting databases, migrations, shared authentication, and applications..."
"${compose[@]}" up -d --wait --wait-timeout "${COMPOSE_WAIT_TIMEOUT:-1200}"

verify_args=(--env-file "$ENV_FILE" --registration)
if $USE_PROXY; then
  verify_args+=(--proxy)
fi
"$ROOT_DIR/scripts/verify.sh" "${verify_args[@]}"

if $USE_PROXY; then
  printf '\nHTTPS deployment is ready:\n  Auth:    https://%s\n  Orders:  https://%s\n  Tracker: https://%s\n  Pricing: https://%s\n' \
    "$(read_env AUTH_HOST)" "$(read_env ORDERS_HOST)" \
    "$(read_env TRACKER_HOST)" "$(read_env PRICING_HOST)"
else
  printf '\nLocal stack is ready:\n  Auth:    http://localhost:%s\n  Orders:  http://localhost:%s\n  Tracker: http://localhost:%s\n  Pricing: http://localhost:%s\n' \
    "$(read_env AUTH_PORT)" "$(read_env ORDERS_PORT)" \
    "$(read_env TRACKER_PORT)" "$(read_env PRICING_PORT)"
fi

echo "Data is stored in Docker volumes. Re-running this script preserves it."
