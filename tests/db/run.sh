#!/usr/bin/env bash
# Applies every migration to a scratch database on a local Postgres and runs test.sql.
# Usage: tests/db/run.sh [psql connection options], e.g. tests/db/run.sh -h /tmp/pg -p 5544 -U postgres
set -euo pipefail
export PGOPTIONS='--client-min-messages=notice'
here=$(cd "$(dirname "$0")" && pwd)
psql "$@" -q -d postgres -c 'drop database if exists driverlog_test' -c 'create database driverlog_test'
run() { psql "$@" -X -q -t -o /dev/null -v ON_ERROR_STOP=1 -d driverlog_test; }
run "$@" -f "$here/supabase-shim.sql"
for m in "$here"/../../supabase/migrations/*.sql; do echo "migration $(basename "$m")"; run "$@" -f "$m"; done
run "$@" -f "$here/test.sql" 2>&1 | sed -n 's/.*NOTICE:  //p'
echo 'All database checks passed.'
