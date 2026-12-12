#!/usr/bin/env bash
# plan-review-hook.test.sh
# plan-review-hook.sh のループ挙動を mock reviewer / applier で検証するテストドライバ。
#
# PLAN_REVIEW_REVIEWER_CMD と PLAN_REVIEW_APPLIER_CMD の差し替え点を使い、
# claude --print を呼ばずに end-to-end の round 進行を再現する。
#
# 走らせ方:
#   bash ~/.claude/scripts/plan-review-hook.test.sh
#
# 終了コード: 失敗が 1 つでもあれば 1、全 pass で 0。

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HOOK="$SCRIPT_DIR/plan-review-hook.sh"

if [[ ! -f "$HOOK" ]]; then
  echo "Hook script not found: $HOOK" >&2
  exit 1
fi

PASS=0
FAIL=0
FAIL_MSGS=()

assert_match() {
  local file="$1" pattern="$2" desc="$3"
  if grep -Eq "$pattern" "$file" 2>/dev/null; then
    PASS=$((PASS+1))
    echo "    ok: $desc"
  else
    FAIL=$((FAIL+1))
    FAIL_MSGS+=("$desc — pattern '$pattern' not in $file")
    echo "    FAIL: $desc"
    echo "         pattern: $pattern"
    echo "         file:    $file"
  fi
}

assert_no_match() {
  local file="$1" pattern="$2" desc="$3"
  if [[ -f "$file" ]] && grep -Eq "$pattern" "$file" 2>/dev/null; then
    FAIL=$((FAIL+1))
    FAIL_MSGS+=("$desc — pattern '$pattern' unexpectedly in $file")
    echo "    FAIL: $desc"
  else
    PASS=$((PASS+1))
    echo "    ok: $desc"
  fi
}

assert_file_exists() {
  if [[ -e "$1" ]]; then
    PASS=$((PASS+1))
    echo "    ok: $2"
  else
    FAIL=$((FAIL+1))
    FAIL_MSGS+=("$2 — file '$1' does not exist")
    echo "    FAIL: $2 (missing $1)"
  fi
}

assert_file_absent() {
  if [[ ! -e "$1" ]]; then
    PASS=$((PASS+1))
    echo "    ok: $2"
  else
    FAIL=$((FAIL+1))
    FAIL_MSGS+=("$2 — file '$1' unexpectedly exists")
    echo "    FAIL: $2 (file '$1' exists)"
  fi
}

assert_stdout_empty() {
  local ws="$1" desc="$2"
  if [[ ! -s "$ws/.hook-stdout" ]]; then
    PASS=$((PASS+1))
    echo "    ok: $desc"
  else
    FAIL=$((FAIL+1))
    FAIL_MSGS+=("$desc — stdout not empty: $(cat "$ws/.hook-stdout")")
    echo "    FAIL: $desc"
  fi
}

# stdout 全体が PostToolUse の hookSpecificOutput JSON で、additionalContext が pattern にマッチする
assert_context() {
  local ws="$1" pattern="$2" desc="$3"
  local out="$ws/.hook-stdout" ctx
  if jq -e '.hookSpecificOutput.hookEventName == "PostToolUse"' "$out" >/dev/null 2>&1 &&
     ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$out") &&
     grep -Eq "$pattern" <<<"$ctx"; then
    PASS=$((PASS+1))
    echo "    ok: $desc"
  else
    FAIL=$((FAIL+1))
    FAIL_MSGS+=("$desc — context pattern '$pattern' not in stdout: $(cat "$out" 2>/dev/null)")
    echo "    FAIL: $desc"
  fi
}

assert_count() {
  local file="$1" pattern="$2" expected="$3" desc="$4"
  local actual
  actual=$(grep -Ec "$pattern" "$file" 2>/dev/null || true)
  if [[ "$actual" == "$expected" ]]; then
    PASS=$((PASS+1))
    echo "    ok: $desc"
  else
    FAIL=$((FAIL+1))
    FAIL_MSGS+=("$desc — expected $expected matches of '$pattern' in $file, got $actual")
    echo "    FAIL: $desc (got $actual)"
  fi
}

