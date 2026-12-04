// Tab 6: metric definitions (week 4 brief, focus 3). One page defining CTR, clicks, conversions, CPA,
// win rate and price units, with the choices made and why. Every definition shows its value for the
// current selection, computed exactly as on the other tabs, so the page and the numbers can't drift apart.
import Shell, { NoData, NoDatabase } from "@/components/Shell";
import { hasDatabase } from "@/lib/db";
import { bidCompleteness, cpa, getAdvertisers, getDaily, getDays, getLastLoad, getStatus, MIN_CONVERSIONS,
         parseFilters } from "@/lib/data";
import { fmtInt, fmtNum, fmtPct, ratio } from "@/lib/format";

export const instant = false;

type Search = { advertiser?: string; from?: string; to?: string };

type Metric = { name: string; value: string; what: string; formula: string; choice: string; why: string };

function Card({ m }: { m: Metric }) {
  return (
    <article className="metric">
      <div className="metric-head">
        <h3>{m.name}</h3>
        <span className="metric-value" title="for the current selection">{m.value}</span>
      </div>
      <p>{m.what}</p>
      <dl>
        <dt>Formula</dt><dd><code>{m.formula}</code></dd>
        <dt>Our choice</dt><dd>{m.choice}</dd>
        <dt>Why</dt><dd>{m.why}</dd>
      </dl>
    </article>
  );
}

