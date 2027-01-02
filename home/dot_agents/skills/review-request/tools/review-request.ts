#!/usr/bin/env node
// 自分に来たレビュー依頼を 1 件、下読みの準備と返答の 2 回に分けて処理する。
// GitHub へは REST だけで話す。クラウドのセッションでは GraphQL が使えない。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Check, CheckResult } from '../../../mods/pr-review-inbox/hooks/profile'
import type { Review } from '../../../mods/pr-review-inbox/types'
import {
  ALWAYS_READ,
  blockReason,
  checkEnv,
  conversationFromRest,
  descriptionFromRest,
  descriptionGuide,
  historyFromRest,
  replyOf,
  requestedNumbers,
  VIEWPOINT_REPORT,
  viewpointGap,
  VIEWPOINTS,
} from './core.ts'
import { posting, profile, reviews } from './mod.ts'

const USAGE = `使い方:
  review-request.ts prepare <owner/repo#番号> --clone <dir> [--any]
  review-request.ts finish <作業ディレクトリ> [--post]

  --any   自分への依頼がない PR でも下読みする。投稿はできないまま
  --post  決めた返答を PR に投稿する。付けなければ、投稿する内容を表示して終わる`

const SKILLS = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '')
const GUIDE = fileURLToPath(new URL('../guide.md', import.meta.url))
const REVIEWER = 'review-request'
const MAX_DIFF = 3_000_000

class Stop extends Error {}
const stop = (message: string): never => {
  throw new Stop(message)
}

type Ran = { exitCode: number; stdout: string; stderr: string; error?: string }
const firstLine = (text: string) => text.trim().split('\n')[0]?.slice(0, 200) ?? ''

/** shell を通さずに動かす。`error` は、起動できなかったときと時間切れのときだけ入る。 */
function run(argv: readonly string[], options: { timeoutMs?: number; env?: Record<string, string>; cwd?: string } = {}): Promise<Ran> {
  const [file, ...args] = argv

  return new Promise(resolve => {
    execFile(
      file as string,
      args,
      {
        cwd: options.cwd ?? tmpdir(),
        timeout: options.timeoutMs ?? 60_000,
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'utf8',
        ...(options.env ? { env: options.env } : {}),
      },
      (error, stdout, stderr) => {
        const code = (error as { code?: unknown } | null)?.code
        if (!error) resolve({ exitCode: 0, stdout, stderr })
        else if (typeof code === 'number' && !error.killed) resolve({ exitCode: code, stdout, stderr })
        else resolve({ exitCode: -1, stdout, stderr, error: error.killed ? '時間切れ' : firstLine(error.message) })
      },
    )
  })
}

// ---- GitHub から読む ----

/** GET の応答。取れないか読めなければ undefined。 */
async function get(path: string, ...args: string[]): Promise<unknown> {
  const ran = await run(['gh', 'api', '--method', 'GET', path, ...args])
  if (ran.exitCode !== 0) return undefined
  try {
    return JSON.parse(ran.stdout)
  } catch {
    return undefined
  }
}

const field = (value: unknown, ...names: string[]): unknown =>
  names.reduce<unknown>((at, name) => (typeof at === 'object' && at !== null ? (at as Record<string, unknown>)[name] : undefined), value)

type Target = { fullName: string; number: number }

function targetOf(key: string): Target {
  return reviews.parseKey(key) ?? stop(`PR の指定を読めません: ${key}\n${USAGE}`)
}

/** 投稿してよいかの判断に使うもの。投稿の直前にも読み直す。 */
async function pullState({ fullName, number }: Target) {
  const base = `repos/${fullName}/pulls/${number}`
  const [user, pull, reviewRows, search] = await Promise.all([
    get('user'),
    get(base),
    get(`${base}/reviews?per_page=100`, '--paginate'),
    get('search/issues', '-f', `q=is:pr is:open review-requested:@me repo:${fullName}`, '-F', 'per_page=100'),
  ])
  const login = field(user, 'login')
  if (typeof login !== 'string') return stop('自分の GitHub アカウントを読めません')

  return { login, pull, reviewRows, requested: requestedNumbers(search) }
}

// ---- prepare ----

const git = (clone: string, ...args: string[]) =>
  // clone の hook は、checkout でも動く。PR の中身を扱う間は止める。
  run(['git', '-c', 'core.hooksPath=/dev/null', '-C', clone, ...args], { timeoutMs: 120_000 })

