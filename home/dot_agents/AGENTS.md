# 共有ルール

正本はこのファイル（`~/.agents/AGENTS.md`）。ホーム直下の `~/AGENTS.md` はここへの symlink で、Claude Code は `~/.claude/CLAUDE.md` の `@~/AGENTS.md` 経由で読む。**編集は必ずこの実体ファイルに対して行う。**

## ワークフロー必須（Claude Code）

タスクを受け取ったら、何よりも先に `~/.claude/rules/workflow.md` の Phase 0（規模判定）を実行する。調査・ツール呼び出し・エージェント起動はその後。

## skills の編集について

このファイル配下と `skills/` の実体はすべて `~/.agents/` 以下にある。`~/.claude/skills/` はそこへのシンボリックリンク。

**skill を編集するときは、必ず実体パス（`~/.agents/skills/<name>/...`）を直接開いて編集する。** シンボリックリンク経由のパス（例: `~/.claude/skills/<name>/...`）で編集すると、dotfiles 管理ツール（chezmoi）が変更を検知できず、同期が静かに漏れることがある。

**GitHub リポジトリから skill を導入するときは `gh skill install <owner>/<repo> <skill のパス> --agent universal --scope user --pin <commit SHA>` を使う。** npm の `skills` パッケージは使わない。

- `--agent universal` は実体を `~/.agents/skills/<name>/` に置く。`--agent claude-code` だと実体が `~/.claude/skills/` 側に入り、上の「実体は `~/.agents/skills`」とずれる
- `--pin` は、上流の SKILL.md を読んだうえで、そのコミットに固定するため。`gh skill update` で上げるときも差分を読んでから上げる
- 入れたあと `ln -s ../../.agents/skills/<name> ~/.claude/skills/<name>` で symlink を張り、両方を `chezmoi add` する
- chezmoi の autoCommit は無効で、PostToolUse hook も Bash で入れたファイルは commit しない。`chezmoi git -- add` → `commit` → `push` を手で行う

## chezmoi ルール

### 前提

`~/.claude/` 配下など chezmoi 管理下のファイルを編集すると、PostToolUse hook が自動で `chezmoi re-add` → commit → pull --rebase → push する。**この自動同期を手動で叩く必要はない**（エラー時除く）。

### 守ること

- chezmoi 管理ファイルを編集する前に `chezmoi git -- pull --rebase` を一度実行
- 既存管理下ファイル更新は `chezmoi re-add`。**`chezmoi add` は使わない**（テンプレートを上書きするおそれがある）。新規追加だけ `chezmoi add`

### 同期エラー時の対応

- **pull --rebase failed** → `chezmoi git -- status` で状態確認、ユーザーに相談
- **push failed** → 認証/ネットワーク障害の可能性、ユーザーに報告
- **re-add failed** → `chezmoi diff` で差分確認しユーザーに報告

## 調査と主張

調べる深さは workflow.md Phase 1 の担当。ここは **調べた結果をどう述べるか** の規律。

### 存在しないと言う前に探す

- ツール / 機能 / API / 社内サービスが「存在しない」「対応していない」と述べる前に、リポジトリまたは org を grep し、**確認したファイルパスか URL を示す**
- 探して見つからなかったなら「grep したが見つからなかった（探索範囲: X）」と書く。「存在しない」と「見つけられなかった」を区別する

### 一次情報を引く

- サードパーティの挙動（claude.ai コネクタの認証方式、ベンダーの言語対応、ライブラリの API など）は、検索結果の要約ではなく**公式ドキュメントのページかコード本体**を引く
- 一次情報に当たれていないなら、断定せず「未検証」と明示する。未検証の情報の上に実装方針を積まない

### 車輪を再発明しない

- 自前ヘルパーを書く前に、標準ライブラリ / プラットフォーム API / 使用中ライブラリのドキュメントを探す（`URLSearchParams`、testing-library の `unhover(document.body)` 等）
- 「ドキュメントを探したが該当が無かったので自前で書く」なら、探した場所を書く