export default async function Metrics({ searchParams }: { searchParams: Promise<Search> }) {
  if (!hasDatabase) return <NoDatabase />;
  const [sp, advertisers, days, lastLoad, status] = await Promise.all([
    searchParams, getAdvertisers(), getDays(), getLastLoad(), getStatus()]);
  const filters = parseFilters(sp, advertisers, days);
  const daily = await getDaily(filters);
  const shell = { advertisers, days, filters, lastLoad, status };
  if (!daily.length) return <Shell tab="metrics" {...shell}><NoData /></Shell>;

  // The same sums as the Performance tab
  const t = daily.reduce((a, d) => ({
    impressions: a.impressions + d.impressions, clicks: a.clicks + d.clicks, clicked: a.clicked + d.clicked,
    conversions: a.conversions + d.conversions, post_click: a.post_click + d.post_click, cost: a.cost + d.cost,
  }), { impressions: 0, clicks: 0, clicked: 0, conversions: 0, post_click: 0, cost: 0 });
  const check = bidCompleteness(daily.map((d) => ({ date: d.date, bids: d.bids, wins: d.wins })));
  const kept = daily.filter((d) => check.complete.includes(d.date));
  const winRate = ratio(kept.reduce((a, d) => a + d.wins, 0), kept.reduce((a, d) => a + d.bids, 0));
  const selCpa = cpa(t.cost, t.conversions);

  const metrics: Metric[] = [
    {
      name: "Impressions", value: fmtInt(t.impressions),
      what: "An ad shown to someone. In iPinYou every impression is an auction we won, so impressions are also our wins.",
      formula: "COUNT(impression log rows), duplicates removed",
      choice: "Rows that appear twice in the log (same bid, user and time) are counted once.",
      why: "A duplicated log line is not a second ad. Only 6 rows were removed, but counting them would inflate every rate.",
    },
    {
      name: "Clicks", value: fmtInt(t.clicks),
      what: "Every click event in the click log.",
      formula: "COUNT(click log rows)",
      choice: "Each click is linked to the impression it came from (same bid and user, the latest impression before the " +
        "click). It counts on the day the ad was shown, not the day of the click. The 104 clicks with no matching " +
        "impression are kept in this count, on their own date.",
      why: "Counting on the impression day keeps a day's clicks next to the ads and spend that caused them. A bid ID " +
        "is not unique in the logs, so a plain join on it could attach a click to the wrong impression or to two at once.",
    },
    {
      name: "CTR (click-through rate)", value: fmtPct(ratio(t.clicked, t.impressions), 3),
      what: "The share of impressions that were clicked.",
      formula: "clicked impressions ÷ impressions",
      choice: `An impression clicked twice counts once (${fmtInt(t.clicked)} clicked impressions vs ${fmtInt(t.clicks)} ` +
        "click events). Shown with a 95% interval (Wilson). A change in CTR is only flagged on What changed with at " +
        "least 10 clicks.",
      why: "Dividing all clicks by impressions can count one ad twice and, in theory, go above 100%. A share of " +
        "impressions cannot. The interval shows how much of a CTR difference could be chance: with CTR near 0.1%, a " +
        "few clicks move it a lot.",
    },
    {
      name: "Conversions", value: fmtInt(t.conversions),
      what: "Every conversion event in the conversion log (for example a purchase or sign-up on the advertiser's site).",
      formula: "COUNT(conversion log rows)",
      choice: "One definition everywhere: conversion events, linked to their impression like clicks and counted on the " +
        `impression day. Split into post-click (the ad was clicked first: ${fmtInt(t.post_click)}) and post-view (shown, ` +
        "not clicked).",
      why: "Earlier versions mixed conversion events and converted impressions on different tabs, so the same number " +
        "had two values. Events match how an advertiser counts sales.",
    },
    {
      name: "CPA (cost per acquisition)", value: selCpa == null ? "not shown" : fmtNum(selCpa),
      what: "Spend per conversion.",
      formula: "spend ÷ conversions",
      choice: `Only shown with at least ${MIN_CONVERSIONS} conversions in the selection; otherwise "not shown" ` +
        `(this selection has ${fmtInt(t.conversions)}).`,
      why: "With 3 conversions, one more or one fewer changes CPA by a third. Below 10, it is noise, not a cost.",
    },
    {
      name: "Win rate", value: winRate == null ? "not shown" : fmtPct(winRate, 1),
      what: "The share of auctions we bid in that we won.",
      formula: "wins (impressions) ÷ bids, over days whose bid log is complete",
      choice: "A day is left out when it has far fewer bids per win than usual (below 70% of the median day): the bid " +
        "log is probably incomplete. Hourly win rate is not used for alerts. Win rate by floor price is compared " +
        "within each exchange.",
      why: "Bids and wins come from different logs. Daily bids fell from 11.9M (9 June) to 4.8M (12 June) while " +
        "impressions stayed flat, which pushed win rate from 13.9% to 34.8%: a logging gap, not better bidding. " +
        "Floors differ by exchange, so " +
        "mixing exchanges would show an exchange effect as a floor effect.",
    },
    {
      name: "Spend and price units", value: fmtInt(t.cost),
      what: "What was paid for the impressions, in iPinYou's own units.",
      formula: "spend = SUM(paying price) ÷ 1,000",
      choice: "Prices in the logs (bid, paying price, floor) are per 1,000 impressions, like a CPM, so one impression " +
        "costs its paying price ÷ 1,000. Spend is never shown with $ or any currency. Average bid and average price " +
        "paid are compared on won auctions only.",
      why: "The dataset does not say which currency or scale its prices use, so a $ sign would be invented. Comparing " +
        "the bid with the price paid only makes sense where both exist: the auctions we won.",
    },
    {
      name: "CPM and CPC", value: `${fmtNum(ratio(1000 * t.cost, t.impressions))} · ${fmtNum(ratio(t.cost, t.clicked))}`,
      what: "CPM: spend per 1,000 impressions. CPC: spend per clicked impression.",
      formula: "CPM = spend × 1,000 ÷ impressions · CPC = spend ÷ clicked impressions",
      choice: "Same units as spend. CPC uses clicked impressions, to match CTR.",
      why: "CPM compares the price of reach; CPC the price of attention. Using the same click count as CTR keeps " +
        "the three consistent: CPM = CTR × CPC × 1,000.",
    },
  ];

  return (
    <Shell tab="metrics" {...shell}>
      <p className="note">
        How every number on this dashboard is defined, the choice behind it and why. The value on each card is for the
        current selection, computed exactly as on the other tabs.
      </p>
      <section className="rules">
        <h2>Rules for every metric</h2>
        <ul>
          <li><b>Rates are ratios of sums.</b> CTR for a week is all clicked impressions ÷ all impressions, never the
            average of seven daily CTRs (a quiet day would count as much as a busy one).</li>
          <li><b>Clicks and conversions count on the day the ad was shown</b>, so they sit next to the spend that
            bought them.</li>
          <li><b>Hours are China time</b>, as in the iPinYou logs.</li>
          <li><b>Minimum volumes:</b> CPA needs {MIN_CONVERSIONS} conversions; a CTR change is only flagged with at least
            10 clicks; a floor band needs 1,000 bids to show a win rate.</li>
        </ul>
      </section>
      <section className="metrics">
        {metrics.map((m) => <Card key={m.name} m={m} />)}
      </section>
    </Shell>
  );
}