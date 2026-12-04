"""The code checks that run before the AI judge (review gaps 1 and 2). No API calls."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "pipeline"))
import llm  # noqa: E402

BAD = {
    "Daily spend was around $130-153k.": "currency",
    "Spend was 1,220 dollars.": "currency",
    "Our campaign's CTR of 0.072% beats advertiser 1458 at 0.060%.": "our campaign",
    "We paid 78.3, which is 29.2% of the average bid price of 272.9.": "mixed denominators",
    "Advertiser 3386 spent 297.3 at 06:00, up up 202% against 98.5 usually.": "clumsy wording",
    "Advertiser 1458 saw spend change by up 57% at 18:00.": "clumsy wording",
    "Impressions dropped by -100.0 percent.": "clumsy wording",
    "Advertiser 3427 reached a CTR in percent of 0.126 at 11:00.": "clumsy wording",
}
GOOD = [
    "Daily spend was 130,512.3 on 9 June (dataset units).",
    "Across all five campaigns the CTR was 0.072%; 3358 had the highest at 0.083%.",
    "In the auctions we won we paid 78.3 on average against an average bid of 268.2, so 29.2% of what we bid.",
    "We paid 78.3, which is 29.2% of the average winning bid of 268.2.",
    "Advertiser 1458 pays about 23% of its bid, advertiser 3358 pays 39.7%.",
    "Advertiser 3476 showed no ads at 11:00 on 12 June, down 100% from about 20,549 usually.",
    "Advertiser 3386 spent 297.3 at 06:00 on 8 June, up 202% against 98.5 usually.",
    "Spend fell by 27% to 1,082.8.",
]


def test_bad_answers_fail_the_code_checks():
    for text, kind in BAD.items():
        problems = llm.rule_problems(text)
        assert any(kind in p for p in problems), (text, problems)


def test_good_answers_pass_the_code_checks():
    for text in GOOD:
        assert llm.rule_problems(text) == [], text