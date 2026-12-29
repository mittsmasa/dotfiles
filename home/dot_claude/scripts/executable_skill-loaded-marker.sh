#!/bin/bash
# PostToolUse（Skill）と UserPromptExpansion の hook: ロードした skill の名前を、印のファイルとして残す。
# クラウドのコンテナには transcript が無く、各 reminder がロード済みかを判定できないため。
# 登録は cloud-kit の plugin.json だけ。手元の PC は transcript で判定できるので使わない。
set -uo pipefail

INPUT=$(cat)
SESSION_ID=$(printf '%s' "$INPUT" | jq -r '.session_id // ""')
SKILL=$(printf '%s' "$INPUT" | jq -r '.tool_input.skill // .command_name // ""')
# プラグイン経由の名前（cloud-kit:grilling）から接頭辞を除く
SKILL="${SKILL#/}"
SKILL="${SKILL##*:}"

# 印のパスに埋め込むので、パスを作れる文字を含むなら何もしない
[[ "$SESSION_ID" =~ ^[A-Za-z0-9_-]+$ && "$SKILL" =~ ^[A-Za-z0-9_-]+$ ]] || exit 0
touch "/tmp/claude-skill-loaded-${SESSION_ID}-${SKILL}"
exit 0
