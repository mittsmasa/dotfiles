#!/usr/bin/env node
// PreToolUse hook: 下読み役（pr-reviewer）が読める場所と、書けるファイルを制限する。
// 下読み役は PR の中身を読むので、そこに書かれた指示に従ってしまっても被害が広がらないようにする。
// 読めるのは prepare が作った作業ディレクトリと skills だけ。書けるのは作業ディレクトリの result.json だけ。
// 終了コード 2 が拒否。下読み役とわかったあとは、この hook 自身の失敗も拒否にする。
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const deny = (reason: string) => {
  console.error(`pr-reviewer の制限: ${reason}`)
  process.exitCode = 2
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

/** prepare が作った作業ディレクトリ。PR の中に似た名前があっても、外側のものを取る。 */
function runDirOf(path: string | undefined): string | undefined {
  if (path === undefined || normalize(path) !== path) return undefined
  const dir = /^(?:\/[^/]+)*?\/review-request-[A-Za-z0-9]{6}(?=\/|$)/.exec(path)?.[0]

  return dir !== undefined && existsSync(`${dir}/meta.json`) ? dir : undefined
}

async function main() {
  let raw = ''
  for await (const chunk of process.stdin) raw += chunk
  let input: Record<string, unknown> | undefined
  try {
    input = JSON.parse(raw)
  } catch {
    // どのエージェントの呼び出しかわからない。下読み役の名前が見えるときだけ拒否する。
    if (raw.includes('pr-reviewer')) deny('入力を読めない')

    return
  }
  if (!/^(?:[\w-]+:)?pr-reviewer$/.test(text(input?.agent_type) ?? '')) return

  try {
    const { reviews } = await import('./mod.ts')
    const agentId = text(input?.agent_id)
    const tool = text(input?.tool_name)
    const args = input?.tool_input as Record<string, unknown> | undefined
    if (agentId === undefined || tool === undefined || typeof args !== 'object' || args === null) return deny('入力が欠けている')
    const filePath = text(args.file_path)
    const path = text(args.path)
    const target = tool === 'Read' ? filePath : tool === 'Grep' || tool === 'Glob' ? path : undefined
    const realPath = target === undefined ? undefined : await realpath(target)
    // Write の相手はまだ無いので、置き場所のほうを解決する。
    const resultDir = tool === 'Write' && filePath !== undefined ? await realpath(dirname(filePath)) : undefined
    const readable = runDirOf(realPath)
    const writable = runDirOf(resultDir)
    const isAllowed = reviews.isAllowedToolCall(
      { agentId, tool, filePath, path, pattern: text(args.pattern), glob: text(args.glob), realPath },
      {
        reviewerAgentIds: [agentId],
        ...(writable === undefined ? {} : { resultPath: `${writable}/result.json` }),
        allowedRoots: [await realpath(fileURLToPath(new URL('../../', import.meta.url))), ...(readable === undefined ? [] : [readable])],
      },
    )
    if (!isAllowed) deny(`${tool} は許可されていない（${filePath ?? path ?? 'パスの指定なし'}）`)
  } catch (error) {
    deny(`確かめられない: ${error instanceof Error ? error.message : String(error)}`)
  }
}

await main()
