import { expect, test } from 'claude-code/testing'

import type { Finding } from '../types'
import {
  countLine,
  defaultBranchOf,
  fixList,
  fullNameOf,
  gateDecision,
  isCovered,
  parsePrCreate,
  shellCommands,
  workingDir,
} from './self-review-core'
import type { GateFacts } from './self-review-core'

// ---- reading the command ----

test('a lone gh pr create is read with its base and repository, in each way gh takes a flag', () => {
  expect(parsePrCreate('gh pr create --base main --title "a; b"')).toEqual({ base: 'main', cds: [], createsNothing: false })
  expect(parsePrCreate('gh pr create --base=develop')).toEqual({ base: 'develop', cds: [], createsNothing: false })
  expect(parsePrCreate('gh pr create -B release -R org/app')).toEqual({ base: 'release', repo: 'org/app', cds: [], createsNothing: false })
  expect(parsePrCreate('gh pr create -Bmain --repo=org/app')).toEqual({ base: 'main', repo: 'org/app', cds: [], createsNothing: false })
  expect(parsePrCreate('GH_DEBUG=1 gh pr create')).toEqual({ cds: [], createsNothing: false })
})

test('a gh pr create that creates nothing is marked so', () => {
  expect(parsePrCreate('gh pr create --dry-run')?.createsNothing).toBe(true)
  expect(parsePrCreate('gh pr create --help')?.createsNothing).toBe(true)
})

test('other commands, and gh pr create only as text, are not read as one', () => {
  expect(parsePrCreate('gh pr view 12')).toBe(undefined)
  expect(parsePrCreate('git status')).toBe(undefined)
  expect(parsePrCreate('cd app && gh pr view 12')).toBe(undefined)
  expect(parsePrCreate('echo "gh pr create" > note.txt')).toBe(undefined)
  expect(parsePrCreate("echo '$(gh pr create)'")).toBe(undefined)
  expect(parsePrCreate('cat <<EOF\ngh pr create\nEOF')).toBe(undefined)
})

test('a gh pr create with redirections, substitutions or a here-document is read with its flags', () => {
  expect(parsePrCreate('gh pr create --base main > out.txt 2>&1')).toEqual({ base: 'main', cds: [], createsNothing: false })
  expect(parsePrCreate('gh pr create &>/dev/null -B dev')).toEqual({ base: 'dev', cds: [], createsNothing: false })
  expect(parsePrCreate('gh pr create --body "$(cat body.md)" ')).toEqual({ cds: [], createsNothing: false })
  expect(parsePrCreate('gh pr create --body $(cat body.md) -B main')).toEqual({ base: 'main', cds: [], createsNothing: false })
  expect(parsePrCreate("gh pr create -B main --body-file - <<'EOF'\nfix; it's (done)\nEOF")).toEqual({ base: 'main', cds: [], createsNothing: false })
  expect(parsePrCreate('cat <<-END | gh pr create --body-file -\n\tbody\n\tEND')).toEqual({ cds: [], createsNothing: false })
})

test('a gh pr create inside a substitution or a subshell is read', () => {
  expect(parsePrCreate('url=$(gh pr create -B main)')).toEqual({ base: 'main', cds: [], createsNothing: false })
  expect(parsePrCreate('echo "made $(gh pr create)"')).toEqual({ cds: [], createsNothing: false })
  expect(parsePrCreate('echo `gh pr create`')).toEqual({ cds: [], createsNothing: false })
  expect(parsePrCreate('(cd app && gh pr create)')).toEqual({ cds: ['app'], createsNothing: false })
})

