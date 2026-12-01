// Insights panel (week 3): 3 to 5 judged takeaways for the selected advertiser and dates.
//
//   7 fixed queries (run as ai_reader, all maths in SQL) -> Gemini writes the takeaways as JSON
//   from those results only (Groq if Gemini fails) -> Cohere checks every number -> one retry ->
//   stored in Neon (table insights) with the SQL, so the next visitor with the same selection
//   sees it instantly and no model is called again. When new data arrives (the watermark moves),
//   the stored takeaways no longer match and are written again on request.
import { query as ownerQuery } from "./db";
import { forModels, generateJson, judge, runSql, type QueryResult } from "./ai";
import type { Filters } from "./data";

export type Insight = { title: string; detail: string; kind: "good" | "watch" | "info" };
export type InsightsRow = {
  status: "pass" | "withheld"; items: Insight[] | null; note: string | null; sql: string[] | null;
  provider: string | null; created_at: string; data_version: string;
};

const TABLE = `CREATE TABLE IF NOT EXISTS insights (
  advertiser_key TEXT NOT NULL, date_from DATE NOT NULL, date_to DATE NOT NULL,
  data_version TEXT NOT NULL, status TEXT NOT NULL, items JSONB, note TEXT, facts JSONB, sql JSONB,
  provider TEXT, run_id UUID, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (advertiser_key, date_from, date_to))`;

const key = (f: Filters) => (f.advertiser == null ? "all" : String(f.advertiser));

/** How far the data goes: stored takeaways are only valid for the data they were written from. */
async function dataVersion() {
  try {
    const [r] = await ownerQuery<{ v: string }>(`SELECT processed_up_to::text AS v FROM pipeline_status WHERE id = 1`);
    return r?.v ?? "batch";
  } catch {
    return "batch";
  }
}

/** The stored takeaways for this selection, if they match the current data. */
export async function getInsights(f: Filters): Promise<InsightsRow | null> {
  try {
    const [row] = await ownerQuery<InsightsRow>(
      `SELECT status, items, note, sql, provider, created_at::text, data_version FROM insights
       WHERE advertiser_key = $1 AND date_from = $2 AND date_to = $3`, [key(f), f.from, f.to]);
    if (!row || row.data_version !== (await dataVersion())) return null;
    return row;
  } catch {
    return null;   // table not created yet
  }
}

