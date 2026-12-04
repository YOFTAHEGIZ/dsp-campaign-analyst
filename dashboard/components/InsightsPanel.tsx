"use client";
// Takeaways for the selected advertiser and dates. Stored ones show at once; otherwise one click
// writes them (AI from SQL results, fact-checked by a second AI), and they are stored for everyone.
import { useState } from "react";
import type { InsightsRow } from "@/lib/insights";

const ICON = { good: "▲", watch: "●", info: "■" } as const;

export default function InsightsPanel({ initial, advertiser, from, to, ready, label }: {
  initial: InsightsRow | null; advertiser: number | null; from: string; to: string; ready: boolean; label: string;
}) {
  const [row, setRow] = useState<InsightsRow | null>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function write(force: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/insights", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ advertiser: advertiser == null ? undefined : String(advertiser), from, to, force }) });
      const data = await res.json();
      if (res.ok) setRow(data); else setError(data.error ?? `Error ${res.status}`);
    } catch {
      setError("Could not reach the server.");
    }
    setBusy(false);
  }

  return (
    <section className="card insights">
      <div className="insights-head">
        <h2>Insights: {label}</h2>
        {ready && row && <button type="button" onClick={() => write(true)} disabled={busy}>{busy ? "Writing…" : "Write again"}</button>}
      </div>
      {!ready && <p className="note">AI insights are not set up (keys missing).</p>}
      {ready && !row && (
        <p className="note">
          <button type="button" className="primary" onClick={() => write(false)} disabled={busy}>
            {busy ? "Writing and fact-checking… (10–30 s)" : "Write insights"}
          </button>{" "}
          3–5 takeaways from 7 SQL queries on this selection, checked number by number before they are shown.
        </p>
      )}
      {error && <p className="warn">{error}</p>}
      {row?.status === "pass" && row.items && (
        <p className="insight-legend"><span style={{ color: "#2f9e44" }}>▲</span> going well ·{" "}
          <span style={{ color: "var(--orange)" }}>●</span> needs attention ·{" "}
          <span style={{ color: "var(--blue)" }}>■</span> worth knowing</p>
      )}
      {row?.status === "pass" && row.items && (
        <ul className="insight-list">
          {row.items.map((x, i) => (
            <li key={i} className={x.kind}><span className="mark">{ICON[x.kind]}</span><b>{x.title}</b> {x.detail}</li>
          ))}
        </ul>
      )}
      {row && row.status !== "pass" && (
        <p className="note"><span className="badge held">withheld</span> {row.note}</p>
      )}
      {row?.sql && row.sql.length > 0 && (
        <details>
          <summary>Show the SQL behind this ({row.sql.length} queries)</summary>
          {row.sql.map((s, i) => <pre key={i}>{s}</pre>)}
        </details>
      )}
      {row?.status === "pass" && (
        <p className="credit">Written by {row.provider} from the query results only · checked by Cohere · {row.created_at.slice(0, 16).replace("T", " ")} UTC</p>
      )}
    </section>
  );
}