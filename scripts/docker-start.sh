#!/bin/sh
# Container entrypoint: apply committed Prisma migrations, then start the production server.
# depends_on only orders container start, so retry while Postgres is still starting (P1001).
# Any other migrate error (bad DATABASE_URL P1013, auth P1000, failed migration) stops immediately.
attempt=0
while true; do
  output=$(./node_modules/.bin/prisma migrate deploy 2>&1)
  status=$?
  echo "$output"
  [ "$status" -eq 0 ] && break
  attempt=$((attempt + 1))
  if ! echo "$output" | grep -q "P1001"; then
    echo "prisma migrate deploy failed (not a connection wait). Check POSTGRES_* values (hex password) and the log above." >&2
    exit 1
  fi
  if [ "$attempt" -ge 30 ]; then
    echo "Database still unreachable after $attempt attempts; exiting." >&2
    exit 1
  fi
  echo "Database not reachable yet (attempt $attempt); retrying in 2s..." >&2
  sleep 2
done
exec node dist/server.js
