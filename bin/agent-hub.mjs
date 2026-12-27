#!/usr/bin/env node
// The agent-hub command. It talks to the hub on this computer, and starts it when needed.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { AGENTS, cards, checkoutOf, count, data, folder, fresh, places, same, sessions, writersIn } from '../hub/cards.mjs'
import { VERSION, changeSettings, collector, settings, sshArgs, top } from '../hub/config.mjs'
import { run } from '../collector/util.mjs'
import { buildMac } from '../windows/app.mjs'
import { EDITORS, findEditor, installIn, openIn } from '../windows/editor.mjs'

const HELP = `agent-hub ${VERSION}: see and run your coding agents on all your computers

  agent-hub                                   Open the dashboard, starting the hub if needed. Asks where the first time
  agent-hub app|vscode|cursor|chrome          Open it in its own window, VS Code, Cursor or Chrome, and there from now on
  agent-hub status [--json]                   Every computer, what needs you and what is running
  agent-hub run [computer] <agent> "<task>"   Start a task. In this folder, or --in <project or folder>
        --edit      let it change files (without this it may only read)
        --anyway    start even when another agent is changing files there
        --wait      wait for the answer and print it
  agent-hub add <ssh host> [--name <name>]    Check another computer and add it to the hub
        --at <folder>          where Agent Hub is on it, if it is not found
        --command <command>    how to start its collector, if it is not found (Windows)
  agent-hub doctor                            Say what does not work and how to put it right
  agent-hub quit                              Stop the hub. Running tasks go on
  agent-hub service install|remove|status     Start the hub at login (macOS)

The task can also come from another command: git diff | agent-hub run claude -
agent-hub --no-open starts the hub and opens nothing`