# --- mock binaries ---

MOCKS_DIR=$(mktemp -d)
trap 'rm -rf "$MOCKS_DIR"' EXIT

cat > "$MOCKS_DIR/mock-reviewer.sh" <<'MOCK'
#!/usr/bin/env bash
# Mock claude as reviewer. Reads canned response from $MOCK_REVIEWER_DIR/<name>-<round>.json.
# Defaults to {"verdict":"pass","summary":"mock"} if absent.
NAME="${PLAN_REVIEW_REVIEWER_NAME:-unknown}"
ROUND="${PLAN_REVIEW_REVIEWER_ROUND:-0}"
DIR="${MOCK_REVIEWER_DIR:-/tmp/no-such-dir}"
F="$DIR/$NAME-$ROUND.json"
# MOCK_ARGS_DIR があれば、受け取った引数を 1 行 1 引数で残す（--add-dir と prompt の確認用）
if [[ -n "${MOCK_ARGS_DIR:-}" ]]; then
  printf '%s\n' "$@" > "$MOCK_ARGS_DIR/$NAME-$ROUND.args"
fi
if [[ -f "$F" ]]; then
  cat "$F"
else
  echo '{"verdict":"pass","summary":"mock default"}'
fi
exit 0
MOCK
chmod +x "$MOCKS_DIR/mock-reviewer.sh"

cat > "$MOCKS_DIR/mock-applier.sh" <<'MOCK'
#!/usr/bin/env bash
# Mock claude as applier. Acts on $PLAN per $MOCK_APPLIER_ACTION.
# Actions: noop | fail | escalate | edit
set -u
ACTION="${MOCK_APPLIER_ACTION:-noop}"
PLAN="${MOCK_PLAN_FILE:?MOCK_PLAN_FILE not set}"

sed_inplace() {
  if sed --version >/dev/null 2>&1; then
    sed -i "$@"
  else
    sed -i '' "$@"
  fi
}

case "$ACTION" in
  noop) ;;
  fail) exit 1 ;;
  escalate)
    sed_inplace 's/^- Approval Status: pending/- Approval Status: needs_human_review/' "$PLAN"
    ;;
  edit)
    echo "// applier edit pid=$$" >> "$PLAN"
    ;;
  *)
    echo "Unknown MOCK_APPLIER_ACTION: $ACTION" >&2
    exit 2
    ;;
esac
exit 0
MOCK
chmod +x "$MOCKS_DIR/mock-applier.sh"

# --- helpers ---

# mk_workspace [approval_status] [plan_status] [extra_body_line]
mk_workspace() {
  local approval="${1:-pending}" plan_status="${2:-draft}" extra="${3:-}"
  local dir
  dir=$(mktemp -d)
  mkdir -p "$dir/.workflow"
  cat > "$dir/.workflow/research.md" <<EOF
# Research
test research
EOF
  cat > "$dir/.workflow/plan.md" <<EOF
# Plan
## 目的
test plan body
$extra

- Review Status: pending
- Plan Status: $plan_status
- Approval Status: $approval
EOF
  echo "$dir"
}

# run_hook <ws> [plan_path]。hook の stdout は $ws/.hook-stdout に残す。
run_hook() {
  local ws="$1"
  local plan_path="${2:-$ws/.workflow/plan.md}"
  local input
  input=$(printf '{"tool_input":{"file_path":"%s"}}' "$plan_path")
  ( cd "$ws" && echo "$input" | bash "$HOOK" ) >"$ws/.hook-stdout" 2>/dev/null || true
}

# Each test exports the env vars before run_hook. unset between tests.
clear_env() {
  unset PLAN_REVIEW_HOOK_RUNNING
  unset PLAN_REVIEW_REVIEWER_CMD
  unset PLAN_REVIEW_APPLIER_CMD
  unset MOCK_REVIEWER_DIR
  unset MOCK_APPLIER_ACTION
  unset MOCK_PLAN_FILE
  unset MAX_REVIEW_ROUNDS
  unset MOCK_ARGS_DIR
  # 既存ケースは中間生成物 (peers.md 等) を assert するため掃除を無効化する。
  # 掃除そのものの検証は Case 7 で行う。
  export PLAN_REVIEW_KEEP_ARTIFACTS=1
}