### 見積もりを出すとき

- **レビュー / QA の工数を必ず含める**。実装工数だけの見積もりは出さない
- 仕様書（Notion / issue）と実装のずれをコード上で見つけたら、見積もりに埋もれさせず独立した項目として指摘する

## 実装前の自問

- 実装前に「なぜこの変更が必要か」「なぜこの範囲か」を一文で言えるか自問し、言えないなら書かない
- 言えても、その一文をコードやコミットメッセージに書き足す必要はない。判断の根拠であって説明義務ではない

## ローカル検証の前提

UI の見た目を確認するフローは `ui-verify` skill が持つ。**UI / フロントエンドの動作確認は必ず `ui-verify` を経由する。** `ui-verify` が判断フロー（self-check → 必要なら annotate）を持ち、内部で `playwright-cli`（`@playwright/cli`、mise 管理）を呼ぶ。`playwright-cli` を直接叩くのは、`ui-verify` からコマンド詳細を引きたいときだけ。以下はその手前の環境の話。

- **ポートを決めつけない。** 複数 worktree が同時に走るため、3000 / 3001 / 5173 は別プロジェクトのものかもしれない。`lsof -i -P | grep LISTEN` か dev server の起動ログで、cwd と突き合わせて確認する
- **広範囲のプロセス kill をしない。** `pkill` / `killall` は settings.json で deny 済み。自分が起動した PID を `kill <pid>` で落とす
- **`open <url>` でブラウザを開かない。** 新しいブラウザが立ち上がってログインセッションを失う。`playwright-cli` かブラウザ MCP を使う
- **スキーマに触れる機能を検証する前に、ローカル DB に未適用のマイグレーションを流す**

## sandbox 外実行のコマンド（Claude Code sandbox）

sandbox 内では動かないコマンドを `sandbox.excludedCommands` で sandbox 外実行にしてある。一覧の正本は `~/.claude/settings.json`。主なものと、sandbox 内で落ちる理由:

- `gh *` / `git fetch|pull|push|ls-remote *`: TLS 検証（`x509: OSStatus -26276`）で落ちる
- `git commit *`: lefthook が pty を開けず、pre-commit が `operation not permitted` になる
- `mise install`: mise のインストール先に書き込めない
- `fnox exec -- pnpm install *`: keychain が読めず `NODE_AUTH_TOKEN` が取れない
- `pnpm exec vitest *` / `pnpm vrt *`: browser テストの Chromium が Mach サービスを登録できない

`npm` のキャッシュ（`~/.npm`）は `sandbox.filesystem.allowWrite` で書き込みを許可してある。

**1 回の Bash 呼び出しに含まれる全コマンドが excludedCommands に一致しないと、sandbox 内で走る。** `cd`・ファイルへのリダイレクト・`$(...)`・`for` / `if`・`xargs`・`git -C` を含む呼び出しも sandbox 内に留まる（公式: https://code.claude.com/docs/en/settings-reference#sandbox-excludedcommands ）。

sandbox 内で落ちたら `dangerouslyDisableSandbox` で再実行してよい。auto モードでは、その再実行を人ではなく classifier が判定する。`autoMode.classifyAllShell: true` にしてあるので、allow ルールが再実行を素通りさせることはない。ループやパイプを含む呼び出しも書いてよい。

- 単独で呼ぶのは、1 回目の失敗を避けるための最適化として続ける。excludedCommands のコマンドは、なるべく 1 本で呼ぶ
- sandbox 内と sandbox 外では `$TMPDIR` が別のパスになる。両者でファイルを受け渡すときは、`$TMPDIR` ではなく作業ディレクトリ配下（`.workflow/{task-id}/` など）に置く
- classifier に 3 回連続でブロックされると、プロンプトに戻る。ブロックされた理由を読んで、呼び出しを分けるか、ユーザーに確認する

gh 固有（単独で呼べば 1 回で通る書き方）:

- 整形は `| jq` ではなく `--jq` / `--template`。件数絞りは `| head` ではなく `--limit`
- 別リポジトリは `cd && gh` ではなく `gh -R owner/repo`
- body はファイル渡し（`--body-file`）。`$(cat ...)` や heredoc を使わない

## Autonomy Rules

### 基本方針

**迷ったら進める。** 止まるのは下記「止まるべき場面」のみ。グレーは前進側に倒す。

### 止まるべき場面(該当時のみ承認待ち)

#### 1. 破壊的操作
- ファイル/ディレクトリ削除(`rm -rf` 等)
- `git push --force`, `git reset --hard`, `git branch -D`, `git clean -f`
- uncommitted 変更の上書き
- DB の DROP / TRUNCATE
- 共有プロセスの kill

#### 2. 外部に影響する操作
- `git push`
- PR / Issue の作成・クローズ・コメント
- Slack / メール / 送信系
- 外部 API への書き込み
- 共有インフラ・権限の変更
- 外部 web へのアップロード(pastebin, gist, 図表レンダラ等)

#### 3. 設計判断
- アーキテクチャ選択 / 大きなリファクタ方針
- 新規依存パッケージ追加
- 既存 API の破壊的変更

#### 4. 要件が曖昧
- 複数解釈可能 / 「何をしたいか」が読み取れない / 仕様中核の想定確認が必要
- **主観・趣味が絡む選択**（命名、モチーフ、キャラクター、トーン、デザインの方向性）: 「条件に合う」候補を並べる前に、ユーザー自身の好みと**実例**（好きな作品・既存の参照）を聞く。条件適合で最適化した提案は趣味の代わりにならない

これら以外は聞かずに進める。

### 選択肢で確認するときの事前説明

選択肢を示して回答を求める（Claude Code の AskUserQuestion、承認要請、「A と B どちらにしますか」など）前に、**各選択肢の中身を本文で先に説明する。** 確認ダイアログが開くと、それまでの本文やツール結果が画面から隠れることがあるため、ダイアログの中だけで判断できる状態にもしておく。

- 説明する前に、選択肢ごとに「何をするか」「何が変わるか（影響範囲・対象ファイル）」「トレードオフ（利点 / 欠点・コスト・戻せるか）」を書く
- 推奨があるなら、推奨と理由を一文で添える
- 選択肢の `description` にも同じ要点を短く入れ、ダイアログ単体で意味が通るようにする。ラベルだけ（「案 A」「方式 2」等）で済ませない
- 調査結果に依存する選択肢なら、その前提（何を見つけたか）を質問文か本文に入れる
- 説明なしで回答を迫らない。説明できないほど中身が固まっていないなら、まず調べてから聞く

### 報告と承認の分離

報告は非ブロッキング。

- **報告**: 過去形・宣言形(「やりました」「次は X」)
- **承認要請**: 「止まるべき場面」該当時のみ
- ユーザーが「待って」と言えば止まる。無言なら進む

### 一時オーバーライド

- 「止まらず一気にやって」「聞かずに進めて」: 設計判断・要件曖昧を一時スキップ。破壊的操作・外部影響は依然確認
- 「慎重に進めて」「都度確認して」: default に戻る

（Claude Code では、フルフローと判定したタスクの実装着手には人間承認が別途必須。詳細は Claude Code 側の workflow ルールを参照。）

## git commit 時に GPG(secretive) 署名で失敗する場合

`git commit` が secretive 経由の GPG 署名で失敗する(agent が対話シェルでなく `.zshrc` が読み込まれていない等)ときは、まず `.zshrc` を読み込んでから commit し直す。リポジトリ固有の問題ではなく、シェル環境依存のため毎回この対処でよい。

```sh
source ~/.zshrc && git commit -m "..."
```

これで解決しない場合のみユーザーに報告する。

## pnpm install が 401 で落ちる場合

`fnox exec -- pnpm install` を使う。

## サブエージェントのモデル

調査・検索・ページ取得だけのサブエージェントは、Agent ツールの `model` に `sonnet` を指定して起動する。設計判断やレビューを任せるときは指定しない。