async function checkout(clone: string, { fullName, number }: Target, sha: string, worktree: string) {
  const origin = await git(clone, 'remote', 'get-url', 'origin')
  if (origin.exitCode !== 0 || !reviews.originMatches(origin.stdout.trim(), fullName)) stop(`${clone} は ${fullName} の clone ではありません`)
  const fetched = await git(clone, 'fetch', '--quiet', 'origin', `refs/pull/${number}/head`)
  if (fetched.exitCode !== 0) stop(`PR の commit を取れません: ${fetched.error ?? firstLine(fetched.stderr)}`)
  const added = await git(clone, 'worktree', 'add', '--quiet', '--detach', worktree, sha)
  if (added.exitCode !== 0) stop(`PR の commit を取り出せません: ${added.error ?? firstLine(added.stderr)}`)
}

const node = process.execPath
const CHECKS: Check[] = [
  { name: 'oxlint', argv: ['oxlint', '-c', `${SKILLS}/testable-design/tools/oxlintrc.json`, '-f', 'json', '{files}'], stdout: 'oxlint.json', outputs: [] },
  {
    name: 'testable-scan',
    argv: [node, `${SKILLS}/testable-design/tools/bin/testable-scan.ts`, '{worktree}', '{relativeFiles}', '--out', '{outDir}'],
    outputs: ['candidates.json', 'ir.json'],
  },
  { name: 'secure-scan', argv: [node, `${SKILLS}/secure-dev/tools/bin/secure-scan.ts`, '{worktree}', '--out', '{outDir}'], outputs: ['findings.json'] },
]

/** testable-design が固定しているバージョンの oxlint を入れ、実行ファイルのある場所を返す。 */
async function installOxlint(dir: string, env: Record<string, string>): Promise<{ bin: string } | { failure: string }> {
  const manifest = JSON.parse(await readFile(`${SKILLS}/testable-design/tools/package.json`, 'utf8'))
  const version = field(manifest, 'devDependencies', 'oxlint')
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return { failure: 'oxlint のバージョンが固定されていない' }
  await mkdir(dir, { recursive: true })
  const ran = await run(
    ['npm', 'install', '--prefix', dir, '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1', `oxlint@${version}`],
    { env, cwd: dir, timeoutMs: 90_000 },
  )

  return ran.exitCode === 0 ? { bin: join(dir, 'node_modules', '.bin') } : { failure: `oxlint を入れられない: ${ran.error ?? firstLine(ran.stderr)}` }
}

async function runChecks(files: readonly string[], worktree: string, scanDir: string, toolsDir: string) {
  const targets: string[] = []
  for (const file of files.filter(reviews.isScript).slice(0, 200)) {
    const path = join(worktree, file)
    const link = await lstat(path).catch(() => undefined)
    const real = await realpath(path).catch(() => undefined)
    // symlink は checkout の外を指せる。中にある普通のファイルだけを調べる。
    if (link?.isFile() && real?.startsWith(`${worktree}/`)) targets.push(real)
  }
  const plan = profile.checksToRun(CHECKS, targets.length)
  const env = checkEnv(process.env)
  const needsOxlint = (check: Check) => check.name !== 'secure-scan'
  const oxlint = plan.run.some(needsOxlint) ? await installOxlint(toolsDir, env) : undefined
  if (oxlint && 'bin' in oxlint) env.PATH = [oxlint.bin, env.PATH].filter(Boolean).join(delimiter)

  const results = await Promise.all(
    plan.run.map(async (check): Promise<CheckResult> => {
      if (needsOxlint(check) && oxlint && 'failure' in oxlint) return { check, failure: oxlint.failure }
      const ran = await run(profile.expandArgv(check.argv, { files: targets, worktree, outDir: scanDir }), { env, timeoutMs: 180_000 })
      if (ran.error !== undefined) return { check, failure: ran.error }
      if (check.stdout) await writeFile(join(scanDir, check.stdout), ran.stdout.slice(0, MAX_DIFF))
      const failure = profile.failureOf(ran, check.outputs.filter(name => !existsSync(join(scanDir, name))))

      return failure === undefined ? { check } : { check, failure }
    }),
  )
  const summary = profile.summarizeChecks(results)

  return { ...summary, skipped: [...plan.skipped, ...summary.skipped] }
}

const viewpointFs: Parameters<typeof profile.resolveViewpoints>[1] = {
  list: async path =>
    (await readdir(path, { withFileTypes: true })).map(entry => ({
      name: entry.name,
      kind: entry.isFile() ? 'file' : entry.isDirectory() ? 'dir' : 'other',
      isLink: entry.isSymbolicLink(),
    })),
  stat: async path => {
    const found = await stat(path)

    return { kind: found.isFile() ? 'file' : found.isDirectory() ? 'dir' : 'other' }
  },
}