# ---------------------------------------------------------------------------
# Case 1: All reviewers pass on round 1 → no applier, single round
# ---------------------------------------------------------------------------
echo "Case 1: all pass on round 1"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="noop"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match     "$WS/.workflow/plan.md" '^- Review Status: pass$'             "Status=pass"
assert_match     "$WS/.workflow/plan.md" 'round=1'                      "marker round=1"
assert_match     "$WS/.workflow/plan.md" '^- Plan Status: complete$'    "Plan Status=complete"
assert_match     "$WS/.workflow/plan.md" 'verdict=pass'                 "marker verdict=pass"
assert_file_exists "$WS/.workflow/review-round-1.md"                    "round 1 report exists"
assert_file_absent "$WS/.workflow/review-round-2.md"                    "round 2 report absent"
assert_context   "$WS" 'verdict=pass'                                   "context reports verdict=pass"
assert_context   "$WS" 'review-round-1\.md'                             "context has report path"
# 内容を変えずに再保存 → hash 一致でスキップ（書き戻し前後で hash がずれない）
run_hook "$WS"
assert_file_absent "$WS/.workflow/review-round-2.md"                    "unchanged re-save skipped"
assert_stdout_empty "$WS"                                               "unchanged re-save prints nothing"
assert_count     "$WS/.workflow/plan.md" '^$' 3                         "blank lines after first write-back"
# 本文を変えて再保存 → 2 回目の書き戻しでも空行が増えない
perl -pi -e 's/^test plan body$/test plan body v2/' "$WS/.workflow/plan.md"
run_hook "$WS"
assert_file_exists "$WS/.workflow/review-round-2.md"                    "changed re-save reviewed"
assert_count     "$WS/.workflow/plan.md" '^$' 3                         "blank lines not accumulated"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 2: Round 1 needs_revision → applier edits → round 2 pass (loop continues)
# ---------------------------------------------------------------------------
echo "Case 2: round 1 needs_revision → applier edit → round 2 pass"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
echo '{"verdict":"needs_revision","summary":"r1 nag","must_remove":["x"]}' > "$MOCK_DIR/simplicity-1.json"
# round 2 has no canned files → defaults to pass
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="edit"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match     "$WS/.workflow/plan.md" '^- Review Status: pass$'           "Status=pass after looping"
assert_match     "$WS/.workflow/plan.md" 'round=2'                    "marker round=2"
assert_match     "$WS/.workflow/plan.md" '^- Plan Status: complete$'  "Plan Status=complete"
assert_match     "$WS/.workflow/plan.md" '// applier edit pid='        "applier edit applied"
assert_file_exists "$WS/.workflow/review-round-1.md"                    "round 1 report exists"
assert_file_exists "$WS/.workflow/review-round-2.md"                    "round 2 report exists"
assert_file_absent "$WS/.workflow/review-round-3.md"                    "round 3 absent"
# round 2 peers.md should reference round 1 simplicity verdict
assert_match     "$WS/.workflow/review-round-2-peers.md" 'verdict: needs_revision' "peers.md carries r1 verdict"
assert_match     "$WS/.workflow/review-round-1.md" '^## Applier diff$'   "round 1 report has applier diff"
assert_match     "$WS/.workflow/review-round-1.md" '^\+// applier edit pid=' "applier diff shows added line"
assert_context   "$WS" 'Applier diff'                                   "context points to applier diff"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 3: Round 1 needs_revision → applier escalates → loop breaks
# ---------------------------------------------------------------------------
echo "Case 3: applier escalates"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
echo '{"verdict":"needs_revision","summary":"need redesign"}' > "$MOCK_DIR/simplicity-1.json"
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="escalate"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match     "$WS/.workflow/plan.md" '^- Review Status: needs_revision$'           "Status=needs_revision"
assert_match     "$WS/.workflow/plan.md" 'round=1'                              "marker round=1"
assert_match     "$WS/.workflow/plan.md" '^- Approval Status: needs_human_review$' "escalate persisted"
assert_no_match  "$WS/.workflow/plan.md" '^- Plan Status: complete$'            "Plan Status not complete"
assert_file_exists "$WS/.workflow/review-round-1.md"                            "round 1 report exists"
assert_file_absent "$WS/.workflow/review-round-2.md"                            "round 2 report absent"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 4: applier fails → rollback, loop breaks
# ---------------------------------------------------------------------------
echo "Case 4: applier fails → rollback"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
echo '{"verdict":"needs_revision","summary":"r1 nag"}' > "$MOCK_DIR/simplicity-1.json"
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="fail"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match     "$WS/.workflow/plan.md" '^- Review Status: needs_revision$'        "Status=needs_revision"
assert_match     "$WS/.workflow/plan.md" 'round=1'                           "marker round=1"
assert_match     "$WS/.workflow/plan.md" '^- Approval Status: pending$'      "Approval Status pending (no escalate)"
assert_no_match  "$WS/.workflow/plan.md" '^- Plan Status: complete$'         "Plan Status not complete"
assert_file_absent "$WS/.workflow/review-round-2.md"                         "round 2 absent"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 5: Max rounds reached (MAX_REVIEW_ROUNDS=2, all rounds needs_revision)
# ---------------------------------------------------------------------------
echo "Case 5: max rounds (=2) reached"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
for n in 1 2 3; do
  echo "{\"verdict\":\"needs_revision\",\"summary\":\"r${n} keep nagging\"}" > "$MOCK_DIR/simplicity-$n.json"
