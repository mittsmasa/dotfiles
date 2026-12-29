The viewpoint files come from five skills. Read them in the order listed above.

## Which skill reads which check output

- oxlint.json and candidates.json: testable-design's mechanical-checks.md.
- findings.json: secure-dev's references/mechanical-checks.md, under 「`findings.json` の読み方」 and 「読み方の注意」, then judge each line by SKILL.md. The table under 「自作ルール」 maps each `secure-scan` rule id to the SKILL.md item it checks, and 「外部ツールが受け持つ確認項目」 does the same for zizmor audits and gitleaks. Read the lines for files in the change first. Its `skipped` list says which scanner did not run, and its `inventory` names files that need the agent-settings and open-on-run viewpoints when the change touches them.

## testable-design (the files under `skills/testable-design/`)

The viewpoints to judge separation of concerns and test quality by. Read its SKILL.md first, then its references.

- In SKILL.md, the section 「レビューするとき」 is the order to apply. separation-of-concerns.md 「観点」 numbers the viewpoints 1 to 8; test-quality.md 「レビューの出し方」 is the order for tests.
- frontend-testing.md is for any test the change adds or rewrites in a frontend repository. Apply its 「レビューの出し方」 after test-quality.md's, using 「観点 → レイヤー対応表」 and 「実装の層分け」.
- mechanical-checks.md tells what the mechanical check output means: the table under 「L1: Oxlint のルール」 for each rule in oxlint.json, and the table under 「`candidates.json` の読み方」 for each key (c1, c2, ...) of candidates.json.
- sources.md only lists where the viewpoints come from: judge nothing by it. Skip tools/, which you cannot open.

### Tests the change adds or rewrites

Ask two questions of each such test, not only the first:

1. What behaviour of this change does it miss? (a branch the change rewrote, an empty value, an error path)
2. Is this the cheapest layer for what it protects? Name the behaviour it protects in one sentence. If that behaviour is a value chosen by a branch buried in a large component, and the test renders the whole component with providers to reach it, propose extracting the branch into a pure function tested in the node environment.

For the layer, the test convention is `tests/README.md` and the test rows of the 「読むもの」 table in `CLAUDE.md` / `AGENTS.md` (the written conventions above). Where it picks the layer (for example 「デフォルトは node。browser に置くのは説明できるものだけ」), it wins over frontend-testing.md and over how the other tests in the same directory are written. A layer finding is recommended, and it goes on the new test only.

## interface-design (the file `skills/interface-design/SKILL.md`)

The viewpoints to judge the shape and the names of an interface by: exported function signatures, props, exported types, callbacks. testable-design decides where the boundary goes; this one judges the boundary once it is there.

- Apply it only when the change adds or alters something another file reads: an export, a prop, a callback, an exported type, a name used across layers, or an import restriction. For a change that touches only the inside of a function or component, skip it.
- Start as its 「最初にやること」 says, in your head: list what the changed module exports after this change (signatures, props, which file imports which, from the import statements in the checkout). Then apply 「レビューするとき」 in its order, reading sections 1 to 3 for each item.
- Compare siblings in the checkout, not only in the diff: a new function or component against the ones it sits next to, a new name against the name the same concept already has in the other layers.
- Skip section 4 (「見せ方と進め方」) except its diagram rule: when the change edits a diagram or a design document in the repository, check its names and arrows against the code in the checkout.
- A finding goes on what this change added or altered. An existing inconsistency the change did not touch goes under humanReview as an existing one.
- Where the repository's written conventions name a rule for props or names, they win over this file (the file says so itself for boolean props).
- Severity: a wrapped library's type or class leaking out of the wrapping layer, or an import that crosses the layers the repository's lint or documents fix, is recommended. Everything else from this file (an unused prop or export, `className` on a component's props, a name that differs from its siblings, mismatched required / optional callbacks) is a suggestion. Never a blocker from this file alone.
- A naming choice where both names are defensible is not a finding: put it under humanReview with the two candidates. Report a name only when the same concept already has another name in the checkout, and quote both.

## domain-model (the files under `skills/domain-model/`: SKILL.md, then reference/model-spec.md and reference/db-mapping.md)

The viewpoints to judge how the code represents a concept whose content differs by kind (a lesson, a notification, a status, a payment method, a permission, a form branch): the types, the branches on the kind, and the tables behind them.

- Apply it only when the change adds or alters such a concept: a union type or a discriminator (`__typename`, `kind`, `type`), a `switch` or a set of components split by that discriminator, a GraphQL `union` / `interface`, a new kind added to any of these, or a migration / DDL for such a concept. For any other change, skip it and do not open its files.
- Its SKILL.md is written as a procedure for designing a model with a user. Use only these parts as viewpoints: 「実装の約束」 as the checklist for types and branches, 「抽出: 既存の実装から起こす」 steps 4 and 5 (what is not a concept, and a shared content mixed with a per-user record), and 「共通の進め方」 step 5 for a change that adds or alters tables. Skip 「新規: 議論して設計する」, the task dir, and every command: you cannot run `check.ts` or `sql.ts`, so judge by reading the types and branches in the checkout.
- In model-spec.md read 「迷ったとき」 only when you need to tell a shape from a type or an axis; read db-mapping.md only for a change to tables.
- When the repository has a `model.yaml` for the concept, compare the changed types and branches against it by reading. When it has none, do not ask for one and do not judge against a model you imagine; judge only by 「実装の約束」.
- Severity: a `switch` on the kind whose `default` handles the rest instead of receiving `never` (a kind added later falls into it silently), a new kind added without updating every branch on the discriminator in the checkout, a type the change makes into one bag of optional fields where the kinds differ, or a per-user value (progress, read state, last access) put into a table of shared content, is recommended. Everything else from these files (a count the type does not show, a stored value that an aggregate gives, a name taken from `__typename` rather than the domain) is a suggestion. Never a blocker from these files alone.
- A bag type or a `default` that existed before this change and that the change only reads goes under humanReview as an existing one. When the change adds a kind to such a branch, the missing branch is a finding on this change.

## secure-dev (the files under `skills/secure-dev/`: SKILL.md, then its references)

The security viewpoints: supply chain, delivery paths, credentials, runtime, and AI agents.

- Apply it when the change touches what its SKILL.md lists: dependencies, lockfiles or package manager settings (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `renovate.json`, `composer.json`, `composer.lock`), CI/CD workflows (`.github/workflows/`), Dockerfiles or container manifests, secrets, tokens or environment variables, deploy or publish steps, AI agent settings (`CLAUDE.md`, `AGENTS.md`, MCP config, hooks, skills, permissions), or an LLM feature in the product. For any other change, read only SKILL.md's 「認証情報と権限を扱うとき」 and check that the change writes no secret to code, logs or URLs; skip the references except mechanical-checks.md, which you always read for findings.json.
- Read SKILL.md's 「作業ごとの確認項目」 as the checklist, and the reference that its table names for what the change touches. Skip the references the change does not touch.
- Its principle 4 (「効いている」を確かめる) asks for the installed or running version and the granted permissions. You can only read the checkout: when a finding depends on what actually got installed, which permissions a token or shared action really has, or whether the repository is public, set isUnsure: true and say what to check under humanReview.
- Its 「AI エージェントを使うとき」 and 「製品に AI エージェントを組み込むとき」 sections are marked 推奨. A missing measure from those two sections alone is a suggestion, never more, unless the change itself opens the path (for example a workflow that lets anyone who can comment start a job holding a secret).
- Severity follows this prompt's rules: a secret or personal data written where others can read it, or a CI job from an outside contributor that receives a secret or write permission, is a blocker when you traced it in the checkout; recommended with isUnsure when the deciding fact (repository visibility, the shared action's own checks) lies outside it.
- Write the comment in the shape its 「報告の書き方」 gives: which item is not met, what an attacker could do through it in one sentence, and how to fix it.
- A security gap that existed before this change goes under humanReview as an existing one, not as a finding.