type Meta = { review: Review; clone: string }

async function prepare(key: string, clone: string, isAny: boolean) {
  const target = targetOf(key)
  const { fullName, number } = target
  const state = await pullState(target)
  const blocked = blockReason(state)
  if (blocked !== undefined && !isAny) stop(`下読みしません: ${blocked}`)
  const { login, pull, reviewRows } = state
  const sha = field(pull, 'head', 'sha')
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) return stop('PR の状態を読めません')

  const base = `repos/${fullName}/pulls/${number}`
  const [diff, fileRows, reviewComments, comments, checkRuns, status] = await Promise.all([
    run(['gh', 'api', base, '-H', 'Accept: application/vnd.github.diff']),
    get(`${base}/files?per_page=100`, '--paginate'),
    get(`${base}/comments?per_page=100`, '--paginate'),
    get(`repos/${fullName}/issues/${number}/comments?per_page=100`, '--paginate'),
    get(`repos/${fullName}/commits/${sha}/check-runs?per_page=100`),
    get(`repos/${fullName}/commits/${sha}/status?per_page=100`),
  ])
  if (diff.exitCode !== 0) return stop(`差分を取れません: ${diff.error ?? firstLine(diff.stderr)}`)
  if (!Array.isArray(fileRows)) return stop('変更したファイルの一覧を取れません')
  const files = fileRows.map(one => field(one, 'filename')).filter(one => typeof one === 'string')

  // guard.ts は、この名前の形で作業ディレクトリを見分ける。
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'review-request-')))
  const at = (name: string) => join(dir, name)
  const worktree = at('worktree')
  const scanDir = at('scan')
  await mkdir(scanDir)
  await checkout(clone, target, sha, worktree)
  await writeFile(at('changes.diff'), diff.stdout.slice(0, MAX_DIFF))

  const checked = await runChecks(files, worktree, scanDir, at('tools'))
  const skipped = [...checked.skipped]
  const isCut = diff.stdout.length > MAX_DIFF
  if (isCut) skipped.push('差分の一部（大きすぎる）')

  const history = historyFromRest(login, reviewRows, reviewComments)
  const previous = reviews.previousFile(history ?? undefined)
  if (previous !== undefined) await writeFile(at('previous.json'), previous)
  const conversation = conversationFromRest({
    comments,
    reviews: reviewRows,
    checkRuns: field(checkRuns, 'check_runs'),
    statuses: field(status, 'statuses'),
  })
  if (conversation === undefined) skipped.push('PR の会話と CI の結果（読めない）')
  else if (conversation !== null) await writeFile(at('conversation.json'), conversation)

  const description = descriptionFromRest(pull)
  if (description === undefined) skipped.push('PR のタイトルと本文（読めない）')
  else await writeFile(at('description.json'), description)

  const wanted = [...new Set([...VIEWPOINTS, ...ALWAYS_READ])].map(path => `${SKILLS}/${path}`)
  const viewpoints = await profile.resolveViewpoints(wanted, viewpointFs)
  // 観点が欠けたまま「指摘なし」になると、見ていないのに承認してしまう。
  const missing = wanted.filter(path => !profile.isGlob(path) && !viewpoints.files.includes(path))
  if (missing.length > 0 || viewpoints.warnings.length > 0) stop(`観点のファイルがそろっていません: ${[...missing, ...viewpoints.warnings].join(' / ')}`)
  const prompt = reviews.reviewerPrompt({
    key,
    headSha: sha,
    worktree,
    diffPath: at('changes.diff'),
    scanDir,
    checkOutputs: checked.outputs,
    skillFiles: await Promise.all(viewpoints.files.map(file => realpath(file))),
    guide: { kind: 'text', text: await readFile(GUIDE, 'utf8') },
    resultPath: at('result.json'),
    files,
    ...(previous === undefined ? {} : { previousPath: at('previous.json') }),
    ...(conversation == null ? {} : { conversationPath: at('conversation.json') }),
  })
  const purpose = description === undefined ? [] : [descriptionGuide(at('description.json'))]
  await writeFile(at('prompt.md'), [reviews.REVIEWER_SYSTEM, '---', ...purpose, prompt, VIEWPOINT_REPORT].join('\n\n'))

  const meta: Meta = {
    clone,
    review: {
      key,
      title: '',
      url: '',
      headSha: sha,
      baseRefName: String(field(pull, 'base', 'ref') ?? ''),
      files,
      status: 'reviewing',
      agentId: REVIEWER,
      findings: [],
      humanReview: [],
      skipped,
      isRead: false,
      ...(history ? { history } : {}),
      ...(history === undefined ? { isHistoryUnread: true as const } : {}),
      ...(isCut ? { isPartial: true as const } : {}),
    },
  }
  await writeFile(at('meta.json'), JSON.stringify(meta, null, 2))
  console.log(
    [
      `作業ディレクトリ: ${dir}`,
      `依頼文: ${at('prompt.md')}`,
      `結果の書き先: ${at('result.json')}`,
      `対象: ${key} ${sha.slice(0, 7)}（変更 ${files.length} ファイル）`,
      `動かした check: ${checked.outputs.map(one => one.name).join(', ') || 'なし'}`,
      ...(skipped.length > 0 ? [`省いたもの: ${skipped.join(' / ')}`] : []),
    ].join('\n'),
  )
}

