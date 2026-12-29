// review-request の判定と変換。純粋関数だけを置く。gh と git は review-request.ts が動かす。
import type { History, Review, ReviewEvent } from '../../../mods/pr-review-inbox/types'
import { posting, reviews } from './mod.ts'

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const loginOf = (one: Json) => (isRecord(one.user) && typeof one.user.login === 'string' ? one.user.login : undefined)

/**
 * 前回までの自分のレビューと、そこで付けた行コメント。
 * レビューしていなければ null、読めなければ undefined（mod の historyOf と同じ）。
 * REST では解決済みかどうかがわからないので、どのスレッドも未解決として渡す。
 */
export function historyFromRest(login: string, reviewRows: unknown, commentRows: unknown): History | null | undefined {
  if (!Array.isArray(reviewRows) || !Array.isArray(commentRows)) return undefined
  const comments = commentRows.filter(isRecord)
  const toComment = (one: Json) => ({ viewerDidAuthor: loginOf(one) === login, body: one.body })
  const threads = comments
    .filter(one => one.in_reply_to_id == null)
    .map(first => ({
      id: String(first.id),
      isResolved: false,
      isOutdated: first.line == null,
      path: first.path,
      line: first.line,
      originalLine: first.original_line,
      comments: { nodes: [first, ...comments.filter(one => one.in_reply_to_id === first.id)].map(toComment) },
    }))
  const mine = reviewRows
    .filter(isRecord)
    .map(one => ({ viewerDidAuthor: loginOf(one) === login, state: one.state, submittedAt: one.submitted_at }))

  return reviews.historyOf(
    JSON.stringify({ data: { repository: { pullRequest: { reviews: { nodes: mine }, reviewThreads: { nodes: threads } } } } }),
  )
}

const upper = (value: unknown) => (typeof value === 'string' ? value.toUpperCase() : value)

/** PR の会話と CI の結果。3 つとも空なら null、読めなければ undefined（mod の conversationFile と同じ）。 */
export function conversationFromRest(rows: {
  comments: unknown
  reviews: unknown
  checkRuns: unknown
  statuses: unknown
}): string | null | undefined {
  const { comments, reviews: reviewRows, checkRuns, statuses } = rows
  if (![comments, reviewRows, checkRuns, statuses].every(Array.isArray)) return undefined
  const records = (value: unknown) => (value as unknown[]).filter(isRecord)

  return reviews.conversationFile(
    JSON.stringify({
      comments: records(comments).map(one => ({ author: { login: loginOf(one) }, createdAt: one.created_at, body: one.body })),
      reviews: records(reviewRows).map(one => ({
        author: { login: loginOf(one) },
        submittedAt: one.submitted_at,
        state: one.state,
        body: one.body,
      })),
      statusCheckRollup: [
        ...records(checkRuns).map(one => ({
          __typename: 'CheckRun',
          name: one.name,
          status: upper(one.status),
          conclusion: upper(one.conclusion),
        })),
        ...records(statuses).map(one => ({ __typename: 'StatusContext', context: one.context, state: upper(one.state) })),
      ],
    }),
  )
}

/** 下読みの結果から決めた返答。決めきれないときは、理由を添えた COMMENT にする。 */
export function replyOf(review: Review): { event: ReviewEvent; lead: string; held?: string } {
  const decided = posting.autoReplyOf(review)
  if ('held' in decided) {
    return { event: 'COMMENT', lead: `${posting.AUTO_REPLY_LEAD}（要確認: ${decided.held}）`, held: decided.held }
  }

  return { event: decided.event, lead: posting.AUTO_REPLY_LEAD }
}

export type PullState = {
  login: string
  /** `GET /repos/{owner}/{repo}/pulls/{n}` の応答 */
  pull: unknown
  /** 自分に依頼が来ている PR の番号。読めなければ undefined */
  requested: readonly number[] | undefined
  /** `GET /repos/{owner}/{repo}/pulls/{n}/reviews` の応答 */
  reviewRows: unknown
  /** 下読みした commit。下読みの前なら undefined */
  reviewedSha?: string
}

/** 投稿してはいけない理由。投稿してよければ undefined。読めない応答は、投稿しない理由になる。 */
export function blockReason({ login, pull, requested, reviewRows, reviewedSha }: PullState): string | undefined {
  if (!isRecord(pull) || !isRecord(pull.head) || typeof pull.head.sha !== 'string') return 'PR の状態を読めない'
  const { sha } = pull.head
  const author = loginOf(pull)
  if (pull.state !== 'open') return 'PR が open ではない'
  if (pull.draft !== false) return 'PR が draft になっている'
  if (author === undefined) return 'PR の作者を読めない'
  if (author === login) return '自分の PR である'
  if (requested === undefined) return 'レビュー依頼の一覧を読めない'
  if (!requested.includes(pull.number as number)) return '自分へのレビュー依頼がない'
  if (reviewedSha !== undefined && sha !== reviewedSha) return '下読みのあとに push されている'
  if (!Array.isArray(reviewRows)) return 'レビューの一覧を読めない'
  const isAnswered = reviewRows
    .filter(isRecord)
    .some(one => loginOf(one) === login && one.commit_id === sha && typeof one.submitted_at === 'string')

  return isAnswered ? 'この commit には、もう自分のレビューがある' : undefined
}

/** 検索の応答から PR の番号を取り出す。途中までしか返っていなければ undefined。 */
export function requestedNumbers(search: unknown): number[] | undefined {
  if (!isRecord(search) || search.incomplete_results !== false || !Array.isArray(search.items)) return undefined

  return search.items.filter(isRecord).flatMap(one => (typeof one.number === 'number' ? [one.number] : []))
}

const CHECK_ENV = /^(?:PATH|HOME|TMPDIR|LANG|LC_ALL|(?:https?|no|all)_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR)|npm_config_(?:registry|cache|cafile))$/i

/** check と npm に渡す環境変数。動かすのに要る名前だけを通し、認証情報を渡さない。 */
export function checkEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined && CHECK_ENV.test(entry[0])),
  )
}

/** 下読みに渡す観点。skills ディレクトリからの相対で、読む順に並べる。 */
export const VIEWPOINTS = [
  'testable-design/SKILL.md',
  'testable-design/references/*.md',
  'interface-design/SKILL.md',
  'domain-model/SKILL.md',
  'domain-model/reference/*.md',
  'secure-dev/SKILL.md',
  'secure-dev/references/*.md',
  'ui-principles/SKILL.md',
  'ui-principles/references/*.md',
]
