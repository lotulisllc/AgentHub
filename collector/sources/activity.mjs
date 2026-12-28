// What agents at work have running: tests, a build or another command, and whether that gets anywhere. It tells a long
// silence that is work from one that is not. Seen from the outside only: which processes an agent started, the processor
// time they use, and whether the files they write their output to grow. Nothing in those files is read. macOS and Linux.
import { readlinkSync, statSync } from 'node:fs'
import { run } from '../util.mjs'
import { inside } from './git.mjs'

const SHELL = /^(-?(ba|z|da|fi|k)?sh|sandbox-exec|bwrap|codex-linux-sandbox|timeout|nice|env|xargs|time|sudo|script)$/, VIA = /^(node|nodejs|python[\d.]*|ruby|npx|bunx|uvx|pipx|php|perl|deno)$/
const TESTS = /^(vitest|jest|mocha|ava|karma|cypress|pytest|py\.test|unittest|tox|nox|rspec|phpunit|ctest|behave|nose2|bats)$/, WITH = /^(npm|pnpm|yarn|bun|cargo|go|dotnet|mvn|mvnw|gradle|gradlew|mix|swift|deno|flutter|dart|zig|bazel|make|xcodebuild|rake|bundle|playwright|poetry|just)$/
const BUILDS = /^(tsc|webpack|vite|rollup|esbuild|cmake|ninja|make|gcc|g\+\+|clang|clang\+\+|cc1|cc1plus|rustc|javac|swiftc|swift-frontend|ld|xcodebuild)$/, SERVES = /^(dev|serve|server|start|watch|preview|runserver|logs?|tail)$/
const HELPER = /(^|[^a-z])(mcp|lsp|language-server|tsserver)([^a-z]|$)/i
const base = (w) => w.split(/[\\/]/).pop().replace(/(.)@[\w.^~-]+$/, '$1').replace(/\.(c|m)?js$|\.exe$|\.py$/, '')
/**
 * What a command line is: { kind: tests | build | server | helper | shell | command, name }. The name is the program's own, with at
 * most a word from the lists above: nothing else that was typed, no file and no folder, for those can be private.
 */
