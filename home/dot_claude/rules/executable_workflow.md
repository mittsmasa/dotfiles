# Workflow Rules (Tier 3)

フロー: `consult → (pre-grill) → research → grill → plan → review → implement → verify → done`

## Session Scoping

1 セッション 1 ゴール（調査/実装を混ぜない）。多フェーズはタスクリスト / サブエージェントで分離し、セッションまたぎはタスクリストで追跡する。タスクリストは、デスクトップアプリでは update_plan、CLI では TaskCreate を使う。

## CRITICAL: Phase 0 — Consult

**タスク受領時、ツール呼び出し・調査・エージェント起動より前にモードを 1 行で宣言する。自明でも省略禁止。**

> **規模判定** → モード: 直接実行（1-2 step・1-2 file）/ 簡易フロー（3-5 step・方針明確）/ フルフロー（3+ step・設計判断あり）— 理由を一言添える

## Phase 1: Research

### task dir（全モード共通、Phase 0 直後）

`task-id` を `{YYYY-MM-DD}-{slug}`（kebab-case）で決め、task dir を作る。

- **git リポジトリ内**: `mkdir -p "$(git rev-parse --show-toplevel)/.workflow/{task-id}/"`。デスクトップアプリのファイルプレビューはセッションのディレクトリ外を開けず、symlink も辿らないため、実体をワークツリー内に置く。`.workflow` はグローバル gitignore 済み。ワークツリー削除とともに消えてよい
- **git リポジトリ外**: `mkdir -p ~/.claude/workflow/{task-id}/`

**適用除外**: リポジトリのファイルを変更しない依頼（質問への回答、既存コード・ドキュメントの説明、翻訳・要約、チャット内で完結する相談）は task dir を作らない。記録すべき「作業」ではなく、儀式が成果を上回るため。判断に迷うなら作る側に倒す。

モード別追加:
- **直接実行**: 上記のみ。Phase 6 で `verify-results.md` 簡略版、Phase 7 で `- Status: done` 追記
- **簡易/フル**: 続けて `research.md` を書き、Phase 1.5 で詰めてから `plan.md` を書く

### 調査前の grill（フルのみ、依頼が広いとき）

次のどちらかに当たるときは、調査とサブエージェントの起動より前に `grilling` skill を起動する。

- 依頼の文面だけで、Scope Guard（下記）の 2 つ以上に当たる
- 依頼の目的が読み取れない

詰めるのは次の 3 点だけ。目的が決まらないまま調べると、調べる範囲を広く取りすぎる。

- **目的**: 成果物を何に使うか（何の判断・作業につながるか）
- **範囲**: 対象と優先順位。今回扱わないもの
- **完了条件**: どこまで行けば終わりか

中身の判断（設計の選択肢）は、調べてからでないと選択肢が立たないので、ここでは聞かず Phase 1.5 に回す。決まったことは research.md の冒頭（依頼原文の直後）に `## 目的と範囲（pre-grill）` として残す。

### 調査内容（簡易/フルのみ）

`$WORKFLOW_DIR/research.md`: 依頼原文 / 問いの再定義 / 調査対象 / 現状理解 / 影響範囲 / 制約・リスク / スコープ評価。

### 問いの再定義（簡易/フルのみ、research.md の冒頭）

依頼された実装を前提にせず、そもそも要るのかを先に問う。計画を書いてからでは方針の内側でしか削れない。

- **依頼原文**: ユーザーの依頼をそのまま貼る（要約しない）
- **本当の困りごと**: 依頼の背後にある問題
- **根本原因**: なぜその問題が起きているか。依頼が症状への対処なら、原因側を特定する
- **代替案**（実装コストの低い順に検討し、退けたものは理由を書く）:
  0. 何もしない / 運用で回避する
  1. 既存の機能・設定・パターンで済ませる
  2. 上流（原因側）を直す
  3. 依頼どおりに実装する
- **採用案と理由**

採用案の確認は Phase 1.5 の最初のラウンドで行う。根拠（既存機能のパス、原因箇所など）のない「本当に要る？」は書かない。ユーザーが依頼時に方針を明示している場合は、それを採用案とし、代替案は 1 行で済ませてよい。

**範囲は絞り、深さは妥協しない。** 調べる範囲は「判断に必要な情報で止める」が、その範囲内は表面で済ませない。対象を**深く**読み、何をするか・どう動くか・その**細部と固有のクセ**（依存 / 前提 / 例外パス / 周辺との結合）まで掴む。「深く」「細部まで」「intricacies まで」と意識的に課さないと skim（流し読み）する。流し読みは実装段階で周辺システムとの不整合を招く（最大の失敗要因）。research.md はユーザーのレビュー面 — 理解の正否を検証・修正できる粒度で書く。

