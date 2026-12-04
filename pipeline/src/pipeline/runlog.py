"""
Log every pipeline run (review: "Log every pipeline run: start and end time, rows read and written
per step, checks passed or failed, and the error if it failed").

    run = runlog.Run("tick", "06 Jun 10:00")   # writes a 'running' row in Neon
    run.step("load", rows=12_345)               # time since the last step is recorded
    run.checks(results)                          # data quality checks: name, value, status
    run.finish("ok")  /  run.finish("failed", error)

Goes to the Neon table pipeline_runs, which powers the Health tab. If Neon can't be reached
(often the very reason a run failed), the run is written to data/processed/pipeline_runs.jsonl
instead, so nothing is lost. Logging never breaks the pipeline, and never stores secrets: the
error is cleaned of anything that looks like a connection string or key.
"""
import json
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(PROJECT_ROOT / ".env")
DATABASE_URL = os.getenv("NEON_DATABASE_URL")
FALLBACK = PROJECT_ROOT / "data" / "processed" / "pipeline_runs.jsonl"

TABLE = """CREATE TABLE IF NOT EXISTS pipeline_runs (
    id BIGSERIAL PRIMARY KEY,
    kind TEXT NOT NULL,                 -- tick | catch-up | rebuild
    hours TEXT,                         -- which data hours this run processed
    started_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ,
    status TEXT NOT NULL,               -- running | ok | failed
    steps JSONB,                        -- [{step, rows, seconds}]
    checks JSONB,                       -- [{check, value, status}]
    checks_failed INTEGER,
    error TEXT
)"""

SECRET = re.compile(r"(postgres(?:ql)?://\S+|AIza\S+|AQ\.\S+|gsk_\S+|(?i:api[_-]?key)\S*)")


def clean_error(text):
    """No secrets in the log: connection strings and keys are replaced."""
    return SECRET.sub("[hidden]", str(text))[:1000] if text else None


class Run:
    def __init__(self, kind, hours=None):
        self.kind, self.hours = kind, hours
        self.started = datetime.now(timezone.utc)
        self._last = time.time()
        self.steps, self.check_results, self.id = [], [], None
        try:
            with psycopg.connect(DATABASE_URL, connect_timeout=15) as con:
                con.execute(TABLE)
                self.id = con.execute(
                    "INSERT INTO pipeline_runs (kind, hours, started_at, status) VALUES (%s, %s, %s, 'running') "
                    "RETURNING id", (kind, hours, self.started)).fetchone()[0]
        except Exception:
            self.id = None                      # Neon down: finish() writes the local file

    def step(self, name, rows=None):
        now = time.time()
        self.steps.append({"step": name, "rows": rows, "seconds": round(now - self._last, 1)})
        self._last = now

    def checks(self, results):
        self.check_results = [{"check": r["check"], "value": float(r["value"]), "status": r["status"]}
                              for r in results]

    def finish(self, status, error=None):
        finished = datetime.now(timezone.utc)
        failed = sum(1 for c in self.check_results if c["status"] == "FAIL")
        row = {"kind": self.kind, "hours": self.hours, "started_at": self.started.isoformat(),
               "finished_at": finished.isoformat(), "status": status, "steps": self.steps,
               "checks": self.check_results, "checks_failed": failed, "error": clean_error(error)}
        try:
            with psycopg.connect(DATABASE_URL, connect_timeout=15) as con:
                con.execute(TABLE)
                if self.id is None:
                    con.execute(
                        "INSERT INTO pipeline_runs (kind, hours, started_at, finished_at, status, steps, checks, "
                        "checks_failed, error) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                        (self.kind, self.hours, self.started, finished, status, json.dumps(self.steps),
                         json.dumps(self.check_results), failed, row["error"]))
                else:
                    con.execute(
                        "UPDATE pipeline_runs SET finished_at = %s, status = %s, steps = %s, checks = %s, "
                        "checks_failed = %s, error = %s WHERE id = %s",
                        (finished, status, json.dumps(self.steps), json.dumps(self.check_results), failed,
                         row["error"], self.id))
        except Exception:
            FALLBACK.parent.mkdir(parents=True, exist_ok=True)
            with FALLBACK.open("a") as f:
                f.write(json.dumps(row) + "\n")