class Stop extends Error {} // the person's to fix: shown without a stack
const fail = (text) => { throw new Stop(text) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), win = process.platform === 'win32'
/** Text from a session or another computer, without the characters that can steer a terminal. */
const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()
const cleanLines = (s) => String(s ?? '').split(/\r?\n/).map((l) => l.replace(/\t/g, '  ').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')).join('\n')
const say = (...x) => console.log(...x)
const { cfg, port, path: cfgPath } = (() => { try { return settings() } catch (e) { console.error(e.message); process.exit(1) } })()
const base = `http://127.0.0.1:${port}`, shown = `http://localhost:${port}`, log = join(homedir(), '.agent-hub', 'hub.log')

/** This folder's hub on this port: its own description, null when nothing answers, or false when something else does. */
async function hub() {
  let r
  try { r = await fetch(`${base}/config`, { signal: AbortSignal.timeout(4000) }) } catch (e) { return e.cause?.code === 'ECONNREFUSED' ? null : false }
  try { const o = await r.json(); return o.app === 'agent-hub' && Number.isInteger(o.pid) && o.settings === cfgPath ? o : false } catch { return false }
}
const OTHER = `Something else answers on port ${port}: an older Agent Hub, one with other settings, or another program. Stop it, or set another "port" in ${cfgPath}`
async function start() {
  const now = await hub()
  if (now === false) fail(OTHER)
  if (now) return now
  mkdirSync(join(homedir(), '.agent-hub'), { recursive: true, mode: 0o700 })
  try { renameSync(log, `${log}.old`) } catch { /* the first start */ } // says why the last one ended
  const out = openSync(log, 'w', 0o600), env = { ...process.env }; delete env.XPC_SERVICE_NAME
  for (const k of ['AGENT_HUB_CONFIG', 'AGENT_HUB_COLLECTOR']) if (env[k]) env[k] = resolve(env[k]) // it runs from another folder
  let ended = false
  const child = spawn(process.execPath, [join(top, 'hub', 'server.mjs')], { cwd: homedir(), env, detached: true, windowsHide: true, stdio: ['ignore', out, out] })
  child.on('error', () => { ended = true }).on('exit', () => { ended = true }); child.unref()
  for (let i = 0; i < 100; i += 1) { const h = await hub(); if (h) return h; if (ended) break; await wait(100) }
  return fail(`The hub did not start. ${cleanLines(readFileSync(log, 'utf8')).trim().split('\n').pop() || `See ${log}`}`)
}
/** Asks the running hub to end, once its process is seen to be the hub, and waits until it has. */
async function end(h) {
  if (!win) { const ps = await run('ps', ['-o', 'command=', '-p', String(h.pid)], { timeout: 5000 }); if (!/server\.mjs/.test(ps.out)) fail(`Process ${h.pid} is not the hub, so it was not stopped`) }
  process.kill(h.pid, 'SIGTERM')
  for (let i = 0; i < 80; i += 1) { await wait(100); const n = await hub(); if (!n || n.pid !== h.pid) return }
  fail(`The hub (process ${h.pid}) did not stop`)
}
async function restart(h) {
  await end(h)
  if (!h.atLogin) return start()
  for (let i = 0; i < 150; i += 1) { const n = await hub(); if (n) return n; await wait(200) } // macOS starts it again
  return fail('macOS has not started the hub again. Try: agent-hub service install')
}
const machines = async () => (await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(10000) })).json()
/** Starts a program that goes on by itself. False when it could not be started, or gave up within three seconds. */
const leave = (cmd, args) => new Promise((r) => {
  const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }), timer = setTimeout(() => { c.unref(); r(true) }, 3000)
  c.on('error', () => { clearTimeout(timer); r(false) }).on('exit', (code) => { clearTimeout(timer); r(code === 0) })
})
async function firstOf(...tries) { for (const [cmd, args] of tries) if (await leave(cmd, args)) return true; return false }
const mac = process.platform === 'darwin', winApps = [['Microsoft', 'Edge', 'Application', 'msedge.exe'], ['Google', 'Chrome', 'Application', 'chrome.exe']].flatMap((p) => ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].map((k) => process.env[k] && join(process.env[k], ...p))).filter((p) => p && existsSync(p))
async function openEditor(id) {
  if (!findEditor(id)) fail(`${EDITORS[id].name} was not found on this computer`)
  const r = await installIn(id)
  if (r.error) fail(r.error)
  if (r.fresh) say(`${EDITORS[id].name} now has Agent Hub: click "Agent Hub" in the bar at the bottom of its window at any time. After an update, a window that was open needs "Reload Window" once`)
  const o = await openIn(id)
  if (!o.ok) fail(`${EDITORS[id].name} did not open it: ${clean(o.err)}. Click "Agent Hub" in the bar at the bottom of its window`)
}
/** The ways to see the hub: [name, open]. */
const WAYS = {
  app: ['its own window', async () => {
    if (mac) {
      if (!existsSync(join(homedir(), 'Applications', 'Agent Hub.app'))) say('Building the window. This happens once')
      const b = await buildMac(); if (b.error) fail(b.error)
      if (b.fresh) say(`Agent Hub is now an app too: ${b.path}`)
      const o = await run('open', [b.path], { timeout: 20000 }); if (!o.ok) fail(`It could not be opened: ${clean(o.err)}`)
    } else if (!await firstOf(...(win ? winApps.map((p) => [p, [`--app=${shown}`]]) : ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].map((c) => [c, [`--app=${shown}`]])))) fail('No browser that can show a window of its own was found. Try: agent-hub chrome')
  }],
  vscode: ['VS Code', () => openEditor('vscode')],
  cursor: ['Cursor', () => openEditor('cursor')],
  chrome: ['Chrome', async () => {
    if (mac) { if (!(await run('open', ['-a', 'Google Chrome', shown], { timeout: 20000 })).ok && !(await run('open', [shown], { timeout: 20000 })).ok) fail(`No browser could be opened. The address is ${shown}`) }
    else if (!await firstOf(...(win ? [['cmd', ['/d', '/c', 'start', '', shown]]] : [['google-chrome', [shown]], ['xdg-open', [shown]]]))) fail(`No browser could be opened. The address is ${shown}`)
  }],
}
const choice = join(homedir(), '.agent-hub', 'window')
async function openHub(way, opt) {
  await start(); say(`Agent Hub is running: ${shown}`)
  if (opt['no-open']) return
  if (!way) try { const w = readFileSync(choice, 'utf8').trim(); if (Object.hasOwn(WAYS, w)) way = w } catch { /* not chosen yet */ }
  if (!way) {
    const names = Object.keys(WAYS)
    if (!process.stdin.isTTY || !process.stdout.isTTY) { say(`To see it: agent-hub ${names.join(', agent-hub ')}`); return }
    const io = createInterface({ input: process.stdin, output: process.stdout }), closed = new Promise((r) => io.on('close', () => r('')))
    say(`Where do you want to see it?\n${names.map((n, i) => `  ${i + 1}  ${WAYS[n][0]}${EDITORS[n] && !findEditor(n) ? ' (not found on this computer)' : ''}`).join('\n')}`)
    const said = (await Promise.race([io.question('1-4: '), closed])).trim().toLowerCase(); io.close()
    way = names[Number(said) - 1] || (Object.hasOwn(WAYS, said) ? said : null)
    if (!way) fail(`Nothing was chosen. You can also say it directly: agent-hub ${names.join(', agent-hub ')}`)
  }
  await WAYS[way][1]()
  mkdirSync(join(homedir(), '.agent-hub'), { recursive: true, mode: 0o700 }); writeFileSync(choice, way, { mode: 0o600 }) // only a way that worked is remembered
}

