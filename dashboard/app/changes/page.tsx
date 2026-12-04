// Tab 3: what changed. Unusual hours for the selected advertiser and dates, each with an
// explanation written by Gemini from query results and checked by Cohere before it was stored.
// Everything here was made by the pipeline (explain.py); this page only reads it.
import Shell, { Kpi, NoDatabase } from "@/components/Shell";
import { hasDatabase } from "@/lib/db";
import { getAdvertisers, getChanges, getDays, getLastLoad, getStatus, parseFilters,
         type ChangeEvent, type Flag } from "@/lib/data";
import { fmtDate, fmtInt, fmtNum, fmtPct } from "@/lib/format";

export const instant = false;

type Search = { advertiser?: string; from?: string; to?: string };

const METRIC: Record<string, string> = { ctr: "CTR", impressions: "Impressions", spend: "Spend", cpm: "CPM",
                                         win_rate: "Win rate" };

function fmtValue(metric: string, v: number) {
  if (metric === "ctr" || metric === "win_rate") return fmtPct(v, 3);
  if (metric === "impressions") return fmtInt(v);
  return fmtNum(v, 1);
}

/** "z = -14.4" means nothing to a client (review): say how unusual it is in words. */
function unusual(z: number) {
  const a = Math.abs(z);
  return a >= 10 ? "extremely unusual" : a >= 5 ? "very unusual" : "unusual";
}

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
const hours = (e: ChangeEvent) => e.hour === e.end_hour ? hh(e.hour) : `${hh(e.hour)}–${String(e.end_hour).padStart(2, "0")}:59`;

