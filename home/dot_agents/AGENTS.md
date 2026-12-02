# 共有ルール（Claude Code / Copilot CLI / Codex CLI 共通）

このファイルは複数のコーディングエージェントで共有する。エージェント固有の実行機構（hook、スラッシュコマンド等）への言及がある箇所は、そのエージェント上でのみ有効。他のエージェントは該当箇所を読み飛ばして構わない。

正本はこのファイル（`~/.agents/AGENTS.md`）。ホーム直下の `~/AGENTS.md` が symlink として張ってあり、cwd から上に辿って `AGENTS.md` を探すタイプのエージェント（Codex CLI 等）はここで拾う。Claude Code は `~/.claude/CLAUDE.md` の `@~/AGENTS.md` 経由で読む。`~/.codex/` `~/.copilot/` は現在未作成 — それらを導入したら同じ実体への symlink を張る。**編集は必ずこの実体ファイルに対して行う。**

## ワークフロー必須（Claude Code）

タスクを受け取ったら、何よりも先に `~/.claude/rules/workflow.md` の Phase 0（規模判定）を実行する。調査・ツール呼び出し・エージェント起動はその後。

## skills の編集について

このファイル配下と `skills/` の実体はすべて `~/.agents/` 以下にある。各エージェントの `skills/` ディレクトリ（`~/.claude/skills/`, `~/.codex/skills/` 等）はそこへのシンボリックリンク。

**skill を編集するときは、必ず実体パス（`~/.agents/skills/<name>/...`）を直接開いて編集する。** シンボリックリンク経由のパス（例: `~/.claude/skills/<name>/...`）で編集すると、dotfiles 管理ツール（chezmoi）が変更を検知できず、同期が静かに漏れることがある。

**GitHub リポジトリから skill を導入するときは `gh skill install <owner>/<repo> --agent claude-code --scope user` を使う。** npm の `skills` パッケージは使わない。

## Worktree 運用ルール

### 基本フロー

別ブランチで独立した作業をしたいときは、リポジトリで以下を実行する。

```sh
git worktree add <repo>/.claude/worktrees/<name> -b worktree-<name>
```

その後、tmux なら別ペインで対話エージェントを起動して並走させる。bare 環境ならターミナルを別途立ち上げる。

（Claude Code では SessionStart hook `~/.claude/scripts/detect-multiplexer.sh` が新しい worktree 配下に `.serena/` と `.env.local` 系をメインリポジトリから自動コピーする。他エージェントにこの自動コピー機構はないため、必要なら手動でコピーする。）

### 使いどころ

- 独立した複数タスクを並走させたいとき
- 本流ブランチに触れず試したい変更があるとき

### 終了と cleanup

作業終了後は以下のいずれかで処理する。

- PR 化してマージ後に `git worktree remove <path>` / `git branch -d worktree-<name>`
- 破棄するなら `git worktree remove <path>` / `git branch -D worktree-<name>`

### 注意

`.env.local` 系には秘密情報が含まれる可能性がある。worktree 配下の設定ファイルコピー先は gitignore 済みであるべき。

## ペイン・ツール使い分け

### 判断軸

**エージェント消費・バックグラウンドで動かす処理は tmux ペインに逃がす。**

### 使い分け表

| 場面 | ツール |
|---|---|
| 自動レビュー・サブエージェント | tmux ペイン |
| dev server / watch 常駐 | tmux ペイン |
| テスト・ビルド + 結果回収 | tmux ペイン |

### 別ペイン操作の原則

- `send` には必ず Enter/`\n` を含める(送るだけでは実行されない)
- 起動が重いプロセス(claude/codex/node/docker)は `capture-pane` でプロンプト確認後に次を送る
- 対話的 CLI/TUI は別ペインで起動して `send` で操作

具体コマンドは `tmux` のマニュアルを参照。

## chezmoi ルール

### 前提

`~/.claude/` 配下など chezmoi 管理下のファイルを編集すると、Claude Code では PostToolUse hook が自動で `chezmoi re-add` → commit → pull --rebase → push する。**Claude Code ではこの自動同期を手動で叩く必要はない**（エラー時除く）。他エージェントにはこの自動化はないため、編集後は手動で `chezmoi re-add` / `chezmoi apply` を実行する。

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

## Web の取得は ax を使う

`ax`（yusukebe/ax、mise 管理）を入れてある。使い方は `ax` skill が持つ。