export function kindOf(line) {
  const all = line.trim().split(/\s+/).slice(0, 40), words = all.map(base); let i = 0
  if (SHELL.test(words[0]) || /^-/.test(words[0])) return { kind: 'shell', name: 'a command' }
  // A path with a space in it is cut there, and what is left may be a folder's name: only a program in a folder for programs is named.
  const own = /^[\w.+-]{1,30}$/.test(words[0]) && (!/[\\/]/.test(all[0]) || /[\\/](s?bin|\.bin|libexec)[\\/][^\\/]+$/.test(all[0])) ? words[0] : 'a command'
  if (VIA.test(words[0])) {
    const flags = all.slice(1, 9); if (/^(node|bun|deno)$/.test(words[0]) && flags.includes('--test')) return { kind: flags.includes('--watch') ? 'server' : 'tests', name: `${words[0]} --test` }
    i = 1; while (i < words.length && /^-/.test(all[i]) && all[i] !== '-m') i += 1
    if (all[i] === '-m') i += 1
    if (!words[i]) return { kind: 'command', name: own }
  }
  let prog = words[i]; if (/^(npm|pnpm|yarn)-cli$/.test(prog)) prog = prog.slice(0, -4)
  const rest = all.slice(i + 1, i + 8), word = (f) => { for (const w of rest) { const m = f.exec(w); if (m) return m[1] } return null }, name = WITH.test(prog) ? prog : own
  const exec = (/^(npm|pnpm|yarn|bun|bundle)$/.test(prog) && /^(exec|x|dlx)$/.test(rest[0])) || (/^(uv|poetry|pipenv|pdm|hatch)$/.test(prog) && rest[0] === 'run') ? all.slice(i + 2).findIndex((w) => !/^-/.test(w)) : -1; if (exec >= 0) return kindOf(all.slice(i + 2 + exec).join(' '))
  const stays = rest.some((w) => /(^|[:-])watch(All)?$/.test(w)) || (BUILDS.test(prog) && rest.includes('-w') && prog !== 'make'), found = (kind, n) => ({ kind: stays ? 'server' : kind, name: n }) // it goes on until somebody ends it
  if (TESTS.test(prog)) return found('tests', prog)
  if (WITH.test(prog)) {
    const t = word(/^(tests?|t|e2e|check|spec)([:-][\w:-]+)?$/) || word(/^[\w-]+[:-](test)$/); if (t) return found('tests', `${prog} ${t}`)
    const b = word(/^(build|compile|install|ci|i|add|package|assemble)([:-][\w:-]+)?$/); if (b) return found('build', `${prog} ${b}`)
  }
  if (HELPER.test(prog)) return { kind: 'helper', name }
  const verb = rest[rest.indexOf('run') + 1], /* what a program is told to do: its first word, or the one after "run" */ serves = SERVES.test(verb || '') ? verb : null; if ((serves && !/^(git|grep|rg|sed|find)$/.test(prog)) || prog === 'vite') return prog === 'vite' && rest.includes('build') ? found('build', prog) : { kind: 'server', name: serves ? `${name} ${serves}` : name }
  if (BUILDS.test(prog)) return found('build', prog)
  return { kind: 'command', name }
}
/** "[[days-]hours:]minutes:seconds" as seconds. */
export const seconds = (s) => { const [d, t] = s.includes('-') ? s.split('-') : [0, s]; return Number(d) * 86400 + t.split(':').reduce((n, x) => n * 60 + Number(x), 0) }
export async function processes() {
  const r = await run('ps', ['-axww', '-o', 'pid=,ppid=,etime=,time=,command='], { env: { ...process.env, LC_ALL: 'C' }, timeout: 20000 }); if (!r.ok) throw new Error(`The processes could not be read: ${r.err}`)
  const all = r.out.split('\n').flatMap((l) => { const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(l); return m ? [{ pid: Number(m[1]), parent: Number(m[2]), age: seconds(m[3]), cpu: seconds(m[4]), line: m[5] }] : [] })
  latest = { at: Date.now(), all }; return all
}
/** The last look at the processes when that is recent, or a new one: for what does not need the newest. */
let latest = null
const lately = async () => latest && Date.now() - latest.at < 6000 ? latest.all : processes()
/** For these processes: the folder each is in, and the files their output goes to. */
export async function filesOf(pids) {
  const out = new Map(pids.map((p) => [p, { cwd: '', files: [] }])); if (!pids.length) return out
  if (process.platform === 'linux') { for (const p of pids) for (const k of ['cwd', 'fd/1', 'fd/2']) try { const at = readlinkSync(`/proc/${p}/${k}`); if (k === 'cwd') out.get(p).cwd = at; else if (at.startsWith('/') && !at.startsWith('/dev/')) out.get(p).files.push(at) } catch { /* gone, or not ours */ } return out }
  const r = await run('lsof', ['-w', '-a', '-p', pids.join(','), '-d', 'cwd,1,2', '-Fpfn'], { timeout: 8000 }); let p, f
  for (const l of r.out.split('\n')) { if (l[0] === 'p') p = out.get(Number(l.slice(1))); if (l[0] === 'f') f = l.slice(1); if (l[0] === 'n' && p) { if (f === 'cwd') p.cwd = l.slice(1); else if (l[1] === '/' && !l.startsWith('n/dev/')) p.files.push(l.slice(1)) } }
  return out
}
const SPAN = 60000, BUSY = 0.002, /* of one core: next to nothing, yet more than a program that only waits */ down = (t, to) => Math.floor(t / to) * to, WORK = ['tests', 'build', 'command', 'shell']
/** The processes as a tree: what is under one, and the commands it started, each as a list of processes with what they are. */
function treeOf(all) {
  const kids = new Map(); for (const p of all) kids.set(p.parent, [...(kids.get(p.parent) || []), p])
  const under = (pid, seen = new Set()) => (kids.get(pid) || []).flatMap((p) => seen.has(p.pid) ? [] : (seen.add(p.pid), [p, ...under(p.pid, seen)]))
  /** One command: the process that began it and all under it. */
  const command = (top) => {
    const list = [top, ...under(top.pid)], kinds = new Map(list.map((p) => [p.pid, kindOf(p.line)])), sub = (p) => under(p.pid).map((x) => x.pid)
    for (const p of list) if (kinds.get(p.pid).kind === 'server') for (const x of sub(p)) kinds.set(x, kinds.get(p.pid)) // what a server started is part of it
    // A shell is what it was started for.
    for (const p of list) if (kinds.get(p.pid).kind === 'shell') { const does = sub(p).map((x) => kinds.get(x)).filter((k) => k && k.kind !== 'shell'); for (const kind of ['helper', 'server']) if (does.length && does.every((k) => k.kind === kind || k.kind === 'helper')) { kinds.set(p.pid, does.find((k) => k.kind === kind)); break } }
    return list.map((p) => ({ ...p, ...kinds.get(p.pid) }))
  }
  /** The commands an agent started: not its own helpers, which begin with it and stay. Tests and builds are never helpers. */
  const commands = (root) => (kids.get(root.pid) || []).filter((top) => { const k = kindOf(top.line).kind; return k !== 'helper' && !(k === 'command' && root.age - top.age < 10) }).map(command)
  return { kids, commands, command }
}
const first = (list) => [...WORK, 'server'].flatMap((k) => list.filter((p) => p.kind === k))[0]
/**
 * A reader of what agents have running. `working` gives the ones at work: [{ source, id, pid, cwd, at }], `at` when the agent was last heard, pid null for a chat
 * that shares its program with others (Codex in VS Code): its commands are then told by their folder.
 */