function statusText(all) {
  const list = cards(all), out = [`Agent Hub  ${shown}`, ''], wide = Math.max(...all.map((m) => clean(m.name).length))
  for (const m of all) {
    const open = AGENTS.flatMap((s) => sessions(m, s).filter((x) => !['done', 'stopped', 'failed'].includes(x.state)).map((x) => (s === 'tasks' ? x.session || x.id : x.id) + x.agent))
    const unread = m.online && !m.sources.claude
    out.push(`${clean(m.name).padEnd(wide)}  ${m.online ? unread ? 'online   first reading under way' : `online   ${count(new Set(open).size, 'open session', 'open sessions')}` : `offline  ${clean(m.error || 'not connected yet')}`}`)
  }
  const block = (title, some, max = 12) => {
    out.push('', `${title} (${some.length})`)
    for (const c of some.slice(0, max)) {
      out.push(`  ${clean(c.state).padEnd(13)} ${clean(c.title)}${c.machine && all.length > 1 ? ` on ${clean(c.machine)}` : ''}${c.off ? ' (last known, not live)' : ''}`)
      for (const s of c.subs.slice(0, 2)) out.push(`  ${''.padEnd(13)} ${clean(s)}`)
    }
    if (some.length > max) out.push(`  and ${some.length - max} more on the dashboard`)
  }
  block('Needs you', list.filter((c) => c.col === 'needs')); block('Working', list.filter((c) => c.col === 'work'))
  return out.join('\n')
}
async function status(opt) {
  const h = await hub()
  if (h === false) fail(OTHER)
  if (!h) fail('The hub is not running. Start it with: agent-hub')
  const all = await machines()
  say(opt.json ? JSON.stringify({ computers: all.map((m) => ({ id: m.id, name: m.name, online: m.online, error: m.error })), cards: cards(all) }, null, 2) : statusText(all))
}