- **HTML や JSON の中身を読む・探す・抜き出すときは、curl ではなく `ax` を使う。** デバッグや調査の途中でも同じ。`curl | grep -o`、`curl | python3 -c`、`curl | head -c` を書きかけたら `ax` に切り替える
- 構造が分からないページは `ax <url> --outline` / `--locate '<text>'` で当たりを付け、`--row` / `--table` で一度に抜く。ドキュメントは `--md --budget N`
- curl のままでよいのは、ステータスコードやヘッダーだけを見るとき（`-o /dev/null -w` / `-D -`）、ループでの死活確認、インストールスクリプトの取得
- sandbox の許可リスト（`settings.json` の `sandbox.network.allowedDomains`、`strictAllowlist: true`）に無いホストは `403 host is not on the allow list` で落ちる（curl でも同じ）。`allowed_domains` では広げられない。**`dangerouslyDisableSandbox` で迂回しない。** WebFetch か内蔵ブラウザ（`get_page_text` / `javascript_tool`）に切り替える。よく使うホストなら、許可リストへの追加をユーザーに提案する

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

## PR / Issue にメディアを貼る（`gh --attach`）

gh 2.99 以降、`gh pr create` / `gh pr edit` / `gh pr comment` / `gh issue create` / `gh issue edit` / `gh issue comment` に `--attach <file>[#alt text]` がある。画像・動画をアップロードして body に埋め込める（1 コマンド最大 50 ファイル）。`gh <cmd> --help` の説明が一次情報。

### PR 作成時のデフォルト動作

- **UI / フロントエンドの変更を含む PR では、`ui-verify` で撮ったスクリーンショット（`.workflow/ui-*.png` 等）を聞かれなくても `--attach` で貼る。** before / after があれば両方
- body の中で `![alt](./path.png)` と参照しておくと、その参照がアップロード先 URL に書き換わる。「変更前 / 変更後」を並べて見せたいときはこちら。body で参照していない添付は末尾に追記される
- alt text は `--attach './after.png#変更後のログイン画面'` の形でファイルパスの後ろに `#` で付ける。動画はプレイヤー表示になり alt text は付けられない
- 貼る素材が無いなら無理に撮らない。API / CLI / リファクタなど見た目の変わらない変更は対象外
- 一部の添付だけ失敗しても PR / Issue 自体は作られ、URL は stdout に出る。ただし exit code は非 0。これを「PR 作成失敗」と誤読して二重に作らない
- PR 作成は外部影響のある操作なので承認を取る（Autonomy Rules 参照）。その承認要請の中に **添付予定ファイルの一覧** も含め、スクリーンショットに秘密情報（トークン、個人情報、社内 URL 等）が映っていないかをその時点で確かめる

```sh
gh pr create --title "..." --body-file pr-body.md \
  --attach '.workflow/ui-before.png#変更前' \
  --attach '.workflow/ui-after.png#変更後'
```

作成後に素材が増えたら `gh pr edit <num> --attach ...`、レビュー返信に画像が要るなら `gh pr comment <num> --attach ...` を使う。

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

## pnpm install が 401 で落ちる場合（fnox の secrets）

`pnpm install` が private registry で `ERR_PNPM_FETCH_401` になる、または
`WARN Issue while reading "~/.npmrc". Failed to replace env in config: ${NODE_AUTH_TOKEN}` が出るときは、
**fnox の global に `NODE_AUTH_TOKEN` がある**（keychain 保存の GitHub Packages read-only PAT）。
`~/.npmrc` の `${NODE_AUTH_TOKEN}` がこれを参照している。

`fnox exec --` を前置すれば通る。

```sh
fnox exec -- pnpm install
```

登録済みの secrets は `fnox list` で確認できる。`pnpm lint` / `pnpm test` など取得を伴わないコマンドは前置不要。

### なぜ届かないのか

agent の実行するシェルは対話シェルではないため、`fnox activate` が登録する `_fnox_hook`（precmd / chpwd フック経由）が
発火せず、secrets がロードされない。Claude Code の場合はさらに、Bash ツールが `~/.claude/shell-snapshots/` の
snapshot から初期化される。**snapshot に入るのは関数定義と PATH だけ**で、`.zshrc` で export した環境変数は
一切引き継がれない（`GITHUB_TOKEN` / `FNOX_SHELL` も同様に届かない）。
つまり `.zshrc` をどう書き換えても解決しないので、コマンド側で `fnox exec --` を前置する。