function facts(f: Filters) {
  // values are checked before they get here (numbers and YYYY-MM-DD dates only)
  const days = `report_date::date BETWEEN '${f.from}' AND '${f.to}'`;
  const one = f.advertiser == null ? "" : ` AND advertiser_id::int = ${Number(f.advertiser)}`;
  const kpis = `SUM(impressions) AS impressions, SUM(clicked_impressions) AS clicked_impressions,
    ROUND(100.0 * SUM(clicked_impressions) / NULLIF(SUM(impressions), 0), 3) AS ctr_pct,
    ROUND(SUM(total_cost), 1) AS spend, ROUND(1000 * SUM(total_cost) / NULLIF(SUM(impressions), 0), 1) AS cpm,
    ROUND(SUM(total_cost) / NULLIF(SUM(clicked_impressions), 0), 1) AS cpc,
    SUM(post_click_conversions) AS conversions,
    ROUND(SUM(total_cost) / NULLIF(SUM(converted_impressions), 0), 1) AS cpa`;
  return {
    selection_kpis: `SELECT ${kpis} FROM daily_campaign WHERE ${days}${one}`,
    advertisers_compared: `SELECT advertiser_id::int AS advertiser, ${kpis} FROM daily_campaign WHERE ${days}
      GROUP BY 1 ORDER BY ctr_pct DESC`,
    by_day: `SELECT report_date::date::text AS day, SUM(impressions) AS impressions,
      ROUND(100.0 * SUM(clicked_impressions) / NULLIF(SUM(impressions), 0), 3) AS ctr_pct,
      ROUND(SUM(total_cost), 1) AS spend FROM daily_campaign WHERE ${days}${one} GROUP BY 1 ORDER BY 1`,
    best_and_worst_hours: `WITH h AS (SELECT hour, SUM(impressions) AS impressions,
        ROUND(100.0 * SUM(clicked_impressions) / NULLIF(SUM(impressions), 0), 3) AS ctr_pct
        FROM hourly_pacing WHERE ${days}${one} GROUP BY hour HAVING SUM(impressions) >= 1000)
      (SELECT 'best' AS which, hour, impressions, ctr_pct FROM h ORDER BY ctr_pct DESC LIMIT 3)
      UNION ALL (SELECT 'worst', hour, impressions, ctr_pct FROM h ORDER BY ctr_pct ASC LIMIT 3)`,
    // gap 2: one basis. avg_paid is only compared with the average bid in the auctions we WON;
    // the average of ALL bids is not given to the model, so it can't be mixed in.
    auction: `SELECT SUM(bids) AS bids, SUM(wins) AS auctions_won,
      ROUND(100.0 * SUM(wins) FILTER (WHERE bids > 0) / NULLIF(SUM(bids), 0), 1) AS win_rate_pct,
      ROUND(1.0 * SUM(sum_bid_price_won) / NULLIF(SUM(wins), 0), 1) AS avg_bid_in_won_auctions,
      ROUND(1.0 * SUM(sum_paying_price) / NULLIF(SUM(wins), 0), 1) AS avg_paid_in_won_auctions,
      ROUND(100.0 * SUM(sum_paying_price) / NULLIF(SUM(sum_bid_price_won), 0), 1) AS paid_as_pct_of_bid_in_won_auctions
      FROM daily_auction WHERE ${days}${one}`,
    by_exchange: `SELECT ad_exchange, SUM(wins) AS auctions_won,
      ROUND(1.0 * SUM(sum_paying_price) / NULLIF(SUM(wins), 0), 1) AS avg_paid_in_won_auctions,
      ROUND(100.0 * SUM(sum_paying_price) / NULLIF(SUM(sum_bid_price_won), 0), 1) AS paid_as_pct_of_bid_in_won_auctions
      FROM daily_auction WHERE ${days}${one} GROUP BY 1 ORDER BY 2 DESC`,
    unusual_hours: `SELECT COUNT(*) AS flags, COUNT(DISTINCT (advertiser_id, report_date, hour)) AS unusual_hours
      FROM anomalies WHERE ${days}${one}`,
  };
}

const SCHEMA = {
  type: "object",
  properties: {
    insights: {
      type: "array", minItems: 3, maxItems: 5,
      items: {
        type: "object",
        properties: { title: { type: "string" }, detail: { type: "string" },
                      kind: { type: "string", enum: ["good", "watch", "info"] } },
        required: ["title", "detail", "kind"],
      },
    },
  },
  required: ["insights"],
};

const SYSTEM = `You are a careful advertising analyst writing for a busy campaign manager.
Use ONLY the numbers in DATA. Copy them exactly as given (you may round further or add thousands
separators); never calculate a new number. If DATA does not support a claim, leave it out; never guess causes.
Percentages: every column named ..._pct is ALREADY a percentage (ctr_pct 0.129 means 0.129%, 23.0 means 23%).
Write it with a % sign as it is; never multiply it by 100.
Money (spend, CPM, CPC, CPA, prices) is in iPinYou dataset units, NOT dollars: never use $ or any currency word.
One denominator per sentence: say what each percentage is a share of (e.g. "paid 23% of what it bid in the
auctions it won"), and never put it next to a number with a different base.
Numbers in DATA are already formatted: copy them as they are (8,573 / 946.4 / up 12%).
Answer with JSON only, matching SCHEMA.`;

function valid(o: unknown): Insight[] | null {
  const list = (o as { insights?: unknown })?.insights;
  if (!Array.isArray(list) || list.length < 3 || list.length > 5) return null;
  const ok = list.every((x) => x && typeof x.title === "string" && typeof x.detail === "string"
                               && ["good", "watch", "info"].includes(x.kind));
  return ok ? (list as Insight[]) : null;
}