done
export MAX_REVIEW_ROUNDS=2
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="edit"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match     "$WS/.workflow/plan.md" '^- Review Status: needs_revision$'        "Status=needs_revision"
assert_match     "$WS/.workflow/plan.md" 'round=2'                           "marker round=2 (capped)"
assert_file_exists "$WS/.workflow/review-round-1.md"                          "round 1 report exists"
assert_file_exists "$WS/.workflow/review-round-2.md"                          "round 2 report exists"
assert_file_absent "$WS/.workflow/review-round-3.md"                          "round 3 absent"
assert_count     "$WS/.workflow/plan.md" '// applier edit pid=' 1             "applier skipped on final round"
assert_context   "$WS" 'reason=max_rounds'                                    "context reports max_rounds"
# 上限到達後の保存 → レビューせず、再開手順を返す
echo "manual edit" >> "$WS/.workflow/plan.md"
run_hook "$WS"
assert_file_absent "$WS/.workflow/review-round-3.md"                          "no review after max rounds"
assert_context   "$WS" 'max_rounds'                                           "skip context mentions max_rounds"
assert_context   "$WS" 'auto-review'                                          "skip context has resume hint"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 6: Re-entrant call skipped
# ---------------------------------------------------------------------------
echo "Case 6: re-entrant call skipped"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
export PLAN_REVIEW_HOOK_RUNNING=1
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match     "$WS/.workflow/plan.md" '^- Review Status: pending$'        "Status untouched (still pending)"
assert_file_absent "$WS/.workflow/review-round-1.md"                    "no review run"
assert_stdout_empty "$WS"                                               "re-entrant prints nothing"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 7: Cleanup removes intermediate artifacts but keeps the round report
# ---------------------------------------------------------------------------
echo "Case 7: cleanup on verdict=pass"
clear_env
unset PLAN_REVIEW_KEEP_ARTIFACTS
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="noop"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match       "$WS/.workflow/plan.md" '^- Review Status: pass$'   "Status=pass"
assert_file_exists "$WS/.workflow/review-round-1.md"                   "round report kept"
assert_file_absent "$WS/.workflow/review-round-1-simplicity.raw"       "raw cleaned"
assert_file_absent "$WS/.workflow/review-round-1-simplicity.exit"      "exit marker cleaned"
assert_file_absent "$WS/.workflow/review-round-1-simplicity.json"      "extracted json cleaned"
assert_file_absent "$WS/.workflow/review-round-1-peers.md"             "peers cleaned"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 8: security alone needs_revision → applier edit → round 2 pass
# ---------------------------------------------------------------------------
echo "Case 8: security needs_revision → applier edit → round 2 pass"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
echo '{"verdict":"needs_revision","summary":"token leaks into log"}' > "$MOCK_DIR/security-1.json"
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="edit"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"

assert_match     "$WS/.workflow/review-round-1.md" '^- failed: \[security\]$'  "round 1 failed=[security]"
assert_match     "$WS/.workflow/review-round-1.md" '^## security — needs_revision$' "round 1 report has security section"
assert_match     "$WS/.workflow/plan.md" '// applier edit pid='              "applier ran on security finding"
assert_match     "$WS/.workflow/plan.md" '^- Review Status: pass$'           "Status=pass after round 2"
assert_match     "$WS/.workflow/plan.md" 'round=2'                           "marker round=2"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 9: 承認後 / 人間判断待ちはレビューしない
# ---------------------------------------------------------------------------
echo "Case 9: skip after approval"
for fixture in "approved draft" "needs_human_review draft" "pending done"; do
  # shellcheck disable=SC2086
  set -- $fixture
  clear_env
  WS=$(mk_workspace "$1" "$2")
  export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
  export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
  export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
  run_hook "$WS"
  assert_file_absent "$WS/.workflow/review-round-1.md"                  "no review ($fixture)"
  if [[ "$1" == "needs_human_review" ]]; then
    assert_context "$WS" 'needs_human_review'                           "context explains skip ($fixture)"
  else
    assert_stdout_empty "$WS"                                           "prints nothing ($fixture)"
  fi
  rm -rf "$WS"
done

# 本文に同じ文字列があっても、行頭の canonical 行が pending ならレビューする
clear_env
WS=$(mk_workspace pending draft "本文: Approval Status: approved / Plan Status: done という文字列")
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"
assert_file_exists "$WS/.workflow/review-round-1.md"                    "body text does not trigger skip"
rm -rf "$WS"

# ---------------------------------------------------------------------------
# Case 10: workflow の task dir 以外の plan.md では発火しない
# ---------------------------------------------------------------------------
echo "Case 10: path filter"
clear_env
WS=$(mk_workspace)
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
mkdir -p "$WS/docs"
cp "$WS/.workflow/plan.md" "$WS/docs/plan.md"
cp "$WS/.workflow/research.md" "$WS/docs/research.md"
run_hook "$WS" "$WS/docs/plan.md"
assert_file_absent "$WS/docs/review-round-1.md"                         "docs/plan.md ignored"
assert_stdout_empty "$WS"                                               "docs/plan.md prints nothing"
cp "$WS/.workflow/plan.md" "$WS/.workflow/myplan.md"
run_hook "$WS" "$WS/.workflow/myplan.md"
assert_file_absent "$WS/.workflow/review-round-1.md"                    "myplan.md ignored"
rm -rf "$WS"

# task-id 階層付き (.workflow/<task-id>/plan.md) では発火する
clear_env
WS=$(mk_workspace)
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
mkdir -p "$WS/.workflow/2026-01-01-task"
mv "$WS/.workflow/plan.md" "$WS/.workflow/research.md" "$WS/.workflow/2026-01-01-task/"
run_hook "$WS" "$WS/.workflow/2026-01-01-task/plan.md"
assert_file_exists "$WS/.workflow/2026-01-01-task/review-round-1.md"    ".workflow/<task-id>/plan.md reviewed"
rm -rf "$WS"

# ---------------------------------------------------------------------------
# Case 11: hash= / round= はマーカー行からだけ読む
# ---------------------------------------------------------------------------
echo "Case 11: marker-only parsing"
clear_env
WS=$(mk_workspace pending draft "本文に hash=deadbeef round=9 という文字列がある")
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"
assert_file_exists "$WS/.workflow/review-round-1.md"                    "review runs despite body round=9"
assert_match     "$WS/.workflow/plan.md" 'auto-review: .*round=1;'      "marker round=1"
rm -rf "$WS"

# ---------------------------------------------------------------------------
# Case 12: design reviewer の配線（checkout と skill の --add-dir）
# ---------------------------------------------------------------------------
echo "Case 12: design reviewer wiring"
# リポジトリ外: checkout は「なし」で、checkout の --add-dir は付かない
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
echo '{"verdict":"needs_revision","summary":"caller not traced"}' > "$MOCK_DIR/design-1.json"
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_ARGS_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="edit"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"
assert_file_exists "$WS/.workflow/review-round-1-design.json"           "design json produced"
assert_match     "$WS/.workflow/review-round-1.md" '^## design — needs_revision$' "round 1 report has design section"
assert_match     "$WS/.workflow/review-round-1.md" '^- failed: \[design\]$'  "round 1 failed=[design]"
assert_match     "$WS/.workflow/plan.md" '^- Review Status: pass$'          "Status=pass after round 2"
assert_match     "$MOCK_DIR/design-1.args" '^- checkout: なし$'             "no repo → checkout なし"
assert_match     "$MOCK_DIR/design-1.args" '/\.agents/skills/testable-design$' "skill dir passed"
assert_no_match  "$MOCK_DIR/security-1.args" 'checkout:'                    "checkout only for design"
rm -rf "$WS" "$MOCK_DIR"

# リポジトリ内: checkout にルートが入り、--add-dir でも渡る
clear_env
WS=$(mk_workspace)
git -C "$WS" init -q
WS_REAL=$(cd "$WS" && pwd -P)
MOCK_DIR=$(mktemp -d)
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_ARGS_DIR="$MOCK_DIR"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
run_hook "$WS"
assert_match     "$MOCK_DIR/design-1.args" "^- checkout: $WS_REAL\$"        "repo → checkout root"
assert_match     "$MOCK_DIR/design-1.args" "^$WS_REAL\$"                    "checkout passed as --add-dir"
assert_no_match  "$MOCK_DIR/correctness-1.args" "^$WS_REAL\$"               "checkout dir only for design"
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Case 13: applier が走っても、hook の終了と同時に stderr が閉じる
# ---------------------------------------------------------------------------
echo "Case 13: stderr closes when the hook exits"
clear_env
WS=$(mk_workspace)
MOCK_DIR=$(mktemp -d)
echo '{"verdict":"needs_revision","summary":"x"}' > "$MOCK_DIR/design-1.json"
export PLAN_REVIEW_REVIEWER_CMD="$MOCKS_DIR/mock-reviewer.sh"
export PLAN_REVIEW_APPLIER_CMD="$MOCKS_DIR/mock-applier.sh"
export MOCK_REVIEWER_DIR="$MOCK_DIR"
export MOCK_APPLIER_ACTION="edit"
export MOCK_PLAN_FILE="$WS/.workflow/plan.md"
export PLAN_REVIEW_APPLIER_TIMEOUT=20
START=$SECONDS
# $(...) は stderr のパイプが閉じるまで戻らない。locale は UTF-8 にして、全角文字の直前の変数展開も確かめる
HOOK_STDERR=$( cd "$WS" && printf '{"tool_input":{"file_path":"%s"}}' "$WS/.workflow/plan.md" |
  LC_ALL=en_US.UTF-8 bash "$HOOK" 2>&1 >"$WS/.hook-stdout" )
echo "$((SECONDS - START < 10))" > "$WS/.closed-early"
assert_match   "$WS/.closed-early" '^1$' "stderr closed without waiting for the watchdog"
assert_context "$WS" 'verdict=pass.*Applier diff' "context returned after applier ran"
unset PLAN_REVIEW_APPLIER_TIMEOUT
rm -rf "$WS" "$MOCK_DIR"

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo ""
echo "================================================"
echo "Pass: $PASS   Fail: $FAIL"
if [[ "$FAIL" -gt 0 ]]; then
  echo ""
  echo "Failures:"
  for m in "${FAIL_MSGS[@]}"; do
    echo "  - $m"
  done
  exit 1
fi
echo "All assertions passed."
exit 0