/** The folder meant by `want` on computer `m`: a path, or the name of a project or folder. */
function pickFolder(m, want) {
  const groups = places(m), all = groups.flatMap((g) => g.folders.map((f) => f.path)), at = same(want)
  const exact = all.find((p) => same(p) === at); if (exact) return exact
  if (/^(\/|[A-Za-z]:\/)/.test(at)) {
    const tree = checkoutOf(m, want); if (all.includes(tree)) return tree
    return fail(`The hub does not know the folder ${clean(want)} on ${clean(m.name)}. It must be in a git project under "roots" in collector.json, or have an agent working in it`)
  }
  const named = [...new Set([...groups.filter((g) => g.repo && g.name.toLowerCase() === at.toLowerCase()).map((g) => g.folders[0].path), ...all.filter((p) => folder(p).toLowerCase() === at.toLowerCase())])]
  if (named.length === 1) return named[0]
  if (named.length) return fail(`More than one folder is called ${clean(want)} on ${clean(m.name)}. Give its whole path:\n${named.map((p) => `  ${clean(p)}`).join('\n')}`)
  return fail(`No project called ${clean(want)} was found on ${clean(m.name)}. The hub knows:\n${groups.map((g) => `  ${g.repo ? clean(g.name) : g.folders.map((f) => clean(f.path)).join('\n  ')}`).join('\n')}`)
}
async function piped() { const parts = []; for await (const d of process.stdin) parts.push(d); return Buffer.concat(parts).toString('utf8') }
async function runTask(pos, opt) {
  if (pos.length < 2 || pos.length > 3) fail('Use: agent-hub run [computer] <agent> "<task>"\nPut the whole task in quotes')
  const [agentWord, words] = pos.slice(-2), named = pos.length === 3 ? pos[0] : null
  const here = cfg.machines.find((m) => (m.type || 'local') === 'local')
  if (!named && !here) fail('This computer is not one of the hub\'s. Name the computer first')
  const isIt = (m) => m.id === named || String(m.name || m.id).toLowerCase() === String(named).toLowerCase()
  const entry = named ? cfg.machines.find(isIt) : here
  if (!entry) fail(`There is no computer called ${clean(named)}. The hub knows: ${cfg.machines.map((m) => clean(m.name || m.id)).join(', ')}`)
  const local = entry === here, prompt = words === '-' ? await piped() : words
  if (!prompt.trim()) fail('Write what should be done')
  if (!local && !opt.in) fail(`Say which project on ${clean(entry.name || entry.id)}: --in <project or folder>`)
  let want = opt.in || process.cwd()
  if (local && existsSync(want) && (!opt.in || /^\.{1,2}([\\/]|$)|^[\\/]|^[A-Za-z]:/.test(want))) want = realpathSync.native(resolve(want))
  await start()
  const find = async () => (await machines()).find((m) => m.id === entry.id)
  let m, told = false
  for (const until = Date.now() + 120000; ;) {
    m = await find()
    if (!m) fail(`The running hub does not know ${clean(entry.name || entry.id)} yet. Restart it: agent-hub quit, then agent-hub`)
    if (m.online && !m.canStart) fail(`Starting tasks is off on ${clean(m.name)}. Set "allowStart": true in collector.json there, then restart the hub`)
    if (m.online && (m.reads?.length ? [...AGENTS, 'git'].filter((s) => m.reads.includes(s)) : ['tasks', 'claude', 'codex', 'git']).every((s) => m.sources[s])) break
    if (Date.now() > until) fail(m.online ? 'The first reading of the projects is still under way. Try again in a minute' : `${clean(m.name)} is offline: ${clean(m.error)}`)
    if (!m.online && m.error && !local) fail(`${clean(m.name)} is offline: ${clean(m.error)}`)
    if (!told) { told = true; console.error(`Waiting for the first reading of ${clean(m.name)}`) }
    await wait(500)
  }
  const agent = m.canStart.find((a) => a.toLowerCase() === agentWord.toLowerCase())
  if (!agent) fail(`${clean(agentWord)} cannot be started on ${clean(m.name)}. It has: ${m.canStart.map(clean).join(', ') || 'no agent the hub can start'}`)
  const cwd = pickFolder(m, want), others = opt.edit ? writersIn(m, cwd) : []
  if (others.length && !opt.anyway) fail(`Not started: ${others.map((s) => `${clean(s.agent)} (${clean(s.title)})`).join(' and ')} may be changing files in ${clean(cwd)} now, and two at once can undo each other's work.\nTo start all the same, add --anyway`)
  const id = randomUUID()
  const r = await (await fetch(`${base}/api/do`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ do: 'start', machine: m.id, id, agent, cwd, mode: opt.edit ? 'edit' : 'read', prompt, anyway: opt.anyway ? 'yes' : undefined }), signal: AbortSignal.timeout(20000) })).json()
  if (r.error) fail(`${clean(r.error)}${/changing files in that folder/.test(r.error) ? '. To start all the same, add --anyway' : ''}`)
  const note = `${clean(agent)} has started on ${clean(m.name)} in ${clean(cwd)}. It ${opt.edit ? 'may change files there' : 'can only read'}.`
  if (!opt.wait) { say(`${note}\nFollow, answer or stop it: ${shown}`); return }
  console.error(note)
  for (let lost = 0; ;) {
    await wait(1000)
    let now; try { now = await find(); lost = 0 } catch { lost += 1; if (lost > 30) fail(`The hub stopped answering. The task may still run. Look on the dashboard: ${shown}`); continue }
    const t = fresh(now, 'tasks') && sessions(now, 'tasks').find((x) => x.id === id)
    if (!t || t.state === 'working') continue
    const answer = cleanLines(t.turns.at(-1).answer).trim(); if (answer) say(answer)
    if (t.state === 'done' || (t.state === 'needs you' && !t.refused.length)) return
    fail(t.refused.length ? `It was not allowed to use: ${t.refused.map(clean).join(', ')}` : `It ${t.state === 'stopped' ? 'was stopped' : 'did not finish'}${t.error ? `: ${clean(t.error)}` : ''}`)
  }
}

