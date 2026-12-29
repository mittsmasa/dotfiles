import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { Finding, Review } from '../../../mods/pr-review-inbox/types'
import { blockReason, conversationFromRest, historyFromRest, replyOf, requestedNumbers, withoutSecrets } from './core.ts'
import { posting, reviews } from './mod.ts'

const SHA = 'a'.repeat(40)
const ME = 'reviewer'

const pending: Review = {
  key: 'acme/shop#7',
  title: '',
  url: '',
  headSha: SHA,
  baseRefName: 'main',
  files: [],
  status: 'reviewing',
  agentId: 'r',
  findings: [],
  humanReview: [],
  skipped: [],
  isRead: false,
}

/** 下読み役が書いた JSON を受理したあとのレビュー。 */
function reviewed(findings: Partial<Finding>[], over: Partial<Review> = {}, json: object = {}): Review {
  const accepted = reviews.acceptReviewerOutput(
    { ...pending, ...over },
    {
      agentId: 'r',
      json: {
        key: pending.key,
        headSha: SHA,
        findings: findings.map(one => ({ severity: 'suggestion', reason: '理由', comment: '本文', ...one })),
        ...json,
      },
    },
    new Date('2026-01-01T00:00:00Z'),
  )
  assert.equal(accepted.kind, 'accept')

  return (accepted as { review: Review }).review
}

const myReview = { user: { login: ME }, state: 'CHANGES_REQUESTED', submitted_at: '2026-01-01T00:00:00Z', commit_id: 'b'.repeat(40) }
const myComment = { id: 11, user: { login: ME }, path: 'src/a.ts', line: 3, original_line: 3, body: '例外になります' }

describe('返答の種類', () => {
  test('指摘なしは承認する', () => assert.equal(replyOf(reviewed([])).event, 'APPROVE'))
  test('suggestion だけなら承認する', () => assert.equal(replyOf(reviewed([{ severity: 'suggestion' }])).event, 'APPROVE'))
  test('recommended があればコメントする', () => {
    const reply = replyOf(reviewed([{ severity: 'recommended' }]))
    assert.equal(reply.event, 'COMMENT')
    assert.equal(reply.held, undefined)
  })
  test('blocker があれば変更を求める', () => assert.equal(replyOf(reviewed([{ severity: 'blocker' }])).event, 'REQUEST_CHANGES'))

  test('要確認の指摘は、blocker でも理由を添えたコメントにする', () => {
    const reply = replyOf(reviewed([{ severity: 'blocker', isUnsure: true }]))
    assert.equal(reply.event, 'COMMENT')
    assert.equal(reply.lead, 'AI自動レビュー（要確認: 要確認の指摘がある）')
  })
  test('一部しか読めない結果は承認しない', () => {
    const reply = replyOf(reviewed([{ severity: 'suggestion' }, { reason: '' }]))
    assert.equal(reply.event, 'COMMENT')
    assert.match(reply.lead, /要確認/)
  })
  test('前回のレビューを読めなければ承認しない', () => {
    assert.equal(historyFromRest(ME, undefined, []), undefined)
    assert.equal(historyFromRest(ME, [], undefined), undefined)
    assert.equal(replyOf(reviewed([], { isHistoryUnread: true })).event, 'COMMENT')
  })
  test('前回の指摘は、下読みが対応済みとしたときだけ済みとみなす', () => {
    const history = historyFromRest(ME, [myReview], [myComment]) ?? undefined
    assert.equal(replyOf(reviewed([], { history })).event, 'COMMENT')
    assert.equal(replyOf(reviewed([], { history }, { followups: [{ id: '11', state: 'open', note: '' }] })).event, 'COMMENT')
    assert.equal(replyOf(reviewed([], { history }, { followups: [{ id: '11', state: 'addressed', note: '' }] })).event, 'APPROVE')
  })
})

describe('前回のレビュー', () => {
  test('他人のレビューだけなら、自分のレビューは無い', () => {
    assert.equal(historyFromRest(ME, [{ ...myReview, user: { login: 'other' } }], [{ ...myComment, user: { login: 'other' } }]), null)
  })
  test('自分が始めたスレッドと、それへの返信を取り出す', () => {
    const history = historyFromRest(ME, [myReview], [
      myComment,
      { ...myComment, id: 12, in_reply_to_id: 11, user: { login: 'author' }, body: '直しました' },
      { ...myComment, id: 13, user: { login: 'other' }, body: '別の人の指摘' },
    ])
    assert.deepEqual(history?.threads.map(one => [one.id, one.comment, one.replies]), [['11', '例外になります', ['直しました']]])
  })
})

describe('会話と CI', () => {
  test('REST の応答を、下読みに渡すファイルにする', () => {
    const file = conversationFromRest({
      comments: [{ user: { login: 'author' }, created_at: '2026-01-01T00:00:00Z', body: '意図した変更です' }],
      reviews: [],
      checkRuns: [{ name: 'test', status: 'completed', conclusion: 'success' }],
      statuses: [{ context: 'deploy', state: 'pending' }],
    })
    const parsed = JSON.parse(file ?? 'null')
    assert.equal(parsed.comments[0].author, 'author')
    assert.deepEqual(parsed.checks, [
      { name: 'test', workflow: null, status: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'deploy', state: 'PENDING' },
    ])
  })
  test('一つでも取れなければ読めない扱いにする', () => {
    assert.equal(conversationFromRest({ comments: [], reviews: [], checkRuns: undefined, statuses: [] }), undefined)
  })
})

describe('投稿前の確認', () => {
  const ok = {
    login: ME,
    pull: { number: 7, state: 'open', draft: false, user: { login: 'author' }, head: { sha: SHA } },
    requested: [7],
    reviewRows: [myReview],
    reviewedSha: SHA,
  }
  test('すべて満たせば投稿できる', () => assert.equal(blockReason(ok), undefined))

  const blocked: [string, Partial<Parameters<typeof blockReason>[0]>, RegExp][] = [
    ['閉じた PR', { pull: { ...ok.pull, state: 'closed' } }, /open ではない/],
    ['draft', { pull: { ...ok.pull, draft: true } }, /draft/],
    ['自分の PR', { pull: { ...ok.pull, user: { login: ME } } }, /自分の PR/],
    ['自分への依頼がない', { requested: [8] }, /依頼がない/],
    ['下読みのあとの push', { reviewedSha: 'c'.repeat(40) }, /push/],
    ['同じ commit に返答済み', { reviewRows: [{ ...myReview, commit_id: SHA }] }, /もう自分のレビュー/],
    ['PR を読めない', { pull: undefined }, /読めない/],
    ['依頼の一覧を読めない', { requested: undefined }, /読めない/],
    ['レビューの一覧を読めない', { reviewRows: undefined }, /読めない/],
  ]
  for (const [name, over, reason] of blocked) {
    test(`${name}なら投稿しない`, () => assert.match(blockReason({ ...ok, ...over }) ?? '', reason))
  }

  test('同じ commit への他人のレビューは妨げにならない', () => {
    assert.equal(blockReason({ ...ok, reviewRows: [{ ...myReview, commit_id: SHA, user: { login: 'other' } }] }), undefined)
  })
  test('途中までの検索結果は使わない', () => {
    assert.deepEqual(requestedNumbers({ incomplete_results: false, items: [{ number: 7 }] }), [7])
    assert.equal(requestedNumbers({ incomplete_results: true, items: [] }), undefined)
  })
})

test('投稿の中身は、差分にある行だけを行コメントにする', () => {
  const diff = ['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,1 +1,2 @@', ' one', '+two'].join('\n')
  const review = reviewed([
    { severity: 'blocker', file: 'src/a.ts', line: 2, comment: '行の指摘' },
    { severity: 'recommended', file: 'src/a.ts', line: 90, comment: '差分の外' },
  ])
  const { event, lead } = replyOf(review)
  const payload = posting.buildReviewPayload(review, posting.parseDiffLines(diff), event, lead, posting.parseLeftLines(diff))
  assert.equal(payload.commit_id, SHA)
  assert.equal(payload.event, 'REQUEST_CHANGES')
  assert.deepEqual(payload.comments.map(one => [one.path, one.line]), [['src/a.ts', 2]])
  assert.match(payload.body ?? '', /^AI自動レビュー\n\n.*src\/a\.ts:90 差分の外/s)
})

test('check に認証情報を渡さない', () => {
  assert.deepEqual(withoutSecrets({ PATH: '/bin', GH_TOKEN: 'x', NODE_AUTH_TOKEN: 'x', AWS_SECRET_ACCESS_KEY: 'x', HTTPS_PROXY: 'p' }), {
    PATH: '/bin',
    HTTPS_PROXY: 'p',
  })
})
