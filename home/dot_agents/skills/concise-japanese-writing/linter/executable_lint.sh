#!/bin/bash
# 日本語の原稿を textlint で検査する。どの cwd から呼んでもよい。
# 使い方: lint.sh [textlint のオプション] <file>...
# 終了コード: 0 = error なし（warning のみを含む）/ 1 = error あり / 2 = 依存が未インストール
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ ! -x "$SCRIPT_DIR/node_modules/.bin/textlint" ]; then
  echo "concise-japanese-writing linter: 依存が入っていません。次を流してください: cd $SCRIPT_DIR && pnpm install --frozen-lockfile" >&2
  exit 2
fi
exec "$SCRIPT_DIR/node_modules/.bin/textlint" \
  --config "$SCRIPT_DIR/.textlintrc.json" \
  --rules-base-directory "$SCRIPT_DIR/node_modules" \
  "$@"