export function activityReader(working, { ps = processes, look = filesOf, size = (p) => { const s = statSync(p); return s.isFile() ? s.size : null } } = {}) {
  const known = new Map(), places = new Map(); let read = 0 // agent and command -> what was seen of it; process -> its folder and output files
  return async (now = Date.now()) => {
    const agents = working(), items = [], slept = read && now - read > SPAN ? now - read : 0; read = now; if (!agents.length || process.platform === 'win32') { known.clear(); places.clear(); return { items, problems: [] } }
    const all = await ps(), byPid = new Map(all.map((p) => [p.pid, p])), { kids, commands, command } = treeOf(all), keys = new Set()
    for (const p of places.keys()) if (!byPid.has(p)) places.delete(p)
    const place = async (list) => { const fresh = list.filter((p) => !places.has(p.pid)); if (fresh.length) for (const [pid, at] of await look(fresh.map((p) => p.pid))) places.set(pid, at) }
    const servers = all.filter((p) => /(^|[\\/])codex(\.exe)?\s.*\bapp-server\b/.test(p.line)), shared = agents.filter((a) => !a.pid)
    const loose = shared.length ? servers.flatMap((s) => (kids.get(s.pid) || []).filter((p) => kindOf(p.line).kind === 'shell')) : []; await place(loose)
    /** How one command of an agent stands: { best, waits, moved, proof }, or null when it is nothing but a helper. */
    async function stand(key, list, last) {
      const fresh = !known.has(key), was = known.get(key) || { cpu: new Map(), gains: [], sizes: new Map(), waits: new Set(), moved: now, looked: 0 }; known.set(key, was); keys.add(key)
      was.moved = Math.min(now, was.moved + slept) // the computer was asleep: that is no standing still
      // What an agent waits for began after the agent was last heard, and stays its own when the agent tells more meanwhile.
      // An older command is in the background (Claude Code keeps a git of its own, for one).
      was.waits = new Set(list.filter((p) => was.waits.has(p.pid) || now - p.age * 1000 > last - 30000).map((p) => p.pid))
      const mine = list.filter((p) => was.waits.has(p.pid)), awaited = first(mine), best = awaited || first(list); if (!best) return null
      // A server that waits for visitors, for one, is no sign of work: only what an agent waits for counts.
      const real = (awaited ? mine : list).filter((p) => WORK.includes(p.kind)); let gain = 0, moved = false
      for (const p of real) { const had = was.cpu.get(p.pid); if (had === undefined) moved = true; gain += Math.max(0, p.cpu - (had ?? p.cpu)) }
      was.cpu = new Map(real.map((p) => [p.pid, p.cpu])); was.gains = [...was.gains.filter((g) => now - g.at < SPAN), { at: now, gain }]
      const span = Math.max(10000, now - was.gains[0].at) / 1000; if (was.gains.reduce((n, g) => n + g.gain, 0) / span > BUSY) moved = true
      if (!moved && now - was.looked > 15000) {
        was.looked = now; await place(real); const files = new Set(real.flatMap((p) => places.get(p.pid)?.files || [])), sizes = new Map()
        for (const f of files) try { const n = size(f); if (n !== null) sizes.set(f, n) } catch { /* gone */ }
        for (const [f, n] of sizes) if (was.sizes.has(f) && was.sizes.get(f) !== n) moved = true
        was.sizes = sizes
      }
      if (moved) { was.moved = now; if (!fresh) was.proof = true }
      return { best, awaited: !!awaited, works: best.kind !== 'server', moved: was.moved, gets: now - was.moved < 2 * SPAN, proof: was.proof === true }
    }
    for (const a of agents) {
      const key = `${a.source}|${a.id}`, last = new Date(a.at || 0).getTime() || 0; let list
      if (a.pid) { const root = byPid.get(a.pid); if (!root) continue; list = commands(root) } else {
        if (!servers.length || shared.filter((x) => inside(x.cwd, a.cwd) || inside(a.cwd, x.cwd)).length > 1) continue // two chats in one folder: whose it is cannot be told
        list = loose.filter((p) => inside(places.get(p.pid)?.cwd, a.cwd)).map(command)
      }
      const all = []; for (const c of list) { const s = await stand(`${key}|${c[0].pid}`, c, last); if (s) all.push(s) }
      // Told is the command that gets on, if any does. One in the background counts only while it does, a server when there is nothing else.
      const pick = (l) => { const b = first(l.map((s) => ({ kind: s.best.kind, s }))); return b?.s }, waits = all.filter((s) => s.awaited && s.works)
      const it = pick(waits.filter((s) => s.gets)) || waits.sort((x, y) => y.moved - x.moved)[0] || pick(all.filter((s) => !s.awaited && s.works && s.proof && s.gets)) || pick(all.filter((s) => s.awaited))
      items.push({ source: a.source, id: a.id, ...(it ? { kind: it.best.kind === 'shell' ? 'command' : it.best.kind, name: it.best.name, since: down(now - it.best.age * 1000, 10000), moved: down(it.moved, 30000) } : { kind: null, name: null, since: null, moved: null }) })
    }
    for (const k of known.keys()) if (!keys.has(k)) known.delete(k)
    return { items, problems: [] }
  }
}

