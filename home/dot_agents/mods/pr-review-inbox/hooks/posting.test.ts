import { expect, test } from 'claude-code/testing'

import type { Finding, PastThread, Review } from '../types'
import {
  actionsOf,
  addHumanComment,
  autoReplyOf,
  buildReviewPayload,
  canApprove,
  canComment,
  canMerge,
  canRequestChanges,
  editComment,
  headArgs,
  headLabelsOf,
  mergeArgs,
  parseDiffLines,
  parseLeftLines,
  parsePlace,
  postArgs,
  toggleAdopted,
} from './posting'

const SHA = 'a'.repeat(40)

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  severity: 'recommended',
  isUnsure: false,
  file: 'src/a.ts',
  line: 11,
  reason: 'cleanup が無い',
  comment: 'cleanup を足すのはどうでしょうか',
  source: 'criteria',
  isAdopted: true,
  ...over,
})

const review = (over: Partial<Review> = {}): Review => ({
  key: 'acme/widgets#12',
  title: 'Add a filter',
  url: 'https://github.com/acme/widgets/pull/12',
  headSha: SHA,
  baseRefName: 'main',
  files: ['src/a.ts'],
  status: 'done',
  findings: [finding()],
  humanReview: [],
  skipped: [],
  isRead: false,
  ...over,
})

// src/a.ts shows right-side lines 10, 11 (added), 12; old line 11 is removed.
const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 111..222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -10,3 +10,3 @@ function a() {',
  ' const x = 1',
  '-const old = 2',
  '+const y = 2',
  ' return x',
  'diff --git a/src/gone.ts b/src/gone.ts',
  'deleted file mode 100644',
  '--- a/src/gone.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-const a = 1',
  '-const b = 2',
  'diff --git a/src/new.ts b/src/new.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/new.ts',
  '@@ -0,0 +1,2 @@',
  '+export const a = 1',
  '+++ b/not-a-header.ts',
].join('\n')
const LINES = parseDiffLines(DIFF)

test('the diff gives the right-side lines of added and context rows only', async () => {
  expect(LINES).toEqual({ 'src/a.ts': [10, 11, 12], 'src/new.ts': [1, 2] })
})

test('a finding taken out is not sent, and comes back when put back', async () => {
  const out = toggleAdopted(review(), 'f1')
  expect(buildReviewPayload(out, LINES, 'APPROVE').comments).toEqual([])
  expect(buildReviewPayload(toggleAdopted(out, 'f1'), LINES, 'COMMENT').comments.length).toBe(1)
})

test('an edited comment is sent as written; an empty edit changes nothing', async () => {
  const edited = editComment(review(), 'f1', 'ここ、cleanup が要りそうです')
  expect(buildReviewPayload(edited, LINES, 'COMMENT').comments[0]?.body).toBe(
    '[recommended] ここ、cleanup が要りそうです',
  )
  expect(editComment(review(), 'f1', '   ')).toEqual(review())
})

test('a finding on a line the diff shows goes inline, on the right side of the head commit', async () => {
  const payload = buildReviewPayload(review(), LINES, 'COMMENT')
  expect(payload.commit_id).toBe(SHA)
  expect(payload.comments).toEqual([
    { path: 'src/a.ts', line: 11, side: 'RIGHT', body: '[recommended] cleanup を足すのはどうでしょうか' },
  ])
  expect(payload.body?.includes('cleanup')).toBe(false)
})

test('an inline comment starts with its severity tag', async () => {
  const blocker = review({ findings: [finding({ severity: 'blocker' })] })
  const optional = review({ findings: [finding({ severity: 'suggestion' })] })

  expect(buildReviewPayload(blocker, LINES, 'COMMENT').comments[0]?.body).toBe(
    '[blocker] cleanup を足すのはどうでしょうか',
  )
  expect(buildReviewPayload(optional, LINES, 'COMMENT').comments[0]?.body).toBe(
    '[suggestion] cleanup を足すのはどうでしょうか',
  )
})

test('an approval goes with the comment typed for it', async () => {
  const none = review({ findings: [] })

  expect(buildReviewPayload(none, LINES, 'APPROVE', 'LGTM!').body).toBe('LGTM!')
  expect(buildReviewPayload(none, LINES, 'APPROVE', '  ありがとうございます  ').body).toBe('ありがとうございます')
})

