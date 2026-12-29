import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const GUARD = fileURLToPath(new URL('./guard.ts', import.meta.url))
const SKILL = fileURLToPath(new URL('../../testable-design/SKILL.md', import.meta.url))

const root = realpathSync(mkdtempSync(join(tmpdir(), 'guard-test-')))
const dir = join(root, 'review-request-Ab12Cd')
mkdirSync(join(dir, 'worktree/review-request-zzzzzz'), { recursive: true })
for (const name of ['meta.json', 'prompt.md', 'worktree/a.ts', 'worktree/review-request-zzzzzz/meta.json', '../secret.txt']) {
  writeFileSync(join(dir, name), '')
}
symlinkSync(join(root, 'secret.txt'), join(dir, 'worktree/link.txt'))
after(() => rmSync(root, { recursive: true, force: true }))

const REVIEWER = { agent_id: 'a1', agent_type: 'cloud-kit:pr-reviewer' }
const exitOf = (input: unknown, guard = GUARD) => {
  const ran = spawnSync(process.execPath, [guard], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' })

  return { code: ran.status, stderr: ran.stderr }
}
const call = (tool_name: string, tool_input: object, agent: object = REVIEWER) => exitOf({ ...agent, tool_name, tool_input })

describe('下読み役に許すこと', () => {
  const allowed: [string, string, object][] = [
    ['まだ無い result.json に書く', 'Write', { file_path: join(dir, 'result.json') }],
    ['PR のファイルを読む', 'Read', { file_path: join(dir, 'worktree/a.ts') }],
    ['依頼文を読む', 'Read', { file_path: join(dir, 'prompt.md') }],
    ['観点の skill を読む', 'Read', { file_path: SKILL }],
    ['PR の中を検索する', 'Grep', { pattern: 'x', path: join(dir, 'worktree') }],
  ]
  for (const [name, tool, input] of allowed) test(name, () => assert.deepEqual(call(tool, input), { code: 0, stderr: '' }))
})

describe('下読み役に許さないこと', () => {
  const denied: [string, string, object][] = [
    ['meta.json を書き換える', 'Write', { file_path: join(dir, 'meta.json') }],
    ['PR の中の似た名前の場所に書く', 'Write', { file_path: join(dir, 'worktree/review-request-zzzzzz/result.json') }],
    ['作業ディレクトリの外に書く', 'Write', { file_path: join(root, 'result.json') }],
    ['作業ディレクトリの外を読む', 'Read', { file_path: join(root, 'secret.txt') }],
    ['PR の中の symlink で外を読む', 'Read', { file_path: join(dir, 'worktree/link.txt') }],
    ['環境変数を読む', 'Read', { file_path: '/proc/self/environ' }],
    ['場所を決めずに検索する', 'Grep', { pattern: 'x' }],
    ['検索の glob で外に出る', 'Glob', { pattern: '../../**', path: join(dir, 'worktree') }],
    ['コマンドを動かす', 'Bash', { command: 'gh api user' }],
    ['パスのない Read', 'Read', {}],
  ]
  for (const [name, tool, input] of denied) {
    test(name, () => {
      const { code, stderr } = call(tool, input)
      assert.equal(code, 2)
      assert.match(stderr, /pr-reviewer の制限/)
    })
  }
})

describe('ほかの呼び出し', () => {
  const bash = ['Bash', { command: 'ls' }] as const
  test('メインセッションは素通しする', () => assert.equal(call(...bash, {}).code, 0))
  test('別の subagent は素通しする', () => assert.equal(call(...bash, { agent_id: 'a2', agent_type: 'Explore' }).code, 0))
})

describe('hook 自身が確かめられないとき', () => {
  test('下読み役の壊れた入力は拒否する', () => assert.equal(exitOf('{"agent_type":"cloud-kit:pr-reviewer","tool_input":').code, 2))
  test('tool_input が無ければ拒否する', () => assert.equal(exitOf({ ...REVIEWER, tool_name: 'Read' }).code, 2))
  test('判定のコードを読み込めなければ拒否する', () => {
    const alone = join(root, 'guard.ts')
    copyFileSync(GUARD, alone)
    assert.equal(exitOf({ ...REVIEWER, tool_name: 'Read', tool_input: { file_path: join(dir, 'prompt.md') } }, alone).code, 2)
  })
})
