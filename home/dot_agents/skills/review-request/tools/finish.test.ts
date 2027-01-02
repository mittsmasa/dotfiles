// finish を子プロセスで動かし、gh を偽物に差し替えて、投稿の有無を確かめる。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { ALWAYS_READ } from './core.ts'

const SCRIPT = fileURLToPath(new URL('./review-request.ts', import.meta.url))
const SHA = 'a'.repeat(40)
const root = realpathSync(mkdtempSync(join(tmpdir(), 'finish-test-')))
after(() => rmSync(root, { recursive: true, force: true }))

const bin = join(root, 'bin')
mkdirSync(bin)
writeFileSync(
  join(bin, 'gh'),
  `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs')
const args = process.argv.slice(2)
const path = args.find(one => /^(user|repos\\/|search\\/)/.test(one))
if (args.includes('POST')) {
  appendFileSync(process.env.FAKE_DIR + '/posts', path + '\\n')
  if (process.env.FAKE_POST_FAILS) process.exit(1)
  console.log(JSON.stringify({ html_url: 'https://example.com/review' }))
} else {
  const pull = { number: 7, state: 'open', draft: false, user: { login: 'author' }, head: { sha: process.env.FAKE_HEAD } }
  console.log(JSON.stringify(
    path === 'user' ? { login: 'reviewer' }
    : path.startsWith('search/') ? { incomplete_results: false, items: [{ number: 7 }] }
    : path.includes('/reviews') ? []
    : pull,
  ))
}
`,
)
chmodSync(join(bin, 'gh'), 0o755)

let count = 0
function prepared(result: object | string = { findings: [], humanReview: ['画面を見てほしい'] }) {
  const dir = join(root, `run-${++count}`)
  mkdirSync(dir)
  const review = {
    key: 'acme/shop#7', title: '', url: '', headSha: SHA, baseRefName: 'main', files: [], status: 'reviewing',
    agentId: 'review-request', findings: [], humanReview: [], skipped: ['oxlint（入れられない）'], isRead: false,
  }
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ clone: root, review }))
  writeFileSync(join(dir, 'changes.diff'), '')
  writeFileSync(join(dir, 'result.json'), typeof result === 'string' ? result : JSON.stringify({ key: review.key, headSha: SHA, ...result }))

  return dir
}

function finish(dir: string, flags: string[], env: Record<string, string> = {}) {
  const ran = spawnSync(process.execPath, [SCRIPT, 'finish', dir, ...flags], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_DIR: dir, FAKE_HEAD: SHA, ...env },
  })
  const posts = existsSync(join(dir, 'posts')) ? readFileSync(join(dir, 'posts'), 'utf8').trim().split('\n') : []

  return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr, posts }
}

test('--post を付けなければ送らない', () => {
  const ran = finish(prepared(), [])
  assert.equal(ran.code, 0)
  assert.deepEqual(ran.posts, [])
})

test('--post を付けると 1 回だけ送り、省いたものと人が見るべき点を伝える', () => {
  const ran = finish(prepared(), ['--post'])
  assert.equal(ran.code, 0, ran.stderr)
  assert.deepEqual(ran.posts, ['repos/acme/shop/pulls/7/reviews'])
  assert.match(ran.stdout, /省いたもの: oxlint/)
  assert.match(ran.stdout, /画面を見てほしい/)
})

const eventOf = (dir: string) => JSON.parse(readFileSync(join(dir, 'payload.json'), 'utf8')).event

test('必ず読む観点を読めていて、指摘がなければ承認する', () => {
  const dir = prepared({ findings: [], viewpointsRead: ALWAYS_READ.map(path => `/skills/${path}`), viewpointsFailed: [] })
  assert.equal(finish(dir, []).code, 0)
  assert.equal(eventOf(dir), 'APPROVE')
})

test('観点を読めたと書いていない結果では承認しない', () => {
  const dir = prepared()
  assert.equal(finish(dir, []).code, 0)
  assert.equal(eventOf(dir), 'COMMENT')
})

test('下読みのあとに push されていれば送らない', () => {
  const ran = finish(prepared(), ['--post'], { FAKE_HEAD: 'b'.repeat(40) })
  assert.equal(ran.code, 1)
  assert.deepEqual(ran.posts, [])
})

test('結果が壊れていれば送らない', () => {
  const ran = finish(prepared('{"findings": ['), ['--post'])
  assert.equal(ran.code, 1)
  assert.deepEqual(ran.posts, [])
})

test('送信に失敗したあとは、もう一度動かしても送り直さない', () => {
  const dir = prepared()
  assert.equal(finish(dir, ['--post'], { FAKE_POST_FAILS: '1' }).code, 1)
  const again = finish(dir, ['--post'])
  assert.equal(again.code, 1)
  assert.equal(again.posts.length, 1)
})