**Scope Guard**（2 つ以上該当で警告）: ステップ 10+ / ファイル 8+ / 独立コンポーネント 3+ / 探索+実装混在 / 終了条件曖昧 / 広範囲キーワード（「すべて」「全体」等）。警告時は分割戦略（垂直/水平/MVP/スパイク+本実装）または dynamic workflow による並列処理を提案し承認後 Plan へ。→ 詳細は末尾「並列実行: dynamic workflow」。

## Phase 1.5: Grill（簡易/フルのみ）

research.md を書き終えたら、plan.md を書く前に `grilling` skill を起動し、決定事項をユーザーと詰める。

- 最初のラウンドに、research.md の採用案（代替案 0〜3 のどれか）の確認を含める
- 簡易フローで決定事項が見つからなければ、research.md に「決定事項なし」と書いて Phase 2 へ進む

### 複雑な問いの聞き方

次のどれかに当たる問いは、問いの前に説明を置く。前提知識が要る / 3 つ以上の要素が絡む / 選択の影響が見えにくい。

1. まず一般的な定義を一言で述べ、このケースでどう使われるかにつなげる
2. 仕組みを、問題と解き方の順で説明する。関数名や定数の列挙で済ませない
3. 3 要素以上の構造は、図を 1 枚で描かない。1 要素ずつ足しながら描き直す
4. 選択肢の示し方は AGENTS.md「選択肢で確認するときの事前説明」に従う
5. 最小の説明で止め、深掘りはユーザーが求めたら行う

### 終了条件と記録

frontier が空になり、ユーザーが合意を確認したら Phase 2 へ進む。決まったことは research.md 末尾の `## 決定事項（grilling）` に、問いと答えの対で残す。plan.md はこの節を前提に書く。

## Phase 2: Plan

`$WORKFLOW_DIR/plan.md` 必須セクション: 目的 / 方針 / 実装ステップ（チェックリスト）/ 変更対象ファイル / リスクと対策 / 動作確認項目 / Review Status / Approval。

- 動作確認項目は実行可能・検証可能に（具体コマンド + 期待結果。手動はその旨明記）
- ヘッダ（行頭 `- ` 付きの canonical 書式で書く。hook の sed がこの形を前提）: `- Review Status: pending` / `- Plan Status: draft` / `- Approval Status: pending`（hash/round は hook が末尾 `<!-- auto-review: ... -->` に記録、手動記載不要）

### UI / フロントエンド実装を含む場合（必須）

plan に UI / フロントエンド（web コンポーネント / ページ / 画面 / artifact 等）の実装が含まれるなら:

1. **`frontend-design` skill を必ず意識する**。設計前に skill の Design Thinking（Purpose / Tone / Constraints / Differentiation）を通し、"AI slop"（凡庸で量産的な UI）を避ける方針を plan に反映する
2. **plan.md にワイヤフレームを必ず掲載する**。ASCII 図などで主要画面のレイアウト・要素配置・状態（空 / ローディング / エラー等）を示す。レビューア・人間が承認時に UI の構造を視認できる粒度で書く

## Phase 3: Plan Review Loop（hook 自動）

`plan.md` 書き込みを `~/.claude/scripts/plan-review-hook.sh` が検知し **simplicity（veto 権）/ correctness / verifiability / security / design** の 5 レビュアを並列実行。security は設計レベル（秘密情報・認可・信頼境界・権限・外部送信・依存）のみ見て、該当しない plan では pass を返す。design は plan が変える共有の単位の呼び出し元を checkout で辿り（暗黙の依存・散らばり）、書き換える分岐にテストとレイヤーが割り当てられているかを見る。観点は testable-design の該当節を読ませ、暗黙の依存と例外パスの見方は design の prompt に書いてある。

needs_revision なら applier が plan.md を直して再レビューする（最大 3 ラウンド。最終ラウンドでは applier を回さない）。結果は hook が `additionalContext` で main session に返す。中身は verdict、終了理由、レポートのパス、次にすることの 4 つ。

| 終了理由 | verdict | main session がすること |
|---|---|---|
| pass | pass | `Plan Status: complete` になる。ユーザーに承認を依頼する |
| escalate | needs_revision | applier が `Approval Status: needs_human_review` にした。レポートの指摘を示して判断を仰ぐ |
| max_rounds | needs_revision | 最終ラウンドの指摘は plan に未反映。ユーザーに示し、手で直すか、このまま承認するかを決めてもらう |
| applier_failed | needs_revision | plan.md は applier 実行前に戻っている。指摘をユーザーに示す |
| error | error | 全 reviewer が失敗した。raw 出力を調べてユーザーに報告する |

applier が plan.md を編集したラウンドは、`review-round-N.md` 末尾の `## Applier diff` に差分が残る。ユーザーの決定が削られていないかは、ここで確かめる。

hook がレビューする条件:

- 対象は `.workflow/` 配下と `~/.claude/workflow/{task-id}/` の `plan.md` だけ
- `Approval Status` が approved / needs_human_review の間と、`Plan Status: done` の後はレビューしない。承認後のチェック更新で再レビューは走らない
- 再開するには、escalate なら `Approval Status` を pending に戻して保存し直す。round 上限に達していたら、plan.md 末尾の `<!-- auto-review: ... -->` マーカー行も消す

verdict 確定後、中間生成物（`.raw` / `.exit` / 抽出 json / `*-peers.md` / `plan.md.bak`）は自動削除される。集約レポート `review-round-N.md` は残る。verdict=error のときは原因調査のため削除しない。

**レビュアの指摘はユーザーの明示的な決定に優先しない。** applier がユーザーの決定事項を削った場合は復活させ、その旨を plan.md に明記してユーザーに報告する。

main session の介入は上の表のとおり。詳細は hook スクリプト冒頭参照。

## Phase 4: Approval

**承認は人間のみ。自己承認禁止。承認前の実装着手禁止。**

チャットでユーザーが承認したら `- Approval Status: approved` に書き換えて Phase 5 へ。`needs_human_review` に遷移した場合は、その場でユーザーに提示して判断を仰ぐ。

## Phase 5: Implement

前提: Plan Status=complete, Review Status=pass, Approval Status=approved

1. plan.md のステップ順に実行、完了ごとにチェック更新
2. **plan 外作業禁止**。リファクタ・「ついで」修正は対象外
3. 計画外変更: 軽微 → 実施し追記 / 中程度以上 → 中断し plan 更新
4. 全完了で Phase 6 へ

## Phase 6: Verify

全モード共通で `$WORKFLOW_DIR/verify-results.md` を書く。

- **簡易/フル**: plan.md の動作確認項目を全実行、PASS/FAIL/SKIP(手動) 記録。FAIL → 修正 → **全項目**再実行（最大 5 リトライ）
- **直接実行**: 簡易ログのみ（手動確認結果でも可）

### テストを削除・リファクタしたとき

- **エラー分岐のカバレッジを落とさない。** vi.mock の整理、toast アサーションの削除などでアサーションを消すときは、削除ではなく置き換える
- カバレッジの増減は `verify-results.md` と PR description の両方に書く。「変化なし」なら変化なしと書く
- テストリファクタ後は CI を再実行し、実行回数と結果を報告してからレビューを依頼する

## Phase 7: Completion

`Status: done` の前に満たす前提と仕上げ:

- 作業ディレクトリに未コミット差分ゼロ（`git status --porcelain` が空）。PR が必要なタスクなら PR 作成 + URL 確認済み
- PR に UI 変更が含まれるなら、`ui-verify` のスクリーンショットを `gh pr create --attach` で貼る
- `verify-results.md` 末尾に `- Status: done`（全モード必須）。plan.md がある場合は `- Plan Status: done` に更新
- サマリー報告（変更概要 / 確認結果 / SKIP 手動依頼 / フォローアップ）

---

## 並列実行: dynamic workflow（Scope Guard 連動オプトイン）

Claude の Workflow ツール（`agent()` / `parallel()` / `pipeline()` によるマルチエージェント実行）を、特定フェーズの実行エンジンとして任意発動で使う。常用しない。

**発動条件（すべて満たす）**: ① Phase 1 の Scope Guard が警告（2 つ以上該当）を出した ② 対象が Research の多面探索 / Verify の多項目並列 / 設計案の judge panel のいずれか ③ Claude が「ここは並列が効く」と提案し、ユーザーが承認した（`~/.agents/AGENTS.md` の Autonomy Rules「止まるべき場面 > 3. 設計判断」に従う。自動起動はしない）。この節に発動条件を明記することをもって Workflow ツールの explicit opt-in 要件を満たす standing opt-in とし、発動はフェーズ単位の都度承認制とする。

**不可侵**: Phase 3 Plan Review Loop には使わない（hook が既に並列レビューを担う。二重化しない）。Phase 4 Approval は人間のみ、dynamic workflow に委ねない。Scope Guard 非警告のタスクには使わない（過剰実装回避を優先）。

## Task Completion Protocol

停止前確認: タスク完全達成 / テスト・ビルド成功 / コミット依頼完了。失敗中・次ステップあり・未コミットなら継続。期待値を一方的に下げない。

## 環境変数

- `WORKFLOW_DIR`: 成果物出力先。真のソースは Phase 1 で作った task dir（リポジトリ内なら `.workflow/{task-id}/`、外なら `~/.claude/workflow/{task-id}/`）。hook は未設定時 `tool_input.file_path` の親 dir を `pwd -P` で実体解決する。env 経由オーバーライドはテスト用途のみ
- `PLAN_REVIEW_KEEP_ARTIFACTS`: 非空なら Phase 3 の中間生成物を掃除しない（テスト用途）
