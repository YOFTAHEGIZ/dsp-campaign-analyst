// Health tab (review step 5: monitoring). Two questions, answered from tables the pipeline
// already writes:
//   Data health:  did the pipeline run, did its checks pass, is the data complete?
//                 (pipeline_runs, load_log, daily_campaign, daily_auction, hourly_pacing)
//   Model health: is the AI behaving? (llm_calls: judge pass rate, withheld rate, fallback rate, speed)
// Never selects prompt or output text: no raw prompts on a public page. Run errors are cleaned
// of connection strings and keys before they are stored (runlog.py), and cleaned again here.
import { query } from "./db";
import { bidCompleteness, type Filters } from "./data";

export type Run = {
  id: number; kind: string; hours: string | null; started: string; seconds: number | null;
  status: string; rows_loaded: number | null; checks_failed: number | null; error: string | null;
};
export type Check = { check: string; value: number; status: string };
export type DayHealth = {
  date: string; bids: number; impressions: number; clicks: number; conversions: number;
  zero_hours: number; paid_above_bid: number; paid_below_floor: number; bids_complete: boolean;
};
export type ModelDay = {
  day: string; answers: number; first_try_pass: number | null; withheld: number | null;
  fallback: number | null; errors: number; median_ms: number | null;
};
export type ModelTotals = ModelDay & { p90_ms: number | null; versions: string };

const SECRET = /(postgres(?:ql)?:\/\/\S+|AIza\S+|AQ\.\S+|gsk_\S+|api[_-]?key\S*)/gi;
const clean = (s: string | null) => (s ? s.replace(SECRET, "[hidden]").slice(0, 300) : null);
const num = (v: unknown) => (v == null ? null : Number(v));

export async function getRuns(): Promise<{ runs: Run[]; lastChecks: Check[]; ready: boolean }> {
  try {
    const rows = await query<Record<string, unknown>>(
      `SELECT id, kind, hours, to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS started,
              EXTRACT(EPOCH FROM finished_at - started_at) AS seconds, status, checks_failed, error,
              (SELECT SUM((s->>'rows')::bigint) FROM jsonb_array_elements(steps) s
                WHERE s->>'step' = 'load to Neon') AS rows_loaded,
              checks
       FROM pipeline_runs ORDER BY started_at DESC LIMIT 20`);
    const runs = rows.map((r) => ({
      id: Number(r.id), kind: String(r.kind), hours: (r.hours as string) ?? null, started: String(r.started),
      seconds: num(r.seconds), status: String(r.status), rows_loaded: num(r.rows_loaded),
      checks_failed: num(r.checks_failed), error: clean(r.error as string | null),
    }));
    const withChecks = rows.find((r) => Array.isArray(r.checks) && (r.checks as unknown[]).length);
    const lastChecks = ((withChecks?.checks as Check[]) ?? []).map((c) => ({ ...c, value: Number(c.value) }));
    return { runs, lastChecks, ready: true };
  } catch {
    return { runs: [], lastChecks: [], ready: false }; // pipeline_runs does not exist yet
  }
}

/** Rows per log per day, plus the completeness signals the review asked for. */
export async function getDataHealth(f: Filters): Promise<DayHealth[]> {
  const params: unknown[] = [f.from, f.to];
  let adv = "";
  if (f.advertiser != null) { params.push(String(f.advertiser)); adv = " AND advertiser_id::text = $3"; }
  const w = `report_date BETWEEN $1 AND $2${adv}`;
  const rows = await query<Record<string, string>>(
    `WITH c AS (SELECT report_date, SUM(impressions) AS impressions, SUM(clicks) AS clicks,
                       SUM(conversions) AS conversions
                FROM daily_campaign WHERE ${w} GROUP BY 1),
          a AS (SELECT report_date, SUM(bids) AS bids, SUM(wins) AS wins, SUM(paid_above_bid) AS paid_above_bid,
                       SUM(paid_below_floor) AS paid_below_floor
                FROM daily_auction WHERE ${w} GROUP BY 1),
          h AS (SELECT report_date, COUNT(*) FILTER (WHERE impressions = 0) AS zero_hours
                FROM (SELECT report_date, hour, SUM(impressions) AS impressions
                      FROM hourly_pacing WHERE ${w} GROUP BY 1, 2) x GROUP BY 1)
     SELECT COALESCE(c.report_date, a.report_date)::text AS date,
            COALESCE(a.bids, 0) AS bids, COALESCE(a.wins, 0) AS wins, COALESCE(c.impressions, 0) AS impressions,
            COALESCE(c.clicks, 0) AS clicks, COALESCE(c.conversions, 0) AS conversions,
            COALESCE(h.zero_hours, 24) AS zero_hours,
            COALESCE(a.paid_above_bid, 0) AS paid_above_bid, COALESCE(a.paid_below_floor, 0) AS paid_below_floor
     FROM c FULL JOIN a ON a.report_date = c.report_date
     LEFT JOIN h ON h.report_date = COALESCE(c.report_date, a.report_date)
     ORDER BY 1`, params);
  const days = rows.map((r) => ({ date: r.date, bids: Number(r.bids), wins: Number(r.wins) }));
  const check = bidCompleteness(days);
  return rows.map((r) => ({
    date: r.date, bids: Number(r.bids), impressions: Number(r.impressions), clicks: Number(r.clicks),
    conversions: Number(r.conversions), zero_hours: Number(r.zero_hours),
    paid_above_bid: Number(r.paid_above_bid), paid_below_floor: Number(r.paid_below_floor),
    bids_complete: !check.incomplete.includes(r.date),
  }));
}