const quote = (s) => /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
const HINTS = [
  [/Permission denied/i, (h) => `Its SSH login needs a key. On this computer: ssh-copy-id ${h}`],
  [/Host key verification failed/i, (h) => `This computer has not met it yet. Run "ssh ${h}" once, compare the fingerprint, and accept it`],
  [/Could not resolve|not known|No such host/i, () => 'Its name was not found. Check the name in ~/.ssh/config, or use its address'],
  [/refused/i, () => 'It does not accept SSH. On a Mac: System Settings, General, Sharing, Remote Login'],
  [/timed out|no answer in|No route|unreachable/i, () => 'It does not answer. Is it awake and on the same network?'],
]
const hint = (err, host) => HINTS.find(([re]) => re.test(err))?.[1](quote(host || ''))
/** Asks a computer's collector about itself: { report } or { error }. */
async function examine(m) {
  const r = await run(...collector(m, '--doctor'), { timeout: 45000 })
  for (const l of r.out.split('\n')) {
    let d; try { d = JSON.parse(l) } catch { continue }
    if (d?.type === 'doctor' && Array.isArray(d.agents) && Array.isArray(d.problems)) return { report: d }
    if (d?.type === 'hello') return { error: 'It has an older version of Agent Hub. Copy this folder to it again' }
  }
  return { error: clean(r.err || 'It gave no answer that could be read'), hint: hint(r.err, m.host) }
}
function reportLines(name, { report: d, error, hint: h }) {
  if (!d) return { bad: 1, lines: [`!!  ${name}: ${error}`, ...(h ? [`    ${h}`] : [])] }
  const problems = d.problems.map(clean), out = d.agents.filter((a) => a.signedIn === false).map((a) => clean(a.name))
  if (!d.agents.length) problems.push('No agent the hub can start was found there')
  if (out.length) problems.push(`${out.join(' and ')}: not signed in, as far as could be seen. Sign in there`)
  return { bad: problems.length, lines: [`${problems.length ? '!!' : 'ok'}  ${name}: Node ${clean(d.node)}, ${d.agents.length ? d.agents.map((a) => clean(a.name)).join(' and ') : 'no agents'}. The hub ${d.canStart ? 'may' : 'may not'} start tasks there`, ...problems.map((p) => `    ${p}`), ...(Array.isArray(d.notes) ? d.notes : []).map((p) => `    Note: ${clean(p)}`)] }
}
async function doctor() {
  let bad = 0
  const line = (ok, text, more) => { if (!ok) bad += 1; say(`${ok ? 'ok' : '!!'}  ${text}`); if (more) say(`    ${more}`) }
  line(Number(process.versions.node.split('.')[0]) >= 20, `Node ${process.versions.node} on this computer`, Number(process.versions.node.split('.')[0]) >= 20 ? '' : 'Agent Hub needs Node 20 or later')
  const h = await hub()
  if (h === false) line(false, OTHER)
  else if (!h) line(false, 'The hub is not running', 'Start it with: agent-hub')
  else line(h.version === VERSION, `The hub is running (${h.version})`, h.version === VERSION ? '' : `Its files are now version ${VERSION}. Restart it: agent-hub quit, then agent-hub`)
  for (const r of await Promise.all(cfg.machines.map(async (m) => reportLines(clean(m.name || m.id), await examine(m))))) { bad += r.bad; for (const l of r.lines) say(l) }
  if (h) for (const m of await machines()) {
    if (!m.online) line(false, `The hub is not connected to ${clean(m.name)}: ${clean(m.error || 'still trying')}`)
    for (const [k, s] of Object.entries(m.sources)) { if (s.error) line(false, `${clean(m.name)}, ${k}: ${clean(s.error)}`); for (const p of (data(m, k)?.problems || []).slice(0, 5)) line(false, `${clean(m.name)}, ${k}: ${clean(p)}`) }
  }
  say(bad ? `\n${count(bad, 'thing', 'things')} to look at` : '\nEverything works')
  if (bad) process.exitCode = 1
}

