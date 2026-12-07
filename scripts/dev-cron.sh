#!/bin/sh
# Stand in for the Worker's cron under `wrangler dev`: fire the scheduled handler once a minute.
# Needs the Worker started with --test-scheduled (npm run dev -w worker does that). Ctrl+C to stop.
URL="${1:-http://localhost:8788}"
echo "poking $URL/__scheduled every 60s (indexer, cycle and week close, policies, sprites)"
while true; do
  curl -s -o /dev/null -w "scheduled -> %{http_code}\n" "$URL/__scheduled?cron=*+*+*+*+*" || echo "worker not answering"
  sleep 60
done
