#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"
USE_PROXY=false
CHECK_REGISTRATION=false

while (($#)); do
  case "$1" in
    --env-file) ENV_FILE="$2"; shift ;;
    --proxy) USE_PROXY=true ;;
    --registration) CHECK_REGISTRATION=true ;;
    --help|-h)
      echo "Usage: ./scripts/verify.sh [--env-file PATH] [--proxy] [--registration]"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

cd "$ROOT_DIR"
compose=(docker compose --env-file "$ENV_FILE" -f "$ROOT_DIR/compose.yaml")
if $USE_PROXY; then
  compose+=(-f "$ROOT_DIR/compose.proxy.yaml" --profile proxy)
fi

read_env() {
  local key="$1"
  awk -F= -v key="$key" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$ENV_FILE"
}

wait_for_url() {
  local label="$1" url="$2"
  for _ in $(seq 1 90); do
    if curl --fail --silent --show-error --output /dev/null "$url"; then
      printf '  %-8s %s\n' "$label" "OK"
      return 0
    fi
    sleep 2
  done
  echo "$label did not become ready at $url" >&2
  return 1
}

if $USE_PROXY; then
  auth_url="https://$(read_env AUTH_HOST)"
  orders_url="https://$(read_env ORDERS_HOST)"
  tracker_url="https://$(read_env TRACKER_HOST)"
  pricing_url="https://$(read_env PRICING_HOST)"
else
  auth_url="http://localhost:$(read_env AUTH_PORT)"
  orders_url="http://localhost:$(read_env ORDERS_PORT)"
  tracker_url="http://localhost:$(read_env TRACKER_PORT)"
  pricing_url="http://localhost:$(read_env PRICING_PORT)"
fi

echo "Checking service readiness..."
wait_for_url "Auth" "$auth_url/health"
wait_for_url "Orders" "$orders_url/health"
wait_for_url "Tracker" "$tracker_url/health"
wait_for_url "Pricing" "$pricing_url/health"

for migration in tracker-migrate pricing-migrate; do
  container_id="$("${compose[@]}" ps -a -q "$migration")"
  if [[ -z "$container_id" || "$(docker inspect --format '{{.State.ExitCode}}' "$container_id")" != "0" ]]; then
    echo "$migration did not complete successfully." >&2
    exit 1
  fi
done

for service in auth orders tracker pricing; do
  container_id="$("${compose[@]}" ps -q "$service")"
  if [[ -z "$container_id" || "$(docker inspect --format '{{.State.Running}}' "$container_id")" != "true" ]]; then
    echo "$service is not running." >&2
    exit 1
  fi
done

if $CHECK_REGISTRATION; then
  temp_dir="$(mktemp -d)"
  cookie_jar="$temp_dir/cookies"
  response_file="$temp_dir/signup.json"
  email="verify.$(date +%s).$RANDOM@example.test"
  password="Verify-$RANDOM-$RANDOM!!"
  cleanup() {
    rm -f "$cookie_jar" "$response_file"
    rmdir "$temp_dir" 2>/dev/null || true
  }
  trap cleanup EXIT

  status="$(curl --silent --show-error --output "$response_file" --cookie-jar "$cookie_jar" \
    --write-out '%{http_code}' --request POST "$auth_url/api/auth/sign-up/email" \
    --header "Origin: $orders_url" --header 'Content-Type: application/json' \
    --data "{\"name\":\"Compose Verification\",\"email\":\"$email\",\"password\":\"$password\"}")"
  if [[ "$status" != "200" ]] || ! grep -Fq "\"email\":\"$email\"" "$response_file"; then
    echo "Better Auth registration check failed with HTTP $status." >&2
    exit 1
  fi
  if ! curl --fail --silent --show-error --cookie "$cookie_jar" \
    "$auth_url/api/auth/get-session" | grep -Fq "\"email\":\"$email\""; then
    echo "Better Auth session check failed." >&2
    exit 1
  fi

  # The email is generated above from digits and a fixed safe suffix; it never
  # contains user input. Signup creates no application rows, and the auth
  # foreign keys cascade its account/session rows.
  "${compose[@]}" exec -T auth-db psql -v ON_ERROR_STOP=1 -U auth -d auth \
    -c "DELETE FROM \"user\" WHERE email = '$email';" >/dev/null
  echo "  Signup   OK (temporary account removed)"
fi

echo "All checks passed."