/** A shell script that finds Node and this folder on another Mac or Linux computer. */
function probe(at) {
  const mine = relative(homedir(), top), own = mine && !mine.startsWith('..') ? mine : null
  const inHome = (p) => `"$HOME"/${quote(p)}`, place = (p) => p.startsWith('~/') ? inHome(p.slice(2)) : quote(p)
  const dirs = at ? [place(at)] : [...(own ? [inHome(own)] : []), ...['agent-hub', 'Projects/agent-hub', 'Documents/Projects/agent-hub'].map(inHome)]
  return `for n in "$(command -v node)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.local/bin/node" "$HOME/.volta/bin/node" "$HOME"/.nvm/versions/node/*/bin/node; do [ -x "$n" ] && "$n" -e 'process.exit(parseInt(process.versions.node)>=20?0:1)' </dev/null && { echo "NODE=$n"; break; }; done; `
    + `for d in ${dirs.join(' ')}; do [ -f "$d/collector/collect.mjs" ] && { echo "HUB=$d"; break; }; done; echo REACHED`
}
async function add(host, opt) {
  if (!host || !/^[\w.@:%[\]-]+$/.test(host) || host.startsWith('-')) fail('Use: agent-hub add <ssh host>, for one: agent-hub add my-laptop')
  if (cfg.machines.some((m) => m.host === host)) fail(`${host} is already one of the hub's computers`)
  const name = opt.name || host.replace(/^.*@/, ''), slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'computer'
  let command = opt.command
  if (!command) {
    say(`Looking on ${host}`)
    const r = await run('ssh', sshArgs(host, `sh -c ${quote(probe(opt.at))}`), { timeout: 30000 })
    const got = (k) => new RegExp(`^${k}=(.+)$`, 'm').exec(r.out)?.[1].trim()
    if (!/^REACHED/m.test(r.out)) fail(`${host} could not be used: ${clean(r.err || 'it did not run the check')}\n${hint(r.err, host) || 'On Windows, say how its collector starts: --command "node C:\\path\\to\\agent-hub\\collector\\collect.mjs"'}`)
    if (!got('NODE')) fail(`${host} was reached, but Node 20 or later was not found on it. Install it from nodejs.org, then try again`)
    if (!got('HUB')) {
      const own = relative(homedir(), top), to = own.startsWith('..') ? 'agent-hub' : own
      fail(`${host} was reached, but Agent Hub is not on it. Copy it there, then try again:\n  ssh ${host} mkdir -p ${quote(quote(to))} && rsync -a --exclude .git --exclude local --exclude machines.json --exclude collector.json --exclude hub.log ${quote(`${top.replace(/\/$/, '')}/`)} ${host}:${quote(to)}/\nIf it is there already, say where: --at <folder>`)
    }
    command = `${quote(got('NODE'))} ${quote(`${got('HUB')}/collector/collect.mjs`)}`
  }
  const m = { id: slug, name, type: 'ssh', host, command }, seen = await examine(m)
  for (const l of reportLines(name, seen).lines) say(l)
  if (!seen.report) fail('It was not added')
  try {
    changeSettings((now) => { // as it is now: the check took a while
      if (now.machines.some((x) => x.host === host)) fail(`${host} was added meanwhile`)
      for (let n = 2; now.machines.some((x) => x.id === m.id); n += 1) m.id = `${slug}-${n}`
      return { ...now, machines: [...now.machines, m] }
    })
  } catch (e) { fail(e.message) }
  const h = await hub()
  if (h) await restart(h)
  say(`${name} was added. ${h ? 'The hub has restarted and is connecting to it.' : 'Start the hub with: agent-hub'}`)
  if (!seen.report.canStart) say('It can be watched. To start tasks there too, set "allowStart": true in collector.json on it, then restart the hub')
}
async function quit() {
  const h = await hub()
  if (h === false) fail(OTHER)
  if (!h) { say('The hub is not running'); return }
  if (h.atLogin) fail('macOS keeps this hub running. To stop it: agent-hub service remove')
  await end(h); say('The hub has stopped. Tasks that were running go on')
}
async function service(what) {
  if (!['install', 'remove', 'status'].includes(what)) fail('Use: agent-hub service install, remove or status')
  if (process.platform !== 'darwin') fail('This is for macOS. Elsewhere, start "npm start" from your own service manager')
  if (what === 'install') { const h = await hub(); if (h === false) fail(OTHER); if (h && !h.atLogin) await end(h) } // it would hold the port
  const child = spawn(process.execPath, [join(top, 'bin', 'service.mjs'), what], { stdio: 'inherit' })
  process.exitCode = await new Promise((r) => child.on('error', () => r(1)).on('exit', (c) => r(c ?? 1)))
}

