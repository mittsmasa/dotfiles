#!/usr/bin/env bash
# skill の読み込みを促す hook（concise-jp、test-quality、separation-of-concerns）と、
# 読み込みを記録する skill-loaded-marker のテスト。hook に入力を渡し、止めたか・促したかを見る。
#
# 走らせ方: bash ~/.claude/scripts/skill-reminders.test.sh
# 終了コード: 失敗が 1 つでもあれば 1、全 pass で 0。
set -uo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
WORK=$(mktemp -d)
RUN="skilltest$$"
trap 'rm -rf "$WORK" /tmp/claude-*"$RUN"* "${TMPDIR:-/tmp}"/claude-soc-"$RUN"*' EXIT
PASS=0
FAIL=0
N=0

# chezmoi のソースでは executable_ が付き、適用後は付かない
script() { if [ -f "$DIR/executable_$1.sh" ]; then echo "$DIR/executable_$1.sh"; else echo "$DIR/$1.sh"; fi; }

# hook は 1 セッションに一度しか反応しないので、ケースごとにセッションを変える
new_session() { N=$((N+1)); SID="$RUN-$N"; TRANSCRIPT="$WORK/none.jsonl"; }

# feed <hook> <hook に渡す引数> <イベント固有の JSON>
feed() {
  jq -nc --arg s "$SID" --arg t "$TRANSCRIPT" --arg c "$WORK" --argjson e "$3" \
    '{session_id: $s, transcript_path: $t, cwd: $c} + $e' | bash "$(script "$1")" $2
}
bash_call() { jq -nc --arg c "$1" '{tool_name: "Bash", tool_input: {command: $c}}'; }
write_call() { jq -nc --arg p "$1" --arg c "$2" '{tool_name: "Write", tool_input: {file_path: $p, content: $c}}'; }

# expect <反応|無反応> <説明> <hook の出力>
expect() {
  local got="無反応"
  [ -n "$3" ] && got="反応"
  if [ "$got" = "$1" ]; then PASS=$((PASS+1)); echo "  ok: $2"
  else FAIL=$((FAIL+1)); echo "  FAIL: $2（期待 $1、実際 $got）"; fi
}

echo "# 日本語の本文" > "$WORK/ja.md"
echo "english body" > "$WORK/en.md"
echo '{"body":"日本語"}' > "$WORK/ja.json"

echo "gh api での投稿（--gh-api あり）"
while IFS='|' read -r want desc cmd; do
  new_session
  expect "$want" "$desc" "$(feed concise-jp-reminder --gh-api "$(bash_call "$cmd")")"
done <<'CASES'
反応|本文を直に書く|gh api repos/a/b/pulls -f title=x -f body="日本語"
反応|-F でファイルを渡す|gh api repos/a/b/issues/1/comments -F body=@ja.md
反応|--input で JSON を渡す|gh api -X POST repos/a/b/pulls/1/reviews --input ja.json
反応|cat で展開する|gh api repos/a/b/pulls/1 -X PATCH -f body="$(cat ja.md)"
反応|レビューの行コメント|gh api repos/a/b/pulls/1/reviews -f 'comments[][body]=日本語'
反応|gh pr も従来どおり|gh pr create --body "日本語"
無反応|英語のファイル|gh api repos/a/b/pulls -F body=@en.md
無反応|読み取り|gh api repos/a/b/pulls/1 --jq '"本文: " + .body'
無反応|PR と Issue 以外|gh api repos/a/b/releases -f body="日本語"
CASES

echo "手元の PC の呼び方（引数なし）"
new_session
expect 無反応 "gh api は対象にしない" "$(feed concise-jp-reminder "" "$(bash_call 'gh api repos/a/b/pulls -f body="日本語"')")"
new_session
expect 反応 "gh pr は止める" "$(feed concise-jp-reminder "" "$(bash_call 'gh pr create --body "日本語"')")"
expect 無反応 "二度目は止めない" "$(feed concise-jp-reminder "" "$(bash_call 'gh pr create --body "日本語"')")"

echo "skill を読み込んだあと"
# <hook>|<skill>|<書くファイル>
for row in "concise-jp-reminder|concise-japanese-writing|a.md" "test-quality-reminder|testable-design|a.test.ts" "separation-of-concerns-reminder|testable-design|a.ts"; do
  IFS='|' read -r hook skill file <<<"$row"
  call=$(write_call "/work/$file" "日本語")
  new_session
  expect 反応 "$hook: 未読み込み" "$(feed "$hook" "" "$call")"
  new_session
  feed skill-loaded-marker "" '{"tool_name":"Skill","tool_input":{"skill":"cloud-kit:grilling"}}'
  expect 反応 "$hook: 別の skill だけ読み込み済み" "$(feed "$hook" "" "$call")"
  new_session
  feed skill-loaded-marker "" "{\"tool_name\":\"Skill\",\"tool_input\":{\"skill\":\"cloud-kit:$skill\"}}"
  expect 無反応 "$hook: Skill ツールで読み込み済み" "$(feed "$hook" "" "$call")"
  new_session
  feed skill-loaded-marker "" "{\"hook_event_name\":\"UserPromptExpansion\",\"command_name\":\"cloud-kit:$skill\"}"
  expect 無反応 "$hook: スラッシュコマンドで読み込み済み" "$(feed "$hook" "" "$call")"
  new_session
  TRANSCRIPT="$WORK/$skill.jsonl"
  echo "{\"name\":\"Skill\",\"input\":{\"skill\":\"$skill\"}}" > "$TRANSCRIPT"
  expect 無反応 "$hook: transcript に記録がある" "$(feed "$hook" "" "$call")"
done

echo
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
