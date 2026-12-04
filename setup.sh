#!/usr/bin/env bash
# One-command setup for a fresh clone:   ./setup.sh
#
# Installs the Python pipeline (.venv), the notebook libraries and the dashboard (npm), creates
# .env and dashboard/.env.local from the templates (never overwrites yours), and runs the tests.
# Safe to run again. It does not download the data or touch Neon: see README "Quick start".
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$1"; exit 1; }

say "1/5 Checking Python and Node"
command -v python3 >/dev/null || fail "Python 3.11+ is needed: https://www.python.org/downloads/"
python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' || fail "Python 3.11+ is needed (you have $(python3 --version))."
command -v node >/dev/null || fail "Node.js 22+ is needed: https://nodejs.org/"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)' || fail "Node.js 22+ is needed (you have $(node -v))."
echo "Python $(python3 --version | cut -d' ' -f2), Node $(node -v)"

say "2/5 Python: pipeline and notebooks (.venv)"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/python -m pip install --quiet --upgrade pip
.venv/bin/python -m pip install --quiet -r pipeline/requirements.txt -r notebooks/requirements.txt
echo "Installed into .venv"

say "3/5 Dashboard (npm)"
(cd dashboard && npm ci --no-audit --no-fund --loglevel=error)

say "4/5 Settings files"
for pair in ".env.example:.env" "dashboard/.env.example:dashboard/.env.local"; do
  from=${pair%%:*}; to=${pair##*:}
  if [ -f "$to" ]; then echo "$to already exists: kept as it is"
  else cp "$from" "$to"; echo "Created $to: fill in the values (never commit it)"; fi
done

say "5/5 Tests"
.venv/bin/python -m pytest -q pipeline/tests scripts/tests

say "Done. Next:"
cat <<'NEXT'
  1. Fill in .env and dashboard/.env.local (README: "Settings").
  2. Put the iPinYou Season 2 .bz2 files in data/ (README: "Data").
  3. source .venv/bin/activate
     python pipeline/src/pipeline/run.py          # ingest -> clean -> model -> load to Neon
  4. cd dashboard && npm run dev                   # http://localhost:3000
NEXT
