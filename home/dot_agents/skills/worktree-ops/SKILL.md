---
name: worktree-ops
description: git worktree を作って別ブランチで並走作業するとき、worktree を片付けるときの手順。「worktree を切りたい」「別ブランチで並行して作業」「worktree を消したい」「worktree に .env.local が無い」でトリガー。
---

# Worktree 運用

## 基本フロー

別ブランチで独立した作業をしたいときは、リポジトリで以下を実行する。

```sh
git worktree add <repo>/.claude/worktrees/<name> -b worktree-<name>
```

その後、tmux なら別ペインで対話エージェントを起動して並走させる。bare 環境ならターミナルを別途立ち上げる。

新しい worktree には `.serena/` と `.env.local` 系が入らないため、必要ならメインリポジトリから手動でコピーする。

## 使いどころ

- 独立した複数タスクを並走させたいとき
- 本流ブランチに触れず試したい変更があるとき

## 終了と cleanup

作業終了後は以下のいずれかで処理する。

- PR 化してマージ後に `git worktree remove <path>` / `git branch -d worktree-<name>`
- 破棄するなら `git worktree remove <path>` / `git branch -D worktree-<name>`

`git branch -D` と未マージの worktree 削除は破壊的操作なので、実行前にユーザーの承認を取る。

## 注意

`.env.local` 系には秘密情報が含まれる可能性がある。worktree 配下の設定ファイルコピー先は gitignore 済みであるべき。