// One "answer" = one run_id with a generate step (an explanation, an insights panel or an Ask answer).
//   first_try_pass: share of answers whose first attempt passed every judge check
//   withheld:       share of answers where no attempt passed (not shown to the user)
//   fallback:       share of generate calls that were not answered by Gemini (Groq took over)
//   errors:         model calls that failed (network, rate limit, bad JSON)
const MODEL_SQL = (group: string) => `
  WITH attempts AS (
    SELECT run_id, attempt, bool_and(verdict = 'pass') AS passed
    FROM llm_calls WHERE step = 'judge' AND verdict IS NOT NULL AND created_at > now() - interval '30 days'
    GROUP BY 1, 2),
  answers AS (
    SELECT run_id, bool_or(passed) FILTER (WHERE attempt = 1) AS first_pass, bool_or(passed) AS any_pass
    FROM attempts GROUP BY 1),
  gen AS (
    SELECT * FROM llm_calls WHERE step = 'generate' AND created_at > now() - interval '30 days'),
  per_answer AS (                          -- rates per answer, so a retried answer counts once
    SELECT ${group} AS day, COUNT(*) AS answers,
           AVG(CASE WHEN a.first_pass THEN 1.0 ELSE 0 END) FILTER (WHERE a.run_id IS NOT NULL) AS first_try_pass,
           AVG(CASE WHEN a.any_pass THEN 0 ELSE 1.0 END) FILTER (WHERE a.run_id IS NOT NULL) AS withheld
    FROM (SELECT run_id, MIN(created_at) AS created_at FROM gen GROUP BY 1) g
    LEFT JOIN answers a ON a.run_id = g.run_id GROUP BY 1),
  per_call AS (                            -- rates per model call
    SELECT ${group} AS day,
           AVG(CASE WHEN g.provider <> 'gemini' THEN 1.0 ELSE 0 END) FILTER (WHERE g.error IS NULL) AS fallback,
           COUNT(*) FILTER (WHERE g.error IS NOT NULL) AS errors,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY g.latency_ms) FILTER (WHERE g.error IS NULL) AS median_ms,
           percentile_cont(0.9) WITHIN GROUP (ORDER BY g.latency_ms) FILTER (WHERE g.error IS NULL) AS p90_ms,
           string_agg(DISTINCT COALESCE(g.prompt_version, 'before versions'), ', ') AS versions
    FROM gen g GROUP BY 1)
  SELECT * FROM per_answer JOIN per_call USING (day) ORDER BY day`;

export async function getModelHealth(): Promise<{ days: ModelDay[]; total: ModelTotals | null; ready: boolean }> {
  const toRow = (r: Record<string, unknown>) => ({
    day: String(r.day), answers: Number(r.answers), first_try_pass: num(r.first_try_pass), withheld: num(r.withheld),
    fallback: num(r.fallback), errors: Number(r.errors), median_ms: num(r.median_ms), p90_ms: num(r.p90_ms),
    versions: String(r.versions ?? ""),
  });
  try {
    const [days, total] = await Promise.all([
      query<Record<string, unknown>>(MODEL_SQL("to_char(g.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")),
      query<Record<string, unknown>>(MODEL_SQL("'last 30 days'::text")),
    ]);
    const t = total[0] && Number(total[0].answers) > 0 ? toRow(total[0]) : null;
    return { days: days.map(toRow), total: t, ready: true };
  } catch {
    return { days: [], total: null, ready: false }; // llm_calls does not exist yet
  }
}

// ---- Evaluation results (week 4): Promptfoo suites and judge agreement, saved by the eval scripts ----

export type EvalRun = {
  suite: string; run_at: string; passed: number; total: number;
  failed: string[]; kappa: number | null; planted: number | null; planted_caught: number | null;
  retried: number | null;
};

export async function getEvals(): Promise<{ latest: Record<string, EvalRun>; history: EvalRun[]; ready: boolean }> {
  try {
    const rows = await query<Record<string, unknown>>(
      `SELECT suite, to_char(run_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS run_at, passed, total, details
       FROM eval_results ORDER BY run_at DESC LIMIT 30`);
    const history = rows.map((r) => {
      const d = (r.details ?? {}) as Record<string, unknown>;
      return {
        suite: String(r.suite), run_at: String(r.run_at), passed: Number(r.passed), total: Number(r.total),
        failed: Array.isArray(d.failed) ? (d.failed as string[]).map(String) : [],
        kappa: num(d.kappa), planted: num(d.planted), planted_caught: num(d.planted_caught), retried: num(d.retried),
      };
    });
    const latest: Record<string, EvalRun> = {};
    for (const h of history) if (!latest[h.suite]) latest[h.suite] = h;   // newest first
    return { latest, history, ready: true };
  } catch {
    return { latest: {}, history: [], ready: false }; // eval_results does not exist yet
  }
}