test('an approval with a blank comment, or none, goes without a body', async () => {
  const none = review({ findings: [] })

  expect('body' in buildReviewPayload(none, LINES, 'APPROVE', '  \n ')).toBe(false)
  expect('body' in buildReviewPayload(none, LINES, 'APPROVE')).toBe(false)
})

test("an approval's comment leads the findings that go in the body", async () => {
  const off = review({ findings: [finding({ severity: 'suggestion', line: 99, comment: '行が diff の外' })] })

  expect(buildReviewPayload(off, LINES, 'APPROVE', 'LGTM!').body).toBe(
    'LGTM!\n\n[suggestion] src/a.ts:99 行が diff の外',
  )
})

test('any review opens with the words it is given, ahead of the findings that go in the body', async () => {
  const off = review({ findings: [finding({ line: 99, comment: '行が diff の外' })] })

  for (const event of ['COMMENT', 'APPROVE', 'REQUEST_CHANGES'] as const) {
    expect(buildReviewPayload(review(), LINES, event, 'AI自動レビュー').body).toBe('AI自動レビュー')
    expect(buildReviewPayload(off, LINES, event, 'AI自動レビュー').body).toBe('AI自動レビュー\n\n[recommended] src/a.ts:99 行が diff の外')
  }
})

test('a comment in the body starts with its severity tag, then its place', async () => {
  const off = review({
    findings: [
      finding({ id: 'f1', severity: 'blocker', line: 99, comment: '行が diff の外' }),
      finding({ id: 'f2', severity: 'suggestion', file: undefined, line: undefined, comment: '全体の話' }),
    ],
  })

  expect(buildReviewPayload(off, LINES, 'COMMENT').body).toBe('[blocker] src/a.ts:99 行が diff の外\n\n[suggestion] 全体の話')
})

test("a person's own comment is sent without a severity tag", async () => {
  const placed = addHumanComment(review({ findings: [] }), { place: 'src/new.ts:2', body: 'ここ好きです' })
  const off = addHumanComment(review({ findings: [] }), { place: 'src/a.ts:99', body: '外の行' })
  if ('error' in placed || 'error' in off) throw new Error('expected both to be added')

  expect(buildReviewPayload(placed.review, LINES, 'COMMENT').comments[0]?.body).toBe('ここ好きです')
  expect(buildReviewPayload(off.review, LINES, 'COMMENT').body).toBe('src/a.ts:99 外の行')
})

test('a finding off the diff goes into the body with its place first', async () => {
  const off = review({
    findings: [
      finding({ id: 'f1', line: 99, comment: '行が diff の外' }),
      finding({ id: 'f2', file: 'src/other.ts', line: 1, comment: 'ファイルが diff の外' }),
      finding({ id: 'f3', file: 'constructor', line: 1, comment: '名前が紛らわしいファイル' }),
    ],
  })
  const payload = buildReviewPayload(off, LINES, 'COMMENT')
  expect(payload.comments).toEqual([])
  expect(payload.body).toBe(
    '[recommended] src/a.ts:99 行が diff の外\n\n[recommended] src/other.ts:1 ファイルが diff の外\n\n[recommended] constructor:1 名前が紛らわしいファイル',
  )
})

test('a comment a person adds lands inline with a place on the diff, in the body without one', async () => {
  const placed = addHumanComment(review({ findings: [] }), { place: 'src/new.ts:2', body: 'ここ好きです' })
  const loose = addHumanComment(review({ findings: [] }), { place: '', body: '全体として読みやすいです\n2 行目' })
  if ('error' in placed || 'error' in loose) throw new Error('expected both to be added')

  expect(buildReviewPayload(placed.review, LINES, 'COMMENT').comments).toEqual([
    { path: 'src/new.ts', line: 2, side: 'RIGHT', body: 'ここ好きです' },
  ])
  const payload = buildReviewPayload(loose.review, LINES, 'COMMENT')
  expect(payload.comments).toEqual([])
  expect(payload.body).toBe('全体として読みやすいです\n2 行目')
  expect(loose.review.findings[0]?.source).toBe('human')
})

test('差分の行から足したコメントは、空白を含むパスでも行コメントになり、path にタブが残らない', async () => {
  // git ends a path that holds a space with a tab.
  const spaced = ['diff --git a/foo bar.ts b/foo bar.ts', '--- a/foo bar.ts\t', '+++ b/foo bar.ts\t', '@@ -1,1 +1,2 @@', ' a', '+b'].join('\n')
  const added = addHumanComment(review({ findings: [] }), { place: { file: 'foo bar.ts', line: 2 }, body: 'ここです' })
  if ('error' in added) throw new Error('expected the comment to be added')

  expect(added.review.findings[0]).toMatchObject({ file: 'foo bar.ts', line: 2, source: 'human' })
  expect(parseDiffLines(spaced)).toEqual({ 'foo bar.ts': [1, 2] })
  expect(buildReviewPayload(added.review, parseDiffLines(spaced), 'COMMENT').comments).toEqual([
    { path: 'foo bar.ts', line: 2, side: 'RIGHT', body: 'ここです' },
  ])
})

