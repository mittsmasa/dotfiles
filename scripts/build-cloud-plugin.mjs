#!/usr/bin/env node
// chezmoi のソース (home/) から、クラウドのセッションで使う Claude Code プラグインを生成する。
// 正本は home/ 側。plugins/ は生成物なので直接編集しない。
//   node scripts/build-cloud-plugin.mjs          生成する
//   node scripts/build-cloud-plugin.mjs --check  生成物が正本と一致するか確かめる (不一致なら終了コード 1)
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const AGENTS = join(ROOT, 'home/dot_agents')
const SCRIPTS = join(ROOT, 'home/dot_claude/scripts')
const NAME = 'cloud-kit'
const OUT = join(ROOT, 'plugins', NAME)

// 手元の環境が前提のもの (chezmoi, playwright-cli) と、claude.ai に同名の skill があるもの (frontend-design) は入れない
const SKILLS = [
  'concise-japanese-writing', 'correct', 'domain-model', 'grilling', 'how', 'interface-design',
  'secure-dev', 'teach', 'testable-design', 'ui-principles', 'unslop', 'why',
]

// 手元の keychain, chezmoi, clone に依存する hook (fnox, chezmoi-sync, plan-review, self-review) は入れない
const HOOKS = {
  UserPromptSubmit: [{ scripts: ['explain-style-reminder.sh'] }],
  PreToolUse: [
    {
      matcher: 'Write|Edit|MultiEdit|NotebookEdit',
      scripts: ['concise-jp-reminder.sh', 'test-quality-reminder.sh', 'separation-of-concerns-reminder.sh'],
    },
    { matcher: 'Bash', scripts: [['concise-jp-reminder.sh', 'Bash(gh *)'], ['npx-redirect-hook.sh', 'Bash(npx *)']] },
  ],
}

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.name === 'node_modules' ? [] : e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])

/** chezmoi の接頭辞を外した名前と、実行権限の有無 */
function target(name) {
  const executable = name.startsWith('executable_')
  return { name: name.replace(/^executable_/, '').replace(/^dot_/, '.'), executable }
}

function put(src, dest, transform = s => s) {
  mkdirSync(dirname(dest), { recursive: true })
  const { name, executable } = target(dest.split('/').at(-1))
  const path = join(dirname(dest), name)
  writeFileSync(path, transform(readFileSync(src, 'utf8')))
  chmodSync(path, executable ? 0o755 : 0o644)
}

/** 変数が展開されるのは SKILL.md だけ。references は Claude が Read で開くので、言葉で場所を示す */
function rewritePaths(skill, isSkillMd) {
  const base = isSkillMd ? `\${CLAUDE_PLUGIN_ROOT}/skills/${skill}` : `<${skill} skill のディレクトリ>`
  return s => s.replaceAll(`~/.agents/skills/${skill}`, base)
}

function build(out) {
  rmSync(out, { recursive: true, force: true })
  for (const skill of SKILLS) {
    const dir = join(AGENTS, 'skills', skill)
    for (const file of walk(dir)) {
      const rel = relative(dir, file)
      const transform = rel.endsWith('.md') ? rewritePaths(skill, rel === 'SKILL.md') : undefined
      put(file, join(out, 'skills', skill, rel), transform)
    }
  }
  // skill 同梱ツールの依存は、手元と同じ lockfile で入れる
  for (const f of ['pnpm-lock.yaml', 'pnpm-workspace.yaml']) put(join(AGENTS, f), join(out, f))

  const used = new Set()
  const hooks = Object.fromEntries(Object.entries(HOOKS).map(([event, groups]) => [event, groups.map(g => ({
    ...(g.matcher && { matcher: g.matcher }),
    hooks: g.scripts.map(s => {
      const [script, cond] = [s].flat()
      used.add(script)
      return { type: 'command', command: `bash "\${CLAUDE_PLUGIN_ROOT}/scripts/${script}"`, ...(cond && { if: cond }) }
    }),
  }))]))
  const sources = readdirSync(SCRIPTS)
  for (const script of used) {
    const src = sources.find(f => target(f).name === script)
    if (!src) throw new Error(`hook のスクリプトが見つからない: ${script}`)
    put(join(SCRIPTS, src), join(out, 'scripts', src))
  }
  const json = (path, value) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
  }
  json(join(out, 'hooks/hooks.json'), { hooks })
  // version は書かない。書くと、番号を上げるまで更新が届かない
  json(join(out, '.claude-plugin/plugin.json'), {
    name: NAME,
    description: 'dotfiles の skills と hooks のうち、クラウドのセッションでも使うもの。scripts/build-cloud-plugin.mjs の生成物',
  })
}

const snapshot = dir => new Map(walk(dir).map(f => [relative(dir, f), `${statSync(f).mode & 0o111 ? 'x' : '-'}${readFileSync(f, 'utf8')}`]))

if (process.argv.includes('--check')) {
  const tmp = mkdtempSync(join(tmpdir(), 'cloud-plugin-'))
  build(join(tmp, NAME))
  const [want, got] = [snapshot(join(tmp, NAME)), snapshot(OUT)]
  rmSync(tmp, { recursive: true, force: true })
  const diff = [...new Set([...want.keys(), ...got.keys()])].filter(k => want.get(k) !== got.get(k))
  if (diff.length) {
    console.error(`plugins/${NAME} が古い。node scripts/build-cloud-plugin.mjs を流す:\n${diff.map(d => `  ${d}`).join('\n')}`)
    process.exit(1)
  }
  console.log('一致')
} else {
  build(OUT)
  console.log(`plugins/${NAME}: ${walk(OUT).length} files`)
}
