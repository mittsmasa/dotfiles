// The decisions of the self-review: which `gh pr create` to stop, which
// repository is covered, whether a result already stands for the branch, and
// how the result reads as a list of fixes. Pure: self-review.ts runs git and
// reads the files.
import type { Finding, Review, Severity } from '../types'

/** What a `gh pr create` asks for, as far as the gate cares. */
export type PrCreate = {
  /** `--base` / `-B`, as typed. */
  base?: string
  /** `--repo` / `-R`, as typed. */
  repo?: string
  /** The `cd` targets typed before it in the same line, in order, as typed. */
  cds: string[]
  /** `--dry-run`, `--help`: nothing is created. */
  createsNothing: boolean
}

/**
 * The simple commands of a shell line, each as its words with quotes and
 * backslashes undone, split at `&&`, `||`, `;`, `|`, `&` and newlines. The
 * commands inside `$(...)`, `(...)` and backquotes come out as commands of
 * their own, in and out of double quotes; a redirection drops its target and
 * a here-document its body. Undefined when a quote or a substitution is left
 * open, or a `)` closes nothing.
 */
export function shellCommands(command: string): string[][] | undefined {
  type Frame = { words: string[]; word: string; hasWord: boolean; quote?: "'" | '"'; closer?: ')' | '`'; dropNext: boolean }
  const commands: string[][] = []
  const heredocs: { delimiter: string; tabs: boolean }[] = []
  const open = (closer?: ')' | '`'): Frame => ({ words: [], word: '', hasWord: false, ...(closer ? { closer } : {}), dropNext: false })
  const frames: Frame[] = [open()]
  const top = () => frames[frames.length - 1] as Frame
  const endWord = (frame: Frame) => {
    if (frame.hasWord) {
      if (frame.dropNext) frame.dropNext = false
      else frame.words.push(frame.word)
    }
    frame.word = ''
    frame.hasWord = false
  }
  const endCommand = (frame: Frame) => {
    endWord(frame)
    if (frame.words.length > 0) commands.push(frame.words)
    frame.words = []
  }
  const close = () => {
    endCommand(top())
    frames.pop()
    top().hasWord = true
  }
  let i = 0
  const readDelimiter = () => {
    let delimiter = ''
    let quote: string | undefined
    while (i < command.length && (command[i] === ' ' || command[i] === '\t')) i++
    for (; i < command.length; i++) {
      const char = command[i] as string
      if (quote) {
        if (char === quote) quote = undefined
        else delimiter += char
      } else if (char === "'" || char === '"') quote = char
      else if (char === '\\') delimiter += command[++i] ?? ''
      else if (' \t\n;&|<>()'.includes(char)) break
      else delimiter += char
    }
    i--

    return delimiter
  }
  const skipHeredocs = () => {
    let at = i + 1
    for (const { delimiter, tabs } of heredocs.splice(0)) {
      while (at <= command.length) {
        const end = command.indexOf('\n', at) < 0 ? command.length : command.indexOf('\n', at)
        const line = command.slice(at, end)
        at = end + 1
        if ((tabs ? line.replace(/^\t+/, '') : line) === delimiter) break
      }
    }
    i = at - 1
  }
  for (; i < command.length; i++) {
    const frame = top()
    const char = command[i] as string
    const next = command[i + 1]
    if (frame.quote === "'") {
      if (char === "'") frame.quote = undefined
      else frame.word += char
    } else if (frame.quote === '"') {
      if (char === '"') frame.quote = undefined
      else if (char === '\\' && next !== undefined && '"\\$`'.includes(next)) frame.word += command[++i]
      else if (char === '$' && next === '(') {
        frames.push(open(')'))
        i++
      } else if (char === '`') frames.push(open('`'))
      else frame.word += char
    } else if (char === "'" || char === '"') {
      frame.quote = char
      frame.hasWord = true
    } else if (char === '\\') {
      if (next !== undefined) frame.word += command[++i]
      frame.hasWord = true
    } else if (char === ' ' || char === '\t') {
      endWord(frame)
    } else if (char === '<' || char === '>' || (char === '&' && next === '>')) {
      if (frame.hasWord && /^\d+$/.test(frame.word)) frame.hasWord = false
      endWord(frame)
      let operator = char
      while (i + 1 < command.length && '<>&|'.includes(command[i + 1] as string)) operator += command[++i]
      if (operator === '<<') {
        const tabs = command[i + 1] === '-'
        if (tabs) i++
        i++
        heredocs.push({ delimiter: readDelimiter(), tabs })
      } else {
        frame.dropNext = true
      }
    } else if (';&|\n'.includes(char)) {
      endCommand(frame)
      if (char === '\n' && heredocs.length > 0) skipHeredocs()
    } else if (char === '$' && next === '(') {
      frames.push(open(')'))
      i++
    } else if (char === '(') {
      frames.push(open(')'))
    } else if (char === ')') {
      if (frame.closer !== ')') return undefined
      close()
    } else if (char === '`') {
      if (frame.closer === '`') close()
      else frames.push(open('`'))
    } else {
      frame.word += char
      frame.hasWord = true
    }
  }
  if (frames.length !== 1 || top().quote !== undefined) return undefined
  endCommand(top())

  return commands
}

/** The value of a flag that takes one: `--long v`, `--long=v`, `-s v`, `-sv`. */
function flagValue(words: readonly string[], long: string, short: string): string | undefined {
  for (let i = 0; i < words.length; i++) {
    const one = words[i] as string
    if (one === '--') return undefined
    if (one === long || one === short) return words[i + 1]
    if (one.startsWith(`${long}=`)) return one.slice(long.length + 1)
    if (one.startsWith(short) && !one.startsWith('--') && one.length > short.length) {
      return one.slice(one[short.length] === '=' ? short.length + 1 : short.length)
    }
  }

  return undefined
}

/** The command's words after its `NAME=value` prefixes: `GH_TOKEN=x gh pr create` still runs gh. */
const withoutAssignments = (words: readonly string[]) => words.slice(Math.max(0, words.findIndex(one => !/^[A-Za-z_]\w*=/.test(one))))

/** The directory a `cd` names, as typed; `~` for a bare `cd`. */
const cdTarget = (args: readonly string[]) => args.find(one => !/^-[LPe@]+$/.test(one)) ?? '~'

/**
 * A `gh pr create` in the line, read, with the `cd`s typed before it; undefined
 * when no command of the line is one. A line with several takes the first that
 * creates something.
 */
export function parsePrCreate(command: string): PrCreate | undefined {
  const commands = shellCommands(command.trim())
  if (!commands) return undefined
  const cds: string[] = []
  const found: PrCreate[] = []
  for (const words of commands) {
    const [name, ...args] = withoutAssignments(words)
    if (name === 'cd') {
      cds.push(cdTarget(args))
      continue
    }
    const [pr, create, ...rest] = args
    if (name !== 'gh' || pr !== 'pr' || create !== 'create') continue
    const base = flagValue(rest, '--base', '-B')
    const repo = flagValue(rest, '--repo', '-R')
    found.push({
      ...(base ? { base } : {}),
      ...(repo ? { repo } : {}),
      cds: [...cds],
      createsNothing: rest.some(one => one === '--dry-run' || one === '--help' || one === '-h'),
    })
  }

  return found.find(one => !one.createsNothing) ?? found[0]
}

/**
 * The directory gh runs in: the hook's cwd moved by each `cd` typed before it.
 * `cd -` cannot be followed and leaves the directory as it was.
 */
export function workingDir(cwd: string, cds: readonly string[], home: string): string {
  return cds.reduce((dir, one) => {
    if (one === '-') return dir
    if (one === '~') return home
    if (one.startsWith('~/')) return joinPath(home, one.slice(2))

    return joinPath(dir, one)
  }, cwd)
}

/** An absolute path, or one relative to `dir`, with its `.` and `..` folded. */
function joinPath(dir: string, path: string): string {
  const parts: string[] = []
  for (const part of `${path.startsWith('/') ? '' : dir}/${path}`.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }

  return `/${parts.join('/')}`
}

/** `owner/repo` of a GitHub remote URL (ssh, scp-like or https). */
export function fullNameOf(remote: string): string | undefined {
  const match = /[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote.trim())
  if (!match) return undefined
  const [, owner, repo] = match as unknown as [string, string, string]

  return [owner, repo].every(one => one !== '.' && one !== '..') ? `${owner}/${repo}` : undefined
}

/** Whether the config's `sources` (owners or `owner/repo`) take in this repository. */
export function isCovered(fullName: string, sources: readonly string[]): boolean {
  const owner = fullName.split('/')[0]

  return sources.some(one => one === fullName || one === owner)
}

/** The branch name `refs/remotes/origin/HEAD` points at, from `git symbolic-ref --short`. */
export function defaultBranchOf(symbolicRef: string): string | undefined {
  const name = symbolicRef.trim()

  return name.startsWith('origin/') && name.length > 'origin/'.length ? name.slice('origin/'.length) : undefined
}

/** The key the reviewer is told and its result must carry: no pull request number exists yet. */
export const selfKey = (fullName: string) => `${fullName}#self`

export type GateFacts = {
  pr: PrCreate | undefined
  fullName: string | undefined
  sources: readonly string[]
  /** The base branch, from the command or `origin/HEAD`; undefined when neither says. */
  base: string | undefined
  /** `git rev-list origin/<base>..HEAD`; undefined when that cannot be listed. */
  commits: readonly string[] | undefined
  /** The commits with an accepted result or a skip mark. */
  marked: readonly string[]
  /** How the session runs the script: `<node> <script>`. */
  invoke: string
}

export type GateDecision = { kind: 'pass' } | { kind: 'deny'; reason: string }

/**
 * Lets the pull request be opened when a commit of this branch, not yet in its
 * base, has an accepted result or a skip mark. A commit after it passes too:
 * fixing the findings moves HEAD, and asking again for each fix never ends.
 */
export function gateDecision(facts: GateFacts): GateDecision {
  const { pr, fullName, base, commits } = facts
  if (!pr || pr.createsNothing) return { kind: 'pass' }
  // Another owner's repository, or one with no GitHub origin: not this gate's.
  if (!fullName || !isCovered(fullName, facts.sources)) return { kind: 'pass' }
  if (base === undefined) {
    return deny(`base ブランチが決まりません（gh pr create に --base が無く、origin/HEAD もありません）。base を指定して下読みしてください。\n${steps(facts.invoke, '<base>')}`)
  }
  if (commits === undefined) {
    return deny(`origin/${base} が手元にありません。git fetch origin ${base} のあと、下読みしてください。\n${steps(facts.invoke, base)}`)
  }
  // Nothing to review: gh says so itself.
  if (commits.length === 0) return { kind: 'pass' }
  if (commits.some(sha => facts.marked.includes(sha))) return { kind: 'pass' }

  return deny(`このブランチ（${fullName}、base ${base}）には、まだ下読みの結果がありません。PR を作る前に下読みしてください。\n${steps(facts.invoke, base)}`)
}

const deny = (body: string): GateDecision => ({ kind: 'deny', reason: `pr-review-inbox のセルフレビュー: ${body}` })

function steps(invoke: string, base: string): string {
  return [
    '手順:',
    `1. このリポジトリで ${invoke} prepare --base ${base} を実行する`,
    '2. 出力された依頼文ファイルを Read し、その中身をそのまま prompt にして general-purpose の subagent を 1 つ起動する。subagent が結果を書き終えるまで待つ',
    `3. ${invoke} report を実行し、出力された修正リストをユーザーに見せる`,
    '4. blocker を直す。recommended を直さないなら、その理由を PR 本文に書く',
    '5. もう一度 gh pr create を実行する',
    `下読みを飛ばすのは、ユーザーがそう指示したときだけにしてください: ${invoke} skip --reason "<理由>"`,
    '/review-inbox を打った受付セッションでは subagent が動きません。別のセッションで下読みするか、skip するかをユーザーに聞いてください。',
  ].join('\n')
}

// ---- the list of fixes ----

const ORDER: readonly Severity[] = ['blocker', 'recommended', 'suggestion']

const placeOf = (finding: Pick<Finding, 'file' | 'line'>) =>
  finding.file === undefined ? '（場所なし）' : finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`

/** The count line: every severity, in order, zero included. */
export function countLine(findings: readonly Pick<Finding, 'severity'>[]): string {
  return ORDER.map(severity => `${severity} ${findings.filter(one => one.severity === severity).length}`).join(' / ')
}

/** An accepted result as the session shows it: the counts, then the findings by severity. */
export function fixList(review: Pick<Review, 'key' | 'headSha' | 'findings' | 'humanReview' | 'checked' | 'skipped'>): string {
  const sorted = ORDER.flatMap(severity => review.findings.filter(one => one.severity === severity))
  const section = (title: string, items: readonly string[] | undefined) =>
    items && items.length > 0 ? [`## ${title}`, ...items.map(one => `- ${one}`), ''] : []

  return [
    `# セルフレビュー: ${review.key} @ ${review.headSha.slice(0, 7)}`,
    '',
    countLine(review.findings),
    '',
    ...(sorted.length > 0
      ? [
          '## 指摘',
          ...sorted.flatMap(one => [
            `- [${one.severity}] ${placeOf(one)}${one.isUnsure ? '（要確認）' : ''}`,
            `  - 理由: ${one.reason}`,
            ...(one.comment !== one.reason ? [`  - 直し方: ${one.comment}`] : []),
          ]),
          '',
        ]
      : ['指摘はありません。', '']),
    ...section('人が見るべき点', review.humanReview),
    ...section('確かめたこと', review.checked),
    ...section('省いたもの', review.skipped),
  ]
    .join('\n')
    .trimEnd()
}