// src/a.ts: old lines 10 (context), 11 (removed), 12 (context). src/dead.ts is deleted: old lines 1-2.
const LEFT_DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -10,3 +10,3 @@',
  ' const x = 1',
  '-const old = 2',
  '+const y = 2',
  ' return x',
  'diff --git a/src/dead.ts b/src/dead.ts',
  'deleted file mode 100644',
  '--- a/src/dead.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-one',
  '-two',
].join('\n')

test('parseLeftLines は、削除行と文脈行の変更前の行番号を数え、削除されたファイルは元のパスで引く', () => {
  expect(parseLeftLines(LEFT_DIFF)).toEqual({ 'src/a.ts': [10, 11, 12], 'src/dead.ts': [1, 2] })
})

test('左側の指摘は side: LEFT と変更前の行番号で payload に入り、右側の指摘は RIGHT のまま', () => {
  const both = review({
    findings: [
      finding({ id: 'h1', source: 'human', line: 11, side: 'LEFT', comment: '消した行の話' }),
      finding({ id: 'h2', source: 'human', line: 11, comment: '足した行の話' }),
      finding({ id: 'h3', source: 'human', file: 'src/dead.ts', line: 2, side: 'LEFT', comment: '消したファイルの話' }),
    ],
  })
  const payload = buildReviewPayload(both, parseDiffLines(LEFT_DIFF), 'COMMENT', undefined, parseLeftLines(LEFT_DIFF))

  expect(payload.comments).toEqual([
    { path: 'src/a.ts', line: 11, side: 'LEFT', body: '消した行の話' },
    { path: 'src/a.ts', line: 11, side: 'RIGHT', body: '足した行の話' },
    { path: 'src/dead.ts', line: 2, side: 'LEFT', body: '消したファイルの話' },
  ])
  expect(payload.body).toBe('インラインコメントを参照してください。')
})

test('左側の行番号が diff に無い指摘は本文に回り、file:line（削除行）と書かれる', () => {
  // Old line 99 is not in the diff; new line 99 being absent too is beside the point.
  const off = review({ findings: [finding({ id: 'h1', source: 'human', line: 99, side: 'LEFT', comment: '外の行' })] })
  const payload = buildReviewPayload(off, parseDiffLines(LEFT_DIFF), 'COMMENT', undefined, parseLeftLines(LEFT_DIFF))

  expect(payload.comments).toEqual([])
  expect(payload.body).toBe('src/a.ts:99（削除行） 外の行')
})

test('左側の行番号を渡さないと、左側の指摘は行があっても本文に回る', () => {
  const left = review({ findings: [finding({ id: 'h1', source: 'human', line: 11, side: 'LEFT', comment: '消した行の話' })] })

  expect(buildReviewPayload(left, parseDiffLines(LEFT_DIFF), 'COMMENT').comments).toEqual([])
})

test('差分の削除行から足したコメントは、左側の指摘になる', () => {
  const added = addHumanComment(review({ findings: [] }), { place: { file: 'src/a.ts', line: 11, side: 'LEFT' }, body: 'ここです' })
  if ('error' in added) throw new Error('expected the comment to be added')

  expect(added.review.findings[0]).toMatchObject({ file: 'src/a.ts', line: 11, side: 'LEFT', source: 'human' })
})

test('a comment needs a body, and a place is path:line or nothing', async () => {
  expect(addHumanComment(review(), { place: '', body: '  ' })).toEqual({ error: '本文を入力してください' })
  expect(addHumanComment(review(), { place: 'src/a.ts', body: 'x' })).toEqual({
    error: '場所は path:line の形で入力してください',
  })
  expect(parsePlace('src/a.ts:0')).toBe('invalid')
  expect(parsePlace(' src/a.ts:12 ')).toEqual({ file: 'src/a.ts', line: 12 })
  expect(parsePlace('')).toBe(undefined)
})