// AIs that were opened in a terminal and keep no record this program can read: what is known is that they run, and where.
const TERMINAL = { grok: 'Grok', gemini: 'Gemini', muse: 'Meta', opencode: 'OpenCode', aider: 'Aider', goose: 'Goose', crush: 'Crush', amp: 'Amp', qwen: 'Qwen Code', droid: 'Droid', copilot: 'Copilot', 'cursor-agent': 'Cursor' }
/** Which AI a command line is, or null. `more`: [name, command] of each that the person added. */
export function aiOf(line, more = []) {
  const all = line.trim().split(/\s+/), words = all.slice(0, 2).map(base), via = VIA.test(words[0]) && !/^-/.test(all[1] || '-')
  for (const [name, [first, ...rest]] of more) {
    const own = base(first); if (VIA.test(own) && !rest.length) continue
    const tail = line.startsWith(`${first} `) || line === first ? line.slice(first.length) : own === words[0] ? line.trim().slice(all[0].length) : via && own === words[1] ? all.slice(2).map((w) => ` ${w}`).join('') : null // the last: a script that names its own program
    if (tail !== null && `${tail.trim()} `.startsWith(rest.length ? `${rest.join(' ')} ` : '')) return name
  }
  const name = (via ? words[1] : words[0])?.replace(/^muse-bin-.*/, 'muse'); return Object.hasOwn(TERMINAL, name) ? TERMINAL[name] : null
}
/** A reader of those AIs, as sessions. `own` gives the processes of the hub's tasks: what those start is not shown again. */
export function terminalReader({ own = () => [], more = () => [], ps = lately, look = filesOf } = {}) {
  const known = new Map()
  return async (now = Date.now()) => {
    const items = []; if (process.platform === 'win32') return { items, problems: [] }
    const all = await ps(), names = more(), byPid = new Map(all.map((p) => [p.pid, p])), mine = new Set(own()), found = new Map(all.flatMap((p) => { const ai = aiOf(p.line, names); return ai ? [[p.pid, ai]] : [] }))
    /** Whether this process belongs to a task, or to an AI that is listed itself. */
    const within = (p) => { for (let at = p, n = 0; at && n < 50; at = byPid.get(at.parent), n += 1) if (mine.has(at.pid) || (at !== p && found.has(at.pid))) return true; return false }
    const { kids, commands } = treeOf(all), used = (p, n = 0) => p.cpu + (n < 20 ? (kids.get(p.pid) || []).reduce((s, k) => s + used(k, n + 1), 0) : 0)
    const list = all.filter((p) => found.has(p.pid) && !within(p)), fresh = list.filter((p) => !known.has(p.pid) || known.get(p.pid).line !== p.line), places = fresh.length ? await look(fresh.map((p) => p.pid)) : new Map()
    for (const p of fresh) known.set(p.pid, { line: p.line, began: down(now - p.age * 1000, 1000), cwd: places.get(p.pid)?.cwd || '', gains: [], cpu: null, at: now, had: null })
    for (const k of known.keys()) if (!list.some((p) => p.pid === k)) known.delete(k)
    for (const p of list) {
      const k = known.get(p.pid), list = commands(p).filter(([top]) => !found.has(top.pid)).flat(), runs = list.filter((c) => WORK.includes(c.kind)).map((c) => c.pid), cpu = used(p) - list.reduce((n, c) => n + c.cpu, 0), /* the AI's own, without its commands */ began = k.had !== null && runs.some((c) => !k.had.has(c)); k.had = new Set(runs)
      k.gains = [...k.gains.filter((g) => now - g.at < SPAN), { at: now, gain: Math.max(0, cpu - (k.cpu ?? cpu)) }]; k.cpu = cpu
      const busy = began || k.gains.reduce((n, g) => n + g.gain, 0) / (Math.max(3000, now - k.gains[0].at) / 1000) > 0.05; if (busy) k.at = now // a command that stands still is no sign of life
      const agent = found.get(p.pid); if (!k.cwd) continue
      items.push({ agent, id: `${p.pid}-${k.began}`, pid: p.pid, title: `${agent} in ${k.cwd.split('/').filter(Boolean).pop() || '/'}`, cwd: k.cwd, state: busy || runs.length ? 'working' : 'idle', where: 'terminal', now: null, last: 'It keeps no record that can be read here, so whether it works is told by its use of the processor', at: down(k.at, 30000), repeats: 0, reads: null })
    }
    return { items, problems: [] }
  }
}
