// Tab 5: health (review step 5: monitoring). Is the pipeline running, is the data complete,
// and is the AI behaving? Only counts and rates are shown: no prompts, no model output, no secrets.
import Shell, { Kpi, NoDatabase } from "@/components/Shell";
import { Line } from "@/components/charts";
import { hasDatabase } from "@/lib/db";
import { getAdvertisers, getDays, getLastLoad, getStatus, parseFilters } from "@/lib/data";
import { getDataHealth, getEvals, getModelHealth, getRuns, type EvalRun } from "@/lib/health";
import { fmtDate, fmtInt, fmtPct } from "@/lib/format";

export const instant = false;

type Search = { advertiser?: string; from?: string; to?: string };

const pct = (v: number | null) => (v == null ? "–" : fmtPct(v, 0));
const secs = (ms: number | null) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const duration = (s: number | null) => (s == null ? "still running" : s < 60 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);

const SUITE: Record<string, string> = { ask: "Ask the data tests", judge_rules: "Judge rule tests",
                                         judge_agreement: "Judge agrees with me" };

function EvalKpi({ label, run, what }: { label: string; run?: EvalRun; what: string }) {
  if (!run) return <Kpi label={label} value="–" note={`not run yet: ${what}`} />;
  return <Kpi label={label} value={pct(run.total ? run.passed / run.total : null)}
              note={`${run.passed} of ${run.total} · ${run.run_at.slice(0, 10)}` +
                    (run.retried ? ` · ${run.retried} re-run after a service error` : "") + ` · ${what}`} />;
}