test('the event sent is the one asked for', async () => {
  expect(buildReviewPayload(review(), LINES, 'COMMENT').event).toBe('COMMENT')
  expect(buildReviewPayload(review(), LINES, 'APPROVE').event).toBe('APPROVE')
})

test('a comment review and a request for changes always have a body; an approval with nothing to say has none', async () => {
  expect(buildReviewPayload(review(), LINES, 'REQUEST_CHANGES')).toMatchObject({
    event: 'REQUEST_CHANGES',
    body: 'インラインコメントを参照してください。',
  })
  expect(buildReviewPayload(review(), LINES, 'COMMENT').body).toBe('インラインコメントを参照してください。')
  expect('body' in buildReviewPayload(review(), LINES, 'APPROVE')).toBe(false)
  expect('body' in buildReviewPayload(review({ findings: [] }), LINES, 'APPROVE')).toBe(false)
})

test('approving is offered only with no blocker still adopted', async () => {
  const blocked = review({ findings: [finding({ severity: 'blocker' })] })
  expect(canApprove(blocked)).toBe(false)
  expect(canApprove(toggleAdopted(blocked, 'f1'))).toBe(true)
  expect(canApprove(review({ findings: [] }))).toBe(true)
  expect(canApprove(review())).toBe(true)
  expect(canApprove(review({ status: 'reviewing' }))).toBe(false)
  expect(canApprove(review({ postedAt: '2026-11-09T01:00:00.000Z', postedEvent: 'COMMENT' }))).toBe(false)
})

test('changes are requested only with a blocker still adopted', async () => {
  const blocked = review({ findings: [finding({ severity: 'blocker' })] })
  expect(canRequestChanges(blocked)).toBe(true)
  expect(canRequestChanges(toggleAdopted(blocked, 'f1'))).toBe(false)
  expect(canRequestChanges(review())).toBe(false)
  expect(canRequestChanges({ ...blocked, postedAt: '2026-11-09T01:00:00.000Z', postedEvent: 'COMMENT' })).toBe(false)
})

test('a comment review is offered only with something adopted', async () => {
  expect(canComment(review())).toBe(true)
  expect(canComment(toggleAdopted(review(), 'f1'))).toBe(false)
  expect(canComment(review({ findings: [] }))).toBe(false)
  expect(canComment(review({ status: 'failed' }))).toBe(false)
})

test('the send controls follow what the review can still do', async () => {
  expect(actionsOf(review(), true)).toEqual(['comment', 'approve'])
  expect(actionsOf(review({ findings: [finding({ severity: 'blocker' })] }), true)).toEqual(['request-changes', 'comment'])
  // Nothing adopted: nothing to comment, but an approval can still go.
  expect(actionsOf(review({ findings: [] }), true)).toEqual(['approve'])
  expect(actionsOf(review(), false)).toEqual(['rereview'])
  expect(actionsOf(review({ status: 'queued' }), true)).toEqual([])
  const sent = { postedAt: '2026-11-09T01:00:00.000Z' }
  expect(actionsOf(review({ ...sent, postedEvent: 'COMMENT' }), true)).toEqual(['posted'])
  expect(actionsOf(review({ ...sent, postedEvent: 'APPROVE' }), true)).toEqual(['approved'])
  expect(actionsOf(review({ ...sent, postedEvent: 'APPROVE' }), false)).toEqual(['approved'])
})

test('the request goes to the pull request the key names', async () => {
  expect(postArgs('acme/widgets#12', '/data/p.json')).toEqual([
    'gh', 'api', '--method', 'POST', 'repos/acme/widgets/pulls/12/reviews', '--input', '/data/p.json',
  ])
  expect(headArgs('acme/widgets#12')).toEqual([
    'gh', 'pr', 'view', '12', '-R', 'acme/widgets', '--json', 'headRefOid,labels',
  ])
  expect(postArgs('not a key', '/data/p.json')).toBe(undefined)
})

test('approve-and-merge is offered only on an approvable pull request that carries the configured label', async () => {
  const labelled = review({ labels: ['frontend', 'auto-merge-ok'] })
  expect(canMerge(labelled, 'auto-merge-ok')).toBe(true)
  expect(canMerge(labelled, undefined)).toBe(false)
  expect(canMerge(review({ labels: ['frontend'] }), 'auto-merge-ok')).toBe(false)
  expect(canMerge(review(), 'auto-merge-ok')).toBe(false)
  // A blocker still adopted holds back the approval, and so the merge.
  expect(canMerge(review({ labels: ['auto-merge-ok'], findings: [finding({ severity: 'blocker' })] }), 'auto-merge-ok')).toBe(false)
  expect(actionsOf(labelled, true, 'auto-merge-ok')).toEqual(['comment', 'approve', 'merge'])
  expect(actionsOf(labelled, true)).toEqual(['comment', 'approve'])
})

