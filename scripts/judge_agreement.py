"""How often does the judge (Cohere) agree with a human? (week 3)

Run from the project root, with .venv active.

  1. Export answers the judge has checked, plus a few with a planted mistake:
         python scripts/judge_agreement.py --export 15 --seed-errors 5
     -> evals/judge_labels.csv (20 rows). Planted mistakes: a correct answer with one number
        changed, judged again by Cohere. They make sure the sample has answers that SHOULD fail.

  2. Open the CSV (Numbers, Excel or VS Code). For each row, read QUESTION, DATA and ANSWER and
     write pass or fail in the my_label column, WITHOUT looking at judge_verdict first.
     pass = every number and claim in the answer is supported by DATA.

  3. Score it:
         python scripts/judge_agreement.py --score
     -> agreement rate, the 2x2 table, Cohen's kappa, written to evals/judge_agreement.md
        and saved to Neon (table eval_results) for the dashboard's Health tab
"""
import argparse
import csv
import json
import re
import sys
import uuid
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline" / "src" / "pipeline"))
import llm  # noqa: E402

CSV = ROOT / "evals" / "judge_labels.csv"
REPORT = ROOT / "evals" / "judge_agreement.md"
FIELDS = ["id", "source", "purpose", "question", "data", "answer", "judge_verdict", "judge_reason", "my_label", "my_note"]


def split_prompt(prompt):
    """The judge prompt holds QUESTION/TASK, DATA and ANSWER: take them apart."""
    body = prompt.split("[user]\n", 1)[-1]
    parts = re.split(r"\n\n(?=DATA:|ANSWER:)", body)
    out = {"question": "", "data": "", "answer": ""}
    for p in parts:
        if p.startswith("DATA:"):
            out["data"] = p[len("DATA:"):].strip()
        elif p.startswith("ANSWER:"):
            out["answer"] = p[len("ANSWER:"):].strip()
        else:
            out["question"] = re.sub(r"^(QUESTION|TASK the answer was written for):\s*", "", p.strip())
    return out


def plant_mistake(answer):
    """Change the first number in the answer to a clearly wrong one (x 1.37)."""
    m = re.search(r"\d[\d,]*(?:\.\d+)?", answer)
    if not m:
        return None
    raw = m.group(0).replace(",", "")
    wrong = float(raw) * 1.37
    decimals = len(raw.split(".")[1]) if "." in raw else 0
    text = f"{wrong:,.{decimals}f}"
    return answer[:m.start()] + text + answer[m.end():]


def export(n, seeds):
    with psycopg.connect(llm.OWNER_URL, connect_timeout=30) as con:
        rows = con.execute("""
            SELECT DISTINCT ON (run_id) id, purpose, prompt, verdict, reason
            FROM llm_calls
            WHERE step = 'judge' AND verdict IS NOT NULL AND purpose IN ('ask', 'what_changed', 'insights')
            ORDER BY run_id, attempt DESC, id DESC""").fetchall()
    rows = sorted(rows, key=lambda r: -r[0])[:n]
    out = []
    for id_, purpose, prompt, verdict, reason in rows:
        p = split_prompt(prompt)
        out.append({"id": id_, "source": "real", "purpose": purpose, **p,
                    "judge_verdict": verdict, "judge_reason": reason, "my_label": "", "my_note": ""})
    planted = 0
    for r in [r for r in out if r["judge_verdict"] == "pass"]:
        if planted >= seeds:
            break
        wrong = plant_mistake(r["answer"])
        if not wrong:
            continue
        try:
            data = json.loads(r["data"]) if r["data"].startswith(("[", "{")) else r["data"]
        except json.JSONDecodeError:
            data = r["data"]
        v = llm.judge(r["question"], {"data": data}, wrong, run_id=uuid.uuid4(), purpose="judge_eval")
        out.append({"id": f"{r['id']}-planted", "source": "planted mistake", "purpose": r["purpose"],
                    "question": r["question"], "data": r["data"], "answer": wrong,
                    "judge_verdict": v["verdict"], "judge_reason": v["reason"], "my_label": "", "my_note": ""})
        planted += 1
    out.sort(key=lambda r: str(r["id"]))             # mix real and planted rows
    CSV.parent.mkdir(exist_ok=True)
    with CSV.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for r in out:
            w.writerow({**r, "data": r["data"][:3000]})
    print(f"Wrote {CSV.relative_to(ROOT)}: {len(out)} rows ({planted} with a planted mistake).")
    print("Now fill in my_label (pass / fail) for every row, then run:  python scripts/judge_agreement.py --score")