// ---- finish ----

async function finish(dirArg: string, isPost: boolean) {
  const dir = await realpath(dirArg).catch(() => stop(`作業ディレクトリがありません: ${dirArg}`))
  const at = (name: string) => join(dir, name)
  const read = (name: string) => readFile(at(name), 'utf8').catch(() => undefined)
  const { review: pending, clone } = JSON.parse((await read('meta.json')) ?? stop('meta.json がありません。prepare からやり直してください')) as Meta
  const diff = (await read('changes.diff')) ?? stop('changes.diff がありません。prepare からやり直してください')

  const json = reviews.parseReviewerJson(await read('result.json'), undefined)
  const accepted = reviews.acceptReviewerOutput(pending, { agentId: REVIEWER, json }, new Date())
  if (accepted.kind !== 'accept') {
    return stop(`投稿しません。下読みの結果を受理できません: ${accepted.kind === 'fail' ? accepted.reason : '対象と合わない'}`)
  }
  const { review } = accepted
  const reply = replyOf(review, viewpointGap(json))
  const payload = posting.buildReviewPayload(review, posting.parseDiffLines(diff), reply.event, reply.lead, posting.parseLeftLines(diff))
  await writeFile(at('payload.json'), JSON.stringify(payload, null, 2))
  console.log(
    [
      `対象: ${review.key} ${review.headSha.slice(0, 7)}`,
      `返答: ${reply.event}${reply.held === undefined ? '' : `（要確認: ${reply.held}）`}`,
      `指摘: ${reviews.countsText(review.findings) || 'なし'}`,
      `省いたもの: ${review.skipped.join(' / ') || 'なし'}`,
    ].join('\n'),
  )

  const target = targetOf(review.key)
  const blocked = blockReason({ ...(await pullState(target)), reviewedSha: review.headSha })
  if (!isPost) {
    console.log([`投稿の可否: ${blocked === undefined ? '投稿できる' : `投稿できない（${blocked}）`}`, '投稿していません。投稿する内容:', JSON.stringify(payload, null, 2)].join('\n'))
  } else if (blocked !== undefined) {
    stop(`投稿しません: ${blocked}`)
  } else {
    // 印を先に書く。時間切れのときは届いたかどうかがわからないので、二度目は送らない。
    await writeFile(at('attempted'), new Date().toISOString(), { flag: 'wx' }).catch(() => stop('投稿しません: もう一度投稿を試している'))
    const sent = await run(posting.postArgs(review.key, at('payload.json')) as string[])
    if (sent.exitCode !== 0) stop(`投稿に失敗しました。届いているかもしれないので、PR を確かめてください: ${sent.error ?? firstLine(sent.stderr)}`)
    console.log(`投稿しました: ${posting.postedUrlOf(sent.stdout) ?? '（URL を読めない）'}`)
  }
  // PR の影響を受けうる文章なので、投稿が済んでから出す。
  if (review.humanReview.length > 0) console.log(['人が見るべき点（下読み役の文章）:', ...review.humanReview.map(one => `- ${one}`)].join('\n'))
  await git(clone, 'worktree', 'remove', '--force', at('worktree'))
}

// ---- main ----

const [command, subject, ...rest] = process.argv.slice(2)
const cloneAt = rest.indexOf('--clone')
const clone = cloneAt < 0 ? undefined : rest.splice(cloneAt, 2)[1]
const flags = new Set(rest)
const isOnly = (...allowed: string[]) => [...flags].every(flag => allowed.includes(flag))
try {
  if (command === 'prepare' && subject && clone && isOnly('--any')) await prepare(subject, await realpath(clone), flags.has('--any'))
  else if (command === 'finish' && subject && clone === undefined && isOnly('--post')) await finish(subject, flags.has('--post'))
  else stop(USAGE)
} catch (error) {
  console.error(error instanceof Stop ? error.message : `review-request: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
