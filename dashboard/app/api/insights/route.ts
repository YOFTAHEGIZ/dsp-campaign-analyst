// POST /api/insights {advertiser, from, to, force?} -> judged takeaways for that selection (see lib/insights.ts).
import { NextResponse } from "next/server";
import { aiReady, allowVisitor } from "@/lib/ai";
import { getAdvertisers, getDays, parseFilters } from "@/lib/data";
import { getInsights, writeInsights } from "@/lib/insights";

export const maxDuration = 60;

export async function POST(req: Request) {
  if (!aiReady) return NextResponse.json({ error: "AI is not set up (keys missing)." }, { status: 503 });
  let body: { advertiser?: string; from?: string; to?: string; force?: boolean } = {};
  try { body = await req.json(); } catch { /* empty body: defaults */ }
  const [advertisers, days] = await Promise.all([getAdvertisers(), getDays()]);
  // parseFilters only accepts known advertisers and dates, so nothing else reaches the SQL
  const f = parseFilters({ advertiser: body.advertiser ?? undefined, from: body.from, to: body.to }, advertisers, days);
  if (!body.force) {
    const stored = await getInsights(f);
    if (stored) return NextResponse.json(stored);
  }
  const visitor = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (!allowVisitor(visitor)) return NextResponse.json({ error: "Limit reached, please wait a few minutes." }, { status: 429 });
  const name = f.advertiser == null ? "all five campaigns combined" : `advertiser ${f.advertiser}`;
  const label = `${name}, ${f.from} to ${f.to}`;
  return NextResponse.json(await writeInsights(f, label));
}