try {
  let p
  try {
    p = parseArgs({ allowPositionals: true, options: { help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }, json: { type: 'boolean' }, 'no-open': { type: 'boolean' }, in: { type: 'string' }, edit: { type: 'boolean' }, anyway: { type: 'boolean' }, wait: { type: 'boolean' }, name: { type: 'string' }, at: { type: 'string' }, command: { type: 'string' } } })
  } catch (e) { fail(e.message) }
  const { values: opt, positionals: [cmd = 'open', ...rest] } = p
  // An option that does nothing here is refused, so that a misplaced one is noticed.
  const takes = { open: ['no-open'], status: ['json'], run: ['in', 'edit', 'anyway', 'wait'], add: ['name', 'at', 'command'] }[cmd] || []
  if (opt.version) say(VERSION)
  else if (opt.help || cmd === 'help') say(HELP)
  else {
    for (const k of Object.keys(opt)) if (!takes.includes(k)) fail(`--${k} has no meaning for "agent-hub ${cmd}". See: agent-hub help`)
    const most = { run: 3, add: 1, service: 1 }[cmd] ?? 0
    if (rest.length > most && cmd !== 'run') fail(`Too many words. See: agent-hub help`)
    if (cmd === 'open') await openHub(null, opt)
    else if (Object.hasOwn(WAYS, cmd)) await openHub(cmd, opt)
    else if (cmd === 'status') await status(opt)
    else if (cmd === 'run') await runTask(rest, opt)
    else if (cmd === 'add') await add(rest[0], opt)
    else if (cmd === 'doctor') await doctor()
    else if (cmd === 'quit') await quit()
    else if (cmd === 'service') await service(rest[0])
    else fail(`There is no command "${clean(cmd)}". See: agent-hub help`)
  }
} catch (e) {
  if (!(e instanceof Stop)) throw e
  console.error(e.message); process.exitCode = 1
}
