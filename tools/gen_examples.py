"""
단어 목록(data/words.json)에 대해 예문을 자동 생성해 data/examples.json에 추가합니다.

사용법 (본인 컴퓨터에서 실행):
  export ANTHROPIC_API_KEY=...          # 본인 API 키
  pip install anthropic
  python tools/gen_examples.py --levels 1 2 --limit 500

- 이미 예문이 있는 단어는 건너뜁니다.
- 결과는 배치마다 저장되므로 중간에 멈춰도 이어서 실행할 수 있습니다.
- 모델이 낸 빈칸 형태(t)가 문장(s)에 실제로 없으면 버리고 다시 요청합니다.
"""
import argparse
import json
import os
import re
import time

import anthropic

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
WORDS_PATH = os.path.join(APP, "data", "words.json")
EX_PATH = os.path.join(APP, "data", "examples.json")
MODEL = "claude-haiku-5-5"

SYSTEM = """당신은 한국어 교재 편집자입니다. 주어진 표준국어대사전 단어마다 자연스러운 한국어 예문을 하나씩 만드세요.
규칙:
- 일상적이고 자연스러운 문장, 20~40자 정도, 평서문(해요체)으로 쓰세요.
- 문장 안에 단어가 그대로 들어가야 합니다. 동사·형용사는 활용형(예: 가꿔요, 갈았어요)으로 쓰고, 그 활용형을 t에 그대로 적으세요.
- t 는 반드시 s 안에 글자 그대로 들어 있어야 합니다.
- 뜻(g)에 맞게 쓰세요. 비속어·차별·폭력적 내용은 쓰지 마세요.
- 출력은 JSON 배열만 출력하세요. 다른 설명 금지.
형식: [{"k": "단어|품사", "s": "문장", "t": "빈칸 형태"}, ...]"""


def load_json(path, default):
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    return default


def save_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def parse_json_array(text):
    m = re.search(r"\[.*\]", text, re.S)
    return json.loads(m.group(0)) if m else []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--levels", type=int, nargs="+", default=[1])
    ap.add_argument("--limit", type=int, default=200, help="이번 실행에서 만들 최대 단어 수")
    ap.add_argument("--batch", type=int, default=40)
    args = ap.parse_args()

    words = load_json(WORDS_PATH, [])
    examples = load_json(EX_PATH, [])
    have = {e["k"] for e in examples}

    todo = [w for w in words if w["lv"] in args.levels and f'{w["w"]}|{w["h"]}|{w["p"]}' not in have]
    todo = todo[: args.limit]
    print(f"생성 대상 {len(todo)}개")

    client = anthropic.Anthropic()
    for start in range(0, len(todo), args.batch):
        chunk = todo[start : start + args.batch]
        items = [{"k": f'{w["w"]}|{w["h"]}|{w["p"]}', "w": w["w"], "p": w["p"], "g": w["g"]} for w in chunk]
        want = {it["k"] for it in items}
        got = {}
        for attempt in range(3):
            try:
                resp = client.messages.create(
                    model=MODEL,
                    max_tokens=4000,
                    system=SYSTEM,
                    messages=[{"role": "user", "content": json.dumps(items, ensure_ascii=False)}],
                )
                rows = parse_json_array(resp.content[0].text)
            except Exception as e:  # 네트워크·파싱 오류는 재시도
                print("재시도:", e)
                time.sleep(3)
                continue
            for r in rows:
                k, s, t = r.get("k"), r.get("s", ""), r.get("t", "")
                if k in want and t and t in s and k not in got:
                    got[k] = {"k": k, "s": s, "t": t}
            if len(got) == len(want):
                break
        examples.extend(got.values())
        save_json(EX_PATH, examples)
        print(f"{start + len(chunk)}/{len(todo)} 처리, 누적 예문 {len(examples)}개, 실패 {len(want) - len(got)}개")


if __name__ == "__main__":
    main()
