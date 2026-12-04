"""Save evaluation results to Neon, so the dashboard's Health tab shows them (week 4 brief, focus 4:
"Promptfoo pass rate, judge agreement rate, and how often answers were withheld, read from your logs").

Run from the project root, with .venv active, after a Promptfoo run that wrote a results file:

    cd evals && npx promptfoo@latest eval -o results_ask.json && cd ..
    python scripts/save_eval_results.py evals/results_ask.json --suite ask

    cd evals && npx promptfoo@latest eval -c judge_rules.yaml -o results_judge_rules.json && cd ..
    python scripts/save_eval_results.py evals/results_judge_rules.json --suite judge_rules

Judge agreement is saved by  python scripts/judge_agreement.py --score  (it calls save() below).
The withheld rate needs no step: the Health tab reads it straight from llm_calls.

Stored per run: suite, time, passed, total, and the names of the failed tests (never prompts, answers or keys).
"""
import argparse
import json
import os
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")

TABLE = """CREATE TABLE IF NOT EXISTS eval_results (
    id BIGSERIAL PRIMARY KEY,
    suite TEXT NOT NULL,                -- ask | judge_rules | judge_agreement
    run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    passed INTEGER NOT NULL,            -- tests passed (judge_agreement: answers where the judge agreed with me)
    total INTEGER NOT NULL,
    details JSONB                       -- failed test names; for judge_agreement: kappa, planted mistakes caught
)"""


def save(suite, passed, total, details=None):
    url = os.getenv("NEON_DATABASE_URL")
    if not url:
        raise SystemExit("NEON_DATABASE_URL is not set in .env")
    with psycopg.connect(url, connect_timeout=20) as con:
        con.execute(TABLE)
        con.execute("INSERT INTO eval_results (suite, passed, total, details) VALUES (%s, %s, %s, %s)",
                    (suite, passed, total, json.dumps(details or {})))
    print(f"Saved to Neon: {suite} {passed}/{total} ({passed / total:.0%}). It shows on the dashboard's Health tab.")


def read_promptfoo(path):
    """Promptfoo's -o JSON: {"results": {"results": [{"success": bool, "testCase": {...}, ...}], "stats": {...}}}."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    block = data.get("results", data)
    rows = block.get("results", []) if isinstance(block, dict) else block
    if not rows:
        raise SystemExit(f"No test results in {path}. Did the Promptfoo run finish?")
    name = lambda r: (r.get("testCase") or {}).get("description") or json.dumps(r.get("vars", {}))[:120]
    passed = sum(1 for r in rows if r.get("success"))
    failed = [name(r) for r in rows if not r.get("success")]
    return passed, len(rows), {"failed": failed[:30]}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Save a Promptfoo results file to Neon for the Health tab")
    ap.add_argument("results", help="the JSON file written by  promptfoo eval -o <file>")
    ap.add_argument("--suite", required=True, choices=["ask", "judge_rules"])
    a = ap.parse_args()
    passed, total, details = read_promptfoo(a.results)
    for f in details["failed"]:
        print("  failed:", f)
    save(a.suite, passed, total, details)