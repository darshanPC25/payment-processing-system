#!/usr/bin/env bash
# Starts the whole system on macOS or Linux: infrastructure, three services and the frontend.
# Run from anywhere:  bash start-local.sh      Stop with Ctrl+C.
# SKIP_INFRA=1 uses databases, Redis, Kafka and SMTP that are already running.
set -euo pipefail
cd "$(dirname "$0")"
workspace="$(cd .. && pwd)"

if [ ! -f .env ]; then
  secret() { od -An -tx1 -N32 /dev/urandom | tr -d ' \n'; }
  sed -e "s/^JWT_SECRET=\$/JWT_SECRET=$(secret)/" \
      -e "s/^INTERNAL_API_KEY=\$/INTERNAL_API_KEY=$(secret)/" .env.example > .env
  chmod 600 .env
  echo "Created .env with new random secrets."
fi

[ "${SKIP_INFRA:-}" = 1 ] || docker compose up -d --wait

mkdir -p logs
pids=()
stop_all() { trap - EXIT INT TERM; kill "${pids[@]}" 2>/dev/null || true; wait 2>/dev/null || true; }
trap stop_all EXIT
trap 'exit 0' INT TERM

start() { # name folder health-url command...
  local name=$1 folder=$2 url=$3
  shift 3
  (cd "$workspace/$folder" && exec "$@") > "logs/$name.log" 2>&1 &
  pids+=($!)
  echo "Waiting for $name..."
  for _ in $(seq 90); do
    if curl -fs -o /dev/null --max-time 3 "$url"; then echo "$name is up."; return; fi
    if ! kill -0 "${pids[-1]}" 2>/dev/null; then break; fi
    sleep 2
  done
  echo "$name did not become healthy. See logs/$name.log" >&2
  exit 1
}

mvn_cmd=${MVN:-"sh ./mvnw"}
# shellcheck disable=SC2086
{
  start account-service payment-processing-account-service http://localhost:8081/health $mvn_cmd spring-boot:run
  start transaction-service payment-processing-transaction-service http://localhost:8082/health $mvn_cmd spring-boot:run
  start notification-service payment-processing-notification-service http://localhost:8083/health $mvn_cmd spring-boot:run
}
[ -d "$workspace/payment-processing-frontend/node_modules" ] ||
  (cd "$workspace/payment-processing-frontend" && npm ci --legacy-peer-deps)
start frontend payment-processing-frontend http://localhost:5173 node node_modules/vite/bin/vite.js

echo
echo "Everything is running:"
echo "  App:    http://localhost:5173"
echo "  Emails: http://localhost:8025"
echo "  Test:   node scripts/e2e-test.mjs"
echo "  Logs:   payment-processing-system/logs"
echo "Press Ctrl+C to stop the services, then run 'docker compose down'."
wait