function Flags({ flags }: { flags: Flag[] }) {
  return (
    <table>
      <thead><tr><th>Hour</th><th>Metric</th><th>This hour</th><th>Usual at this hour</th><th>Change</th>
        <th>Clicks / impressions this hour</th><th>How unusual</th></tr></thead>
      <tbody>
        {flags.map((f, i) => (
          <tr key={i}>
            <td>{hh(f.hour)}</td>
            <td>{METRIC[f.metric] ?? f.metric}</td>
            <td>{fmtValue(f.metric, f.value)}</td>
            <td>{fmtValue(f.metric, f.baseline)}</td>
            <td className={f.change > 0 ? "up" : "down"}>{f.change > 0 ? "+" : ""}{Math.round(100 * f.change)}%</td>
            <td>{f.impressions == null ? "–" : `${fmtInt(f.clicks ?? 0)} / ${fmtInt(f.impressions)}`}</td>
            <td title={`z = ${fmtNum(f.z, 1)}: ${fmtNum(Math.abs(f.z), 1)} times the normal hour-to-hour variation`}>
              {unusual(f.z)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Event({ e }: { e: ChangeEvent }) {
  if (e.status === "data_gap") {
    // Review gap 3: no bids and no impressions = possibly missing logs, not a campaign event
    return (
      <article className="event gap">
        <div className="event-head">
          <b>Advertiser {e.advertiser_id}</b> · {fmtDate(e.report_date)} · {hours(e)}
          <span className="badge gapbadge">possible data gap</span>
        </div>
        <h3>{e.headline}</h3>
        {e.next_step && <p className="nextstep"><b>What to check:</b> {e.next_step}</p>}
        {e.drivers && <ul>{e.drivers.map((d, i) => <li key={i}>{d}</li>)}</ul>}
        <details><summary>Show the numbers</summary><Flags flags={e.flags} /></details>
        <p className="credit">Found by a rule, not by AI: an hour with no bids and no impressions is treated as possibly missing data.</p>
      </article>
    );
  }
  const held = e.status !== "pass";
  return (
    <article className={held ? "event withheld" : "event"}>
      <div className="event-head">
        <b>Advertiser {e.advertiser_id}</b> · {fmtDate(e.report_date)} · {hours(e)}
        {e.spend_affected != null && e.spend_affected > 0 &&
          <span className="badge">spend affected ≈ {fmtInt(e.spend_affected)}</span>}
        {held
          ? <span className="badge held">explanation withheld</span>
          : e.confidence && <span className={`badge ${e.confidence}`}>{e.confidence} confidence</span>}
      </div>
      {held ? (
        <p className="note">The AI explanation did not pass the fact check, so it is not shown. {e.note}</p>
      ) : (
        <>
          <h3>{e.headline}</h3>
          {e.next_step && <p className="nextstep"><b>What to check:</b> {e.next_step}</p>}
          {e.drivers && <ul>{e.drivers.map((d, i) => <li key={i}>{d}</li>)}</ul>}
        </>
      )}
      <details>
        <summary>Show the numbers</summary>
        <Flags flags={e.flags} />
      </details>
      {e.sql && e.sql.length > 0 && (
        <details>
          <summary>Show the SQL behind this ({e.sql.length} queries)</summary>
          {e.sql.map((s, i) => <pre key={i}>{s}</pre>)}
        </details>
      )}
      {!held && (
        <p className="credit">
          Written by {e.provider === "groq" ? "Groq (the backup model, because Gemini was unavailable)" : e.provider} from
          the query results above · checked number by number by Cohere
        </p>
      )}
    </article>
  );
}

export default async function Changes({ searchParams }: { searchParams: Promise<Search> }) {
  if (!hasDatabase) return <NoDatabase />;
  const [sp, advertisers, days, lastLoad, status] = await Promise.all([
    searchParams, getAdvertisers(), getDays(), getLastLoad(), getStatus()]);
  const filters = parseFilters(sp, advertisers, days);
  const { events, waiting, ready } = await getChanges(filters);
  const shell = { advertisers, days, filters, lastLoad, status };
  const passed = events.filter((e) => e.status === "pass").length;
  const gaps = events.filter((e) => e.status === "data_gap").length;

  return (
    <Shell tab="changes" {...shell}>
      <p className="note">
        Each hour is compared with the same hour on that advertiser&apos;s other days. It is flagged when it is
        far from usual (|z| ≥ 3) and the change is at least 25%; a CTR change also needs at least 10 clicks.
        Neighbouring flagged hours are one event. An hour with no bids and no impressions is shown as a possible
        data gap, not explained.
        Explanations are written by AI from database query results only, and shown only if a second AI
        confirms every number and claim.
      </p>
      <details className="legend">
        <summary>How to read this page</summary>
        <ul>
          <li><b>How unusual</b>: compared with the same hour on this advertiser&apos;s other days. <i>Unusual</i> happens by
            chance about 3 times in 1,000 hours; <i>very unusual</i> and <i>extremely unusual</i> are far rarer
            (hover for the exact z-score).</li>
          <li><b>Confidence</b>: <i>high</i> = a big change seen in several numbers; <i>medium</i> = seen in one metric
            only; <i>low</i> = little volume in those hours, so read with care.</li>
          <li><b>Spend affected</b>: how far spend moved from its usual level in those hours (dataset units). Cards are
            sorted by it, biggest first.</li>
          <li><b>Possible data gap</b>: no bids and no impressions in hours that normally have ads, so probably missing
            logs. Not explained by AI.</li>
        </ul>
      </details>
      {!ready ? (
        <p className="warn">No anomalies yet. Run <code>python pipeline/src/pipeline/anomalies.py</code> and
          then <code>python pipeline/src/pipeline/explain.py</code>.</p>
      ) : (
        <>
          <section className="kpis">
            <Kpi label="Explained" value={fmtInt(passed)} note="unusual moments with an AI explanation that passed the fact check" />
            <Kpi label="Possible data gaps" value={fmtInt(gaps)} note="no bids and no impressions: check the logs before acting" />
            <Kpi label="Withheld" value={fmtInt(events.length - passed - gaps)} note="the AI explanation failed the fact check twice, so it is not shown" />
            <Kpi label="Waiting" value={fmtInt(waiting)} note="unusual hours not explained yet: a few are explained each hour to stay within free AI limits" />
          </section>
          {events.length === 0
            ? <p className="warn">Nothing unusual explained for this advertiser and these dates.</p>
            : <div className="events">{events.map((e) => <Event key={`${e.advertiser_id}-${e.report_date}-${e.hour}`} e={e} />)}</div>}
        </>
      )}
    </Shell>
  );
}