export default async function Health({ searchParams }: { searchParams: Promise<Search> }) {
  if (!hasDatabase) return <NoDatabase />;
  const [sp, advertisers, days, lastLoad, status, runInfo, model, evals] = await Promise.all([
    searchParams, getAdvertisers(), getDays(), getLastLoad(), getStatus(), getRuns(), getModelHealth(), getEvals()]);
  const filters = parseFilters(sp, advertisers, days);
  const data = await getDataHealth(filters);
  const shell = { advertisers, days, filters, lastLoad, status };

  const { runs, lastChecks } = runInfo;
  const last = runs[0];
  const lastOk = runs.find((r) => r.status === "ok");
  const failed = runs.filter((r) => r.status === "failed").length;
  const notPassed = lastChecks.filter((c) => c.status !== "PASS" && c.status !== "INFO");
  const gapDays = data.filter((d) => d.zero_hours > 0).length;
  const incomplete = data.filter((d) => !d.bids_complete).length;
  const t = model.total;

  return (
    <Shell tab="health" {...shell}>
      <p className="note">
        Is the data safe to use, and is the AI behaving? The pipeline logs every run (start, end, rows, checks,
        error) and every AI call (which model, how long, whether the fact check passed). This page only shows
        counts and rates from those logs.
      </p>

      <h2>Data health</h2>
      {!runInfo.ready ? (
        <p className="warn">No run log yet. Run <code>python pipeline/src/pipeline/tick.py</code> once: it creates
          the <code>pipeline_runs</code> table.</p>
      ) : (
        <section className="kpis">
          <Kpi label="Last run" value={last ? (last.status === "ok" ? "OK" : last.status === "failed" ? "Failed" : "Running") : "–"}
               note={last ? `${last.started} UTC · ${last.hours ?? ""}` : "no runs logged yet"} />
          <Kpi label="Last successful load" value={lastOk ? lastOk.started.slice(5) : "–"}
               note={lastOk ? `UTC · ${fmtInt(lastOk.rows_loaded ?? 0)} rows sent to Neon` : "no successful run in the log"} />
          <Kpi label="Failed runs" value={`${failed} of ${runs.length}`} note="in the last 20 runs" />
          <Kpi label="Checks not passed" value={fmtInt(notPassed.length)}
               note={notPassed.length ? notPassed.map((c) => c.check).join(", ") : "every data quality check in the last run passed"} />
        </section>
      )}
      <section className="kpis">
        <Kpi label="Days with empty hours" value={`${gapDays} of ${data.length}`}
             note="hours with zero impressions: possibly missing logs" />
        <Kpi label="Days with incomplete bids" value={`${incomplete} of ${data.length}`}
             note="bids missing for part of the day: win rate is hidden for these days" />
        <Kpi label="Paid above bid" value={fmtInt(data.reduce((s, d) => s + d.paid_above_bid, 0))}
             note="wins where the price paid was higher than our bid: should be 0" />
        <Kpi label="Paid below floor" value={fmtInt(data.reduce((s, d) => s + d.paid_below_floor, 0))}
             note="wins where the price paid was under the floor price: should be 0" />
      </section>

      <h3 className="small">Rows per log per day</h3>
      <table>
        <thead><tr><th>Day</th><th>Bids</th><th>Impressions</th><th>Clicks</th><th>Conversions</th>
          <th>Hours with no impressions</th><th>Bids complete?</th></tr></thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.date}>
              <td>{fmtDate(d.date)}</td>
              <td>{fmtInt(d.bids)}</td>
              <td>{fmtInt(d.impressions)}</td>
              <td>{fmtInt(d.clicks)}</td>
              <td>{fmtInt(d.conversions)}</td>
              <td className={d.zero_hours ? "down" : ""}>{d.zero_hours}</td>
              <td className={d.bids_complete ? "" : "down"}>{d.bids_complete ? "yes" : "no"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {runs.length > 0 && (
        <details className="legend">
          <summary>Recent pipeline runs ({runs.length})</summary>
          <table>
            <thead><tr><th>Started (UTC)</th><th>Kind</th><th>Data hours</th><th>Took</th><th>Rows loaded</th>
              <th>Checks failed</th><th>Result</th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td>{r.started}</td><td>{r.kind}</td><td>{r.hours ?? "–"}</td><td>{duration(r.seconds)}</td>
                  <td>{r.rows_loaded == null ? "–" : fmtInt(r.rows_loaded)}</td><td>{r.checks_failed ?? "–"}</td>
                  <td className={r.status === "failed" ? "down" : ""} title={r.error ?? ""}>
                    {r.status}{r.error ? `: ${r.error.slice(0, 80)}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {lastChecks.length > 0 && (
            <>
              <h3 className="small">Data quality checks in the last run</h3>
              <table>
                <thead><tr><th>Check</th><th>Value</th><th>Result</th></tr></thead>
                <tbody>
                  {lastChecks.map((c) => (
                    <tr key={c.check}><td>{c.check}</td><td>{fmtInt(c.value)}</td>
                      <td className={c.status === "FAIL" ? "down" : ""}>{c.status}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </details>
      )}

      <h2>Evaluation results</h2>
      <p className="note">
        How we know the AI can be trusted. The test suites are run by hand (they use the free AI quotas) and saved with
        <code> scripts/save_eval_results.py</code>; the withheld rate comes straight from the AI call log.
      </p>
      <section className="kpis">
        <EvalKpi label="Ask the data tests" run={evals.latest.ask}
                 what="questions with a known answer, questions it must refuse, and unsafe requests (Promptfoo)" />
        <EvalKpi label="Judge rule tests" run={evals.latest.judge_rules}
                 what="the fact checker must fail broken answers ($, &quot;our campaign&quot;, mixed bases) and pass correct ones" />
        <EvalKpi label="Judge agrees with me" run={evals.latest.judge_agreement}
                 what={evals.latest.judge_agreement?.kappa != null
                   ? `answers I labelled by hand; Cohen's kappa ${evals.latest.judge_agreement.kappa.toFixed(2)}` +
                     (evals.latest.judge_agreement.planted
                       ? `; planted mistakes caught ${evals.latest.judge_agreement.planted_caught} of ${evals.latest.judge_agreement.planted}` : "")
                   : "answers I labelled by hand, compared with the judge's verdicts"} />
        <Kpi label="Withheld" value={t ? pct(t.withheld) : "–"}
             note="AI answers that failed the fact check twice in the last 30 days, so never shown" />
      </section>
      {evals.history.length > 0 && (
        <details className="legend">
          <summary>Every evaluation run ({evals.history.length})</summary>
          <table>
            <thead><tr><th>Run (UTC)</th><th>Suite</th><th>Passed</th><th>Rate</th><th>Failed tests</th></tr></thead>
            <tbody>
              {evals.history.map((h, i) => (
                <tr key={i}><td>{h.run_at}</td><td>{SUITE[h.suite] ?? h.suite}</td><td>{h.passed} of {h.total}</td>
                  <td>{pct(h.total ? h.passed / h.total : null)}</td>
                  <td>{h.failed.length ? h.failed.slice(0, 5).join("; ") : "–"}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      <h2>Model health</h2>
      {!model.ready || !t ? (
        <p className="warn">No AI calls logged in the last 30 days.</p>
      ) : (
        <>
          <section className="kpis">
            <Kpi label="Passed first time" value={pct(t.first_try_pass)}
                 note="AI answers that passed the fact check on the first try" />
            <Kpi label="Withheld" value={pct(t.withheld)} note="failed the fact check twice, so never shown" />
            <Kpi label="Backup model used" value={pct(t.fallback)} note="Gemini was busy or failing, so Groq answered" />
            <Kpi label="Writing time" value={secs(t.median_ms)} note={`typical; slowest 10% take over ${secs(t.p90_ms)}`} />
            <Kpi label="Failed calls" value={fmtInt(t.errors)} note={`${fmtInt(t.answers)} answers in 30 days`} />
          </section>
          {model.days.length > 1 && (
            <>
              <h3 className="small">Passed first time, by day</h3>
              <Line labels={model.days.map((d) => d.day.slice(5))} values={model.days.map((d) => d.first_try_pass)}
                    format={(v) => fmtPct(v, 0)} showEvery={Math.ceil(model.days.length / 10)} />
            </>
          )}
          <details className="legend">
            <summary>By day</summary>
            <table>
              <thead><tr><th>Day</th><th>Answers</th><th>Passed first time</th><th>Withheld</th><th>Backup model</th>
                <th>Typical time</th><th>Failed calls</th></tr></thead>
              <tbody>
                {model.days.map((d) => (
                  <tr key={d.day}><td>{d.day}</td><td>{fmtInt(d.answers)}</td><td>{pct(d.first_try_pass)}</td>
                    <td>{pct(d.withheld)}</td><td>{pct(d.fallback)}</td><td>{secs(d.median_ms)}</td><td>{d.errors}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="note">Prompt versions in this period: {t.versions}.</p>
          </details>
        </>
      )}
    </Shell>
  );
}