/** Write, judge and store the takeaways for one selection. */
export async function writeInsights(f: Filters, label: string): Promise<InsightsRow> {
  const runId = crypto.randomUUID();
  const queries: QueryResult[] = [];
  const data: Record<string, unknown> = {};
  for (const [name, sql] of Object.entries(facts(f))) {
    try {
      const r = await runSql(sql.replace(/\s+/g, " ").trim());
      queries.push(r);
      data[name] = { columns: r.columns, rows: forModels({ columns: r.columns, rows: r.rows.slice(0, 20) }) };
    } catch {
      /* a table may be missing (e.g. no anomalies yet): the other facts are enough */
    }
  }
  const task = `Write 3 to 5 takeaways for the campaign manager about: ${label}.
Each takeaway: title (under 10 words), detail (one or two sentences with the numbers from DATA),
kind ("good" = going well, "watch" = needs attention, "info" = worth knowing).
${f.advertiser == null
  ? `The selection is ALL FIVE CAMPAIGNS COMBINED (a total, not a campaign of its own). Call it "all five campaigns";
never "our campaign", and never compare the total with one advertiser as if they were peers. Compare advertisers
with each other using advertisers_compared.`
  : `The selection is advertiser ${f.advertiser}; compare it with the other advertisers in advertisers_compared.`}
Cover, where DATA allows: overall CTR and cost compared with the other advertisers, the trend across the days,
the best and worst hours, what we pay compared with what we bid, and unusual hours if there are any.`;
  let prompt = `TASK:\n${task}\n\nDATA:\n${JSON.stringify(data)}\n\nSCHEMA:\n${JSON.stringify(SCHEMA)}`;

  let row: Omit<InsightsRow, "created_at" | "data_version"> = {
    status: "withheld", items: null, note: null, sql: queries.map((q) => q.sql), provider: null };
  for (const attempt of [1, 2]) {
    const log = { runId, attempt, purpose: "insights" };
    let items: Insight[] | null = null;
    try {
      const g = await generateJson(SYSTEM, prompt, SCHEMA, log);
      items = valid(g.output);
      row.provider = g.provider;
      if (!items) { row.note = "The model's answer did not have 3 to 5 takeaways in the right format."; continue; }
    } catch (e) {
      row.note = `No model could write the takeaways right now (${(e as Error).message.slice(0, 160)}).`;
      break;
    }
    try {
      const v = await judge(task, JSON.stringify(items), queries, log);
      if (v.verdict === "pass") { row = { ...row, status: "pass", items, note: null }; break; }
      row.note = `The takeaways did not pass the fact check: ${v.reason}`;
      prompt += `\n\nA fact checker rejected your previous answer: ${v.reason} ${v.problems.join("; ")}` +
                `\nWrite it again using only numbers that appear in DATA.`;
    } catch (e) {
      row.note = `The fact checker is unavailable (${(e as Error).message.slice(0, 120)}), so nothing is shown.`;
      break;
    }
  }

  const version = await dataVersion();
  try {
    await ownerQuery(TABLE);
    await ownerQuery(
      `INSERT INTO insights (advertiser_key, date_from, date_to, data_version, status, items, note, facts, sql, provider, run_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (advertiser_key, date_from, date_to) DO UPDATE SET data_version = EXCLUDED.data_version,
         status = EXCLUDED.status, items = EXCLUDED.items, note = EXCLUDED.note, facts = EXCLUDED.facts,
         sql = EXCLUDED.sql, provider = EXCLUDED.provider, run_id = EXCLUDED.run_id, created_at = now()`,
      [key(f), f.from, f.to, version, row.status, JSON.stringify(row.items), row.note, JSON.stringify(data),
       JSON.stringify(row.sql), row.provider, runId]);
  } catch { /* storing is a convenience: the panel still shows the result */ }
  return { ...row, created_at: new Date().toISOString(), data_version: version };
}