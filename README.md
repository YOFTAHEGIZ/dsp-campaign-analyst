# DSP Campaign Analyst

A campaign dashboard built on real ad-auction logs from the **iPinYou** dataset (5 advertisers, 6–12 June 2013).
It shows how the campaigns perform, what we pay in the auctions, what changed and why, and answers questions in
plain English. Every number the AI writes is checked against the data before anyone sees it.

**Live dashboard:** [dsp-campaign-analyst.vercel.app](https://dsp-campaign-analyst.vercel.app) · **Learning log:** [LEARNING_LOG.md](LEARNING_LOG.md)

## Quick start

```bash
git clone https://github.com/YOFTAHEGIZ/dsp-campaign-analyst.git
cd dsp-campaign-analyst
./setup.sh          # installs everything, creates .env files from the templates, runs the tests
```

Then fill in `.env` and `dashboard/.env.local`, put the data in `data/`, and:

```bash
source .venv/bin/activate
python pipeline/src/pipeline/run.py      # load the week into Neon
cd dashboard && npm run dev              # http://localhost:3000
```

Needs Python 3.11+ and Node 22+.

## What it does

| Tab | Shows |
|---|---|
| Performance & pacing | KPIs by day and hour, spend through the day, AI insights |
| Auction insights | Win rate, bid vs price paid, floor prices |
| What changed | Unusual hours, each with a fact-checked explanation |
| Ask the data | Plain-English questions answered from the data |
| Health | Pipeline runs, data checks, AI pass and withheld rates, test results |
| Definitions | How every metric is calculated, and why |

GitHub Actions sends a **weekly progress email** (Fridays 18:00 EAT). A daily campaign report, which sends an
alert instead when the pipeline or a check failed, is in progress.

## How it works

```
iPinYou logs ─► ingest ─► clean + checks ─► model (DuckDB) ─► Neon Postgres ─► Next.js dashboard (Vercel)
                                                     └─► unusual hours ─► AI explanations
```

- **Pipeline:** `run.py` loads the whole week; `scheduler.py` replays it hour by hour like live data. A failed
  data check stops the run, and every run is logged.
- **AI:** Gemini writes (Groq as backup), code rules and a second AI (Cohere) check every number, one retry,
  otherwise the answer is withheld. "Ask the data" runs its SQL with a read-only database role.

## Settings

Templates: `.env.example` (pipeline) and `dashboard/.env.example` (dashboard). Never commit the real files.

| Setting | What |
|---|---|
| `NEON_DATABASE_URL` | Neon connection (owner) |
| `AI_DATABASE_URL` | Read-only connection, made by `pipeline/sql/neon/ai_reader_role.sql` |
| `GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY`, `COHERE_API_KEY` | Free AI keys: Google AI Studio, Groq, Cohere |
| `RAW_DIR`, `BID_ADVERTISER_IDS` | Data folder; set `BID_ADVERTISER_IDS=1458` on a small laptop |

The emails use GitHub secrets (`EMAIL_*`, `NEON_DATABASE_URL`, the AI keys). On Vercel, set the root directory
to `dashboard` and add the dashboard settings.

**New Neon database:** run `schema.sql`, `ai_schema.sql`, then `ai_reader_role.sql` from `pipeline/sql/neon/`.

## Data

[iPinYou Season 2](https://figshare.com/articles/dataset/ipinyou_contest_dataset_season2/5732328) (~3.4 GB).
Put the `bid/imp/clk/conv.*.txt.bz2` files in `data/` without unzipping them. Never committed.

53.3M bids → 12.2M impressions → 9,978 clicks → 418 conversions. Prices are dataset units, not a currency.

## Key metric rules

- **CTR** = clicked impressions ÷ impressions. Clicks and conversions count on the day the ad was shown.
- **CPA** only with 10+ conversions. **Win rate** only on days with a complete bid log.
- Rates are ratios of sums. Full definitions: the **Definitions** tab.

## Tests

```bash
python -m pytest -q pipeline/tests scripts/tests     # no database needed; CI runs them on every push
```

AI evaluations (Promptfoo suites, judge agreement) are in `evals/` and `scripts/`; results show on the Health tab.

## Structure

```
pipeline/     ingest → clean → model → load, SQL models, tests
dashboard/    Next.js app
notebooks/    10 analysis notebooks (01–10, the data story is 10)
evals/        AI test suites
scripts/      emails and evaluation helpers
reports/      figures, findings, data story
```