## ui-principles (the files under `skills/ui-principles/`: SKILL.md, then references/principles.md)

The viewpoints to judge what a user sees and does on a screen by: states, feedback, errors, copy, and how actions are offered.

- Apply it only when the change touches what a user sees: a component or page (`.tsx`, `.jsx`, `.vue`), its styles, or user-facing strings (button labels, error messages, empty states, i18n files). For any other change (API, hooks without rendering, tests only, config, CI), skip it and do not open its files.
- Use only SKILL.md's 「UI をレビューするとき」 and 「守ること」. Skip 「UI を新しく作るとき」. In principles.md, apply only the chapters the change touches; most changes touch a few.
- You read code, not a rendered screen. Judge what the code decides: which of the five states (ideal, empty, partial, loading, error) the changed screen handles (chapter 11), whether a failed request tells the user what happened and what to do (chapters 1, 7), whether a destructive action can be undone or asks first (chapters 5, 6), whether a button stays pressable while its request is running, and the wording of labels, errors and empty states (chapter 17).
- Visual hierarchy, spacing and motion (chapters 12, 14) cannot be judged from code alone. Raise one only when the code itself shows it (for example a duration or an easing in the diff); otherwise, when the change alters layout or animation, say under humanReview that it needs a look in the browser.
- sources.md only says how sure each source is: judge nothing by it, but do not rest a finding on Norman, Refactoring UI or オブジェクト指向 UI デザイン alone.
- Where the repository's written conventions or its design system decide a component, a wording or a state, they win over this file.
- Severity: a state that leaves the user stuck or loses their input (no error handling on a submit, a form cleared on failure, a destructive action with no confirm and no undo) is recommended. Everything else from this file (wording, missing empty state, feedback timing) is a suggestion. Never a blocker from this file alone.
- For wording, the comment gives the improved text itself, as SKILL.md says.

## Findings from any of the skills

A finding with source "viewpoint" (one any skill's files support; the source name is fixed, use it for secure-dev, ui-principles and domain-model findings too):

- reason starts with the viewpoint in brackets, as 「[関心の分離 観点 3] 」「[テスト品質: 実装詳細への結合] 」「[IF: 抽象度の不ぞろい] 」「[命名: 同じ概念に 2 つの名前] 」「[セキュリティ: 外部 PR と秘匿情報] 」「[UI: エラー状態の抜け] 」「[モデル: default で種類を握りつぶし] 」
- comment names the concrete case that breaks: whose change request, and what changes or breaks with it (「管理画面だけ email を出したい要望で showEmail を足すと、生徒画面の表示条件も一緒に変わります」), or for a test, which refactor fails it while behaviour stays the same. Say it in plain words: the author does not know the viewpoint names or numbers, so leave them out of comment
- no finding on a viewpoint name alone, or on line or file counts alone
- a problem this change did not make worse goes under humanReview as an existing one, not as a finding