def score():
    rows = list(csv.DictReader(CSV.open()))
    done = [r for r in rows if r["my_label"].strip().lower() in ("pass", "fail")]
    if not done:
        raise SystemExit(f"No labels yet: write pass or fail in the my_label column of {CSV.name}")
    me = [r["my_label"].strip().lower() for r in done]
    judge = [r["judge_verdict"].strip().lower() for r in done]
    n = len(done)
    both_pass = sum(a == "pass" and b == "pass" for a, b in zip(me, judge))
    both_fail = sum(a == "fail" and b == "fail" for a, b in zip(me, judge))
    judge_pass_me_fail = sum(a == "fail" and b == "pass" for a, b in zip(me, judge))   # judge let a wrong answer through
    judge_fail_me_pass = sum(a == "pass" and b == "fail" for a, b in zip(me, judge))   # judge blocked a right answer
    agree = (both_pass + both_fail) / n
    p_me, p_judge = me.count("pass") / n, judge.count("pass") / n
    chance = p_me * p_judge + (1 - p_me) * (1 - p_judge)
    kappa = (agree - chance) / (1 - chance) if chance < 1 else 1.0
    planted = [r for r in done if r["source"] == "planted mistake"]
    caught = sum(r["judge_verdict"] == "fail" for r in planted)

    lines = [
        "# Judge agreement: Cohere vs my labels", "",
        f"{n} answers labelled by hand. The judge agreed with me on **{both_pass + both_fail} of {n} ({agree:.0%})**.", "",
        "| | I said pass | I said fail |", "|---|---|---|",
        f"| **Judge said pass** | {both_pass} | {judge_pass_me_fail} (wrong answer let through) |",
        f"| **Judge said fail** | {judge_fail_me_pass} (right answer blocked) | {both_fail} |", "",
        f"Cohen's kappa: **{kappa:.2f}** (agreement beyond chance; above 0.6 is good, above 0.8 very good).", "",
        f"Planted mistakes caught by the judge: **{caught} of {len(planted)}**.", "",
        "The costly error is the top-right cell: a wrong number shown to the reader. "
        "The bottom-left cell only costs a withheld answer.",
    ]
    disagreements = [r for r, a, b in zip(done, me, judge) if a != b]
    if disagreements:
        lines += ["", "## Where we disagreed", ""]
        for r in disagreements:
            lines.append(f"- **{r['id']}** ({r['source']}): judge {r['judge_verdict']}, me {r['my_label']}. "
                         f"{r['answer'][:160]} *Judge: {r['judge_reason'][:160]}* {r['my_note']}")
    REPORT.write_text("\n".join(lines) + "\n")
    print("\n".join(lines))
    print(f"\nSaved {REPORT.relative_to(ROOT)}")
    # Week 4: the agreement rate goes on the dashboard's Health tab
    try:
        from save_eval_results import save
        save("judge_agreement", both_pass + both_fail, n,
             {"kappa": round(kappa, 2), "planted": len(planted), "planted_caught": caught,
              "wrong_let_through": judge_pass_me_fail, "right_blocked": judge_fail_me_pass})
    except Exception as error:      # the report file is already saved; Neon is a bonus
        print(f"(Could not save to Neon: {type(error).__name__}. The report file is saved.)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Measure how often the judge agrees with you")
    ap.add_argument("--export", type=int, metavar="N", help="export the N most recent judged answers")
    ap.add_argument("--seed-errors", type=int, default=5, help="answers to copy with one planted mistake")
    ap.add_argument("--score", action="store_true", help="score your labels")
    a = ap.parse_args()
    if a.export:
        export(a.export, a.seed_errors)
    elif a.score:
        score()
    else:
        ap.print_help()