test('a gh pr create chained after other commands is read, with the cds typed before it', () => {
  expect(parsePrCreate('cd .workflow/x && gh pr create --base main --body-file b.md')).toEqual({
    base: 'main',
    cds: ['.workflow/x'],
    createsNothing: false,
  })
  expect(parsePrCreate('git push; gh pr create')).toEqual({ cds: [], createsNothing: false })
  expect(parsePrCreate('git push || GH_DEBUG=1 gh pr create -R org/app')).toEqual({ repo: 'org/app', cds: [], createsNothing: false })
  expect(parsePrCreate('cd a\ncd -P ../b && gh pr create | cat')).toEqual({ cds: ['a', '../b'], createsNothing: false })
  expect(parsePrCreate('cd && gh pr create & wait')).toEqual({ cds: ['~'], createsNothing: false })
})

test('of several gh pr create in a line, the first that creates something is read', () => {
  expect(parsePrCreate('gh pr create --dry-run && cd app && gh pr create -B dev')).toEqual({ base: 'dev', cds: ['app'], createsNothing: false })
  expect(parsePrCreate('gh pr create --help; gh pr create --dry-run')?.createsNothing).toBe(true)
})

test('gh runs in the hook cwd moved by each cd, with ~ for home and cd - left as it was', () => {
  expect(workingDir('/repo', [], '/home/me')).toBe('/repo')
  expect(workingDir('/repo', ['.workflow/x'], '/home/me')).toBe('/repo/.workflow/x')
  expect(workingDir('/repo', ['../other', 'sub'], '/home/me')).toBe('/other/sub')
  expect(workingDir('/repo', ['/abs', '-'], '/home/me')).toBe('/abs')
  expect(workingDir('/repo', ['~'], '/home/me')).toBe('/home/me')
  expect(workingDir('/repo', ['~/work/app'], '/home/me')).toBe('/home/me/work/app')
})

test('a line splits into its commands at each separator, quotes and backslashes undone', () => {
  expect(shellCommands(`a 'b c' "d \\"e\\"" f\\ g`)).toEqual([['a', 'b c', 'd "e"', 'f g']])
  expect(shellCommands(`a ''`)).toEqual([['a', '']])
  expect(shellCommands(`a && b || c; d | e & f\ng`)).toEqual([['a'], ['b'], ['c'], ['d'], ['e'], ['f'], ['g']])
  expect(shellCommands(`a "&& b" 'c; d'`)).toEqual([['a', '&& b', 'c; d']])
  expect(shellCommands(`a "b`)).toBe(undefined)
  expect(shellCommands(`a $(b`)).toBe(undefined)
  expect(shellCommands(`a )`)).toBe(undefined)
  expect(shellCommands(`a > b c 2>>d <e`)).toEqual([['a', 'c']])
  expect(shellCommands(`a2>b`)).toEqual([['a2']])
  expect(shellCommands(`a "x$(b "c")y" $((1 + 2))`)).toEqual([['b', 'c'], ['1', '+', '2'], [''], ['a', 'xy', '']])
  expect(shellCommands(`a <<<word b`)).toEqual([['a', 'b']])
})

// ---- which repository ----

test('the owner and name come out of ssh, scp-like and https remotes', () => {
  expect(fullNameOf('git@github.com:org/app.git')).toBe('org/app')
  expect(fullNameOf('https://github.com/org/app\n')).toBe('org/app')
  expect(fullNameOf('ssh://git@github.com/org/app.js.git')).toBe('org/app.js')
  expect(fullNameOf('/local/bare')).toBe('local/bare')
  expect(fullNameOf('not a url')).toBe(undefined)
})

test('a repository is covered by its owner or by its full name, and by nothing else', () => {
  expect(isCovered('org/app', ['org'])).toBe(true)
  expect(isCovered('org/app', ['other', 'org/app'])).toBe(true)
  expect(isCovered('org/app', ['org/web'])).toBe(false)
  expect(isCovered('orgx/app', ['org'])).toBe(false)
})

test('the default branch is read from origin/HEAD, and nothing from another remote', () => {
  expect(defaultBranchOf('origin/main\n')).toBe('main')
  expect(defaultBranchOf('upstream/main')).toBe(undefined)
  expect(defaultBranchOf('origin/')).toBe(undefined)
})

// ---- the gate ----