test('the merge goes now, always as a merge commit, held to the approved head', async () => {
  expect(mergeArgs('acme/widgets#12', SHA)).toEqual([
    'gh', 'pr', 'merge', '12', '-R', 'acme/widgets', '--merge', '--match-head-commit', SHA,
  ])
  // Auto-merge may be turned off in a repository: it is not asked for.
  expect(mergeArgs('acme/widgets#12', SHA)).not.toContain('--auto')
  expect(mergeArgs('acme/widgets#12', SHA)).not.toContain('--squash')
  expect(mergeArgs('acme/widgets#12', SHA)).not.toContain('--rebase')
  expect(mergeArgs('not a key', SHA)).toBe(undefined)
  expect(mergeArgs('acme/widgets#12', 'main')).toBe(undefined)
})

test('the labels gh pr view reports are read by name', async () => {
  expect(headLabelsOf(JSON.stringify({ headRefOid: SHA, labels: [{ name: 'a' }, { name: 'b' }] }))).toEqual(['a', 'b'])
  expect(headLabelsOf(JSON.stringify({ headRefOid: SHA }))).toEqual([])
  expect(headLabelsOf('{')).toEqual([])
})

// ---- the automatic reply ----

const thread = (over: Partial<PastThread> = {}): PastThread => ({
  id: 't1',
  path: 'src/a.ts',
  isResolved: false,
  isOutdated: false,
  comment: '前の指摘',
  replies: [],
  ...over,
})
const history = (threads: PastThread[], more?: number): Pick<Review, 'history'> => ({
  history: {
    count: 1,
    lastReviewedAt: '2026-11-08T01:00:00.000Z',
    lastState: 'COMMENTED',
    threads,
    ...(more === undefined ? {} : { more }),
  },
})

test('自動返信は、一番重い指摘で送り方が決まる', async () => {
  const of = (...severities: Finding['severity'][]) =>
    autoReplyOf(review({ findings: severities.map((severity, index) => finding({ id: `f${index}`, severity })) }))

  expect(of()).toEqual({ event: 'APPROVE' })
  expect(of('suggestion')).toEqual({ event: 'APPROVE' })
  expect(of('suggestion', 'recommended')).toEqual({ event: 'COMMENT' })
  expect(of('suggestion', 'blocker', 'recommended')).toEqual({ event: 'REQUEST_CHANGES' })
})

test('要確認の指摘があれば、重さにかかわらず自動返信を保留する', async () => {
  for (const severity of ['suggestion', 'recommended', 'blocker'] as const) {
    expect(autoReplyOf(review({ findings: [finding({ severity, isUnsure: true })] }))).toEqual({ held: '要確認の指摘がある' })
  }
})

test('前回の指摘が片付いたとわからない限り、自動返信を保留する', async () => {
  const held = { held: '前回の指摘が残っている' }
  const clean = (over: Partial<Review>) => autoReplyOf(review({ findings: [], ...over }))

  // No view from the pre-read, or any view but 対応済み.
  expect(clean(history([thread()]))).toEqual(held)
  expect(clean({ ...history([thread()]), followups: [{ id: 't1', state: 'open', note: '' }] })).toEqual(held)
  expect(clean({ ...history([thread()]), followups: [{ id: 't1', state: 'unclear', note: '' }] })).toEqual(held)
  // Threads beyond the ones held: nobody looked at them.
  expect(clean(history([thread({ isResolved: true })], 1))).toEqual(held)

  expect(clean({ ...history([thread()]), followups: [{ id: 't1', state: 'addressed', note: '' }] })).toEqual({ event: 'APPROVE' })
  expect(clean(history([thread({ isResolved: true })]))).toEqual({ event: 'APPROVE' })
  expect(clean(history([]))).toEqual({ event: 'APPROVE' })
})

test('下読みの結果か前回のレビューを読み切れていなければ、自動返信を保留する', async () => {
  expect(autoReplyOf(review({ findings: [], isPartial: true }))).toEqual({ held: '下読みの結果に読めない部分がある' })
  expect(autoReplyOf(review({ findings: [], isHistoryUnread: true }))).toEqual({ held: '前回のレビューを読めていない' })
})
