"""Promptfoo provider that tests the JUDGE (Cohere) directly, not the agent.

Each test gives the judge a QUESTION, the DATA and an ANSWER, and expects pass or fail.
Run from evals/ with .venv active:   npx promptfoo@latest eval -c judge_rules.yaml
"""
import json
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline" / "src" / "pipeline"))
import llm  # noqa: E402


def call_api(prompt, options, context):
    v = context["vars"]
    data = json.loads(v["data"]) if isinstance(v["data"], str) else v["data"]
    try:
        verdict = llm.judge(v["question"], data, v["answer"], run_id=uuid.uuid4(), purpose="judge_eval")
    except llm.LLMError as e:
        return {"error": str(e)}
    return {"output": json.dumps(verdict)}