#!/bin/bash
# PreToolUse hook: 人に見せる日本語の文章を書こうとしたとき、concise-japanese-writing skill が未ロードなら
# その呼び出しを deny し、skill をロードしてから書き直すよう促す。
# additionalContext で促すだけでは、最初の文章が skill 無しで書かれたまま通るため deny にしている。
# 対象: gh pr|issue の本文（--body / --body-file）と、.md などのドキュメントや画面の文言（.tsx/.jsx/.html）の Write/Edit。
# --gh-api を付けると、gh api での PR / Issue への投稿も対象にする。クラウドのスレッドは gh pr を使えず gh api で投稿するため、cloud-kit だけが付ける。
# 対象外: 作業ファイル（.workflow/、~/.claude/workflow/、一時ディレクトリ）と、.tsx/.jsx のコメント。
# transcript にロードの痕跡があれば何もしない。deny はセッション中一回まで（フラグファイルで抑止）。
set -uo pipefail

GH_API=false
[ "${1:-}" = "--gh-api" ] && GH_API=true

INPUT=$(cat)
TOOL_NAME=$(printf '%s' "$INPUT" | jq -r '.tool_name // ""')
SESSION_ID=$(printf '%s' "$INPUT" | jq -r '.session_id // "unknown"')
TRANSCRIPT=$(printf '%s' "$INPUT" | jq -r '.transcript_path // ""')

# session_id はフラグのパスに埋め込むので、パスを作れる文字を含むなら何もしない
[[ "$SESSION_ID" =~ ^[A-Za-z0-9_-]+$ ]] || exit 0
FLAG="/tmp/claude-concise-jp-${SESSION_ID}"

# 既にこのセッションで一度 deny 済みなら何もしない
[ -f "$FLAG" ] && exit 0

# 日本語文字（ひらがな・カタカナ・CJK 漢字）を含むか
# macOS の /usr/bin/grep（BSD）は -P を持たないため perl で判定する
has_japanese() {
  printf '%s' "$1" | perl -CS -0777 -ne 'exit(/[\x{3040}-\x{30ff}\x{4e00}-\x{9fff}]/ ? 0 : 1)'
}

# /* */ と // のコメントを除く。URL の :// は残す
strip_comments() {
  printf '%s' "$1" | perl -CS -0777 -pe 's{/\*.*?\*/}{}gs; s{(?<!:)//[^\n]*}{}g'
}

# gh api で PR / Issue（コメント、レビューを含む）に本文を送るコマンドか
is_gh_api_post() {
  # macOS の bash 3.2 でも同じに読まれるよう、正規表現は変数に置く
  local endpoint="/(pulls|issues)([/?\"'[:space:]]|\$)"
  local body="(-f|-F|--field|--raw-field)[=[:space:]]*[\"']?[^=\"'[:space:]]*body\\]?=|--input[=[:space:]]"
  [[ "$1" =~ gh[[:space:]]+api[[:space:]] ]] && [[ "$1" =~ $endpoint ]] && [[ "$1" =~ $body ]]
}

# コマンドに出てくる文章ファイルのどれかが日本語を含むか。
# 渡し方が -F body=@x.md、--input x.json、"$(cat x.md)" と多いため、書式ごとに分けず名前で拾う
names_japanese_file() {
  local cwd path paths
  local delimiters="[:space:]\"'=@()<>;|&"
  cwd=$(printf '%s' "$INPUT" | jq -r '.cwd // ""')
  paths=$(printf '%s\n' "$1" | tr -s "$delimiters" '\n' | grep -E '\.(md|txt|json)$')
  while IFS= read -r path; do
    path="${path/#\~/$HOME}"
    [[ "$path" == /* ]] || path="$cwd/$path"
    [ -f "$path" ] && has_japanese "$(cat "$path")" && return 0
  done <<<"$paths"
  return 1
}

deny_once() {
  # クラウドには transcript が無いので、skill-loaded-marker.sh が残す印も見る
  [ -f "/tmp/claude-skill-loaded-${SESSION_ID}-concise-japanese-writing" ] && exit 0
  # スラッシュコマンド起動か Skill ツール起動の痕跡があればロード済み。transcript が読めないときは未ロード扱いにする
  if [ -n "$TRANSCRIPT" ] \
     && grep -qE 'command-name>/?([a-z-]+:)?concise-japanese-writing<|"skill": ?"([a-z-]+:)?concise-japanese-writing"' "$TRANSCRIPT" 2>/dev/null; then
    exit 0
  fi
  touch "$FLAG"
  jq -n --arg t "$1" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: ("人に見せる日本語の文章（" + $t + "）を書く前に、Skill ツールで concise-japanese-writing をロードしてください。ロード後、そのルール（一文一義 / 40〜60 字目安 / 結論先出し / 抽象語と冗長表現の削減）で本文を見直し、同じ呼び出しをやり直してください。この確認はセッション中一度だけです。")
    }
  }'
  exit 0
}

case "$TOOL_NAME" in
  Bash)
    CMD=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // ""')
    if [[ "$CMD" =~ gh[[:space:]]+(pr|issue)[[:space:]]+(create|edit|comment|review) ]] \
       && [[ "$CMD" == *"--body"* ]]; then
      has_japanese "$CMD" && deny_once "PR / Issue の本文"
      # 本文をファイルで渡す形。作業ファイルへの書き込みは対象外なので、投稿する時点で中身を見る
      if [[ "$CMD" =~ --body-file[=[:space:]]+[\"\']?([^\"\'[:space:]]+) ]]; then
        BODY="${BASH_REMATCH[1]/#\~/$HOME}"
        CWD=$(printf '%s' "$INPUT" | jq -r '.cwd // ""')
        [[ "$BODY" == /* ]] || BODY="$CWD/$BODY"
        [ -f "$BODY" ] && has_japanese "$(cat "$BODY")" && deny_once "PR / Issue の本文"
      fi
    fi
    if $GH_API && is_gh_api_post "$CMD"; then
      has_japanese "$CMD" && deny_once "PR / Issue の本文"
      names_japanese_file "$CMD" && deny_once "PR / Issue の本文"
    fi
    ;;
  Write|Edit)
    FILE_PATH=$(printf '%s' "$INPUT" | jq -r '.tool_input.file_path // ""')
    case "$FILE_PATH" in
      */.workflow/*|*/.claude/workflow/*|/tmp/*|/private/tmp/*|/var/folders/*|/private/var/folders/*) exit 0 ;;
    esac
    CONTENT=$(printf '%s' "$INPUT" | jq -r '.tool_input.content // .tool_input.new_string // ""')
    case "$FILE_PATH" in
      *.md|*.mdx|*.txt|*.rst|*.html) ;;
      *.tsx|*.jsx) CONTENT=$(strip_comments "$CONTENT") ;;
      *) exit 0 ;;
    esac
    has_japanese "$CONTENT" && deny_once "$FILE_PATH"
    ;;
esac

exit 0