const facts = (over: Partial<GateFacts> = {}): GateFacts => ({
  pr: { cds: [], createsNothing: false },
  fullName: 'org/app',
  sources: ['org'],
  base: 'main',
  commits: ['c3', 'c2', 'c1'],
  marked: [],
  invoke: 'node self-review.ts',
  ...over,
})

test('a branch with no result is stopped, and the reason says how to pre-read it against its base', () => {
  const decision = gateDecision(facts())

  expect(decision.kind).toBe('deny')
  expect(decision.kind === 'deny' && decision.reason).toContain('node self-review.ts prepare --base main')
  expect(decision.kind === 'deny' && decision.reason).toContain('skip --reason')
})

test('a result for HEAD, or for a commit before it on the branch, lets the pull request through', () => {
  expect(gateDecision(facts({ marked: ['c3'] }))).toEqual({ kind: 'pass' })
  expect(gateDecision(facts({ marked: ['c1'] }))).toEqual({ kind: 'pass' })
})

test('a result for a commit already in the base does not count', () => {
  expect(gateDecision(facts({ marked: ['c0'] })).kind).toBe('deny')
})

test('other commands, commands that create nothing, and repositories outside the sources pass', () => {
  expect(gateDecision(facts({ pr: undefined }))).toEqual({ kind: 'pass' })
  expect(gateDecision(facts({ pr: { cds: [], createsNothing: true } }))).toEqual({ kind: 'pass' })
  expect(gateDecision(facts({ fullName: 'me/dotfiles' }))).toEqual({ kind: 'pass' })
  expect(gateDecision(facts({ fullName: undefined }))).toEqual({ kind: 'pass' })
})

test('a branch with nothing over its base passes: gh reports that itself', () => {
  expect(gateDecision(facts({ commits: [] }))).toEqual({ kind: 'pass' })
})

test('with no base to diff against, the gate stops and asks for one', () => {
  const noBase = gateDecision(facts({ base: undefined }))
  const noRef = gateDecision(facts({ commits: undefined }))

  expect(noBase.kind === 'deny' && noBase.reason).toContain('prepare --base <base>')
  expect(noRef.kind === 'deny' && noRef.reason).toContain('git fetch origin main')
})

// ---- the list of fixes ----

const finding = (over: Partial<Finding>): Finding => ({
  id: 'f1',
  severity: 'recommended',
  isUnsure: false,
  file: 'src/a.ts',
  line: 3,
  reason: 'r',
  comment: 'c',
  source: 'behavior',
  isAdopted: true,
  ...over,
})

test('the count line names every severity in order, zero included', () => {
  expect(countLine([finding({ severity: 'suggestion' }), finding({})])).toBe('blocker 0 / recommended 1 / suggestion 1')
})

test('the list puts blockers first and marks what the reviewer could not settle', () => {
  const text = fixList({
    key: 'org/app#self',
    headSha: 'abcdef0123',
    findings: [
      finding({ severity: 'suggestion', file: 'b.ts', line: undefined, reason: 'same', comment: 'same' }),
      finding({ severity: 'blocker', isUnsure: true, reason: 'breaks', comment: 'add a guard' }),
    ],
    humanReview: ['spec'],
    checked: [],
    skipped: ['PR の会話と checks（PR 作成前のため無し）'],
  })

  expect(text.indexOf('[blocker] src/a.ts:3（要確認）')).toBeLessThan(text.indexOf('[suggestion] b.ts'))
  expect(text).toContain('直し方: add a guard')
  expect(text).not.toContain('直し方: same')
  expect(text).toContain('## 人が見るべき点')
  expect(text).not.toContain('## 確かめたこと')
  expect(text).toContain('PR 作成前のため無し')
})

test('a clean result says there is nothing to fix', () => {
  const text = fixList({ key: 'org/app#self', headSha: 'abc', findings: [], humanReview: [], checked: [], skipped: [] })

  expect(text).toContain('blocker 0 / recommended 0 / suggestion 0')
  expect(text).toContain('指摘はありません。')
})
