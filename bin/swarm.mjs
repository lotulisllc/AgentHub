#!/usr/bin/env node
// The swarm command. It talks to the hub on this computer, and starts it when needed.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { AGENTS, ago, cards, checkoutOf, count, data, folder, fresh, limits, places, same, sessions, until, writersIn } from '../hub/cards.mjs'
import { clean, enlist, examine, isHost, prepare } from '../hub/computers.mjs'
import { VERSION, swarm as called, hubDir, isHub, isName, makeHub, namedHubs, plistOf, service as serviceName, settings, top } from '../hub/config.mjs'
import { addAI, aisNow, modelsHere, removeAI } from '../collector/ais.mjs'
import { GENERAL, KINDS, alive, askBoard, boardText, boards, filesIn, handle, placeOf, stand, tellRead, threadOf, besides } from '../collector/board.mjs'
import { hooksOf, setHooks } from '../collector/hooks.mjs'
import { link, linkOf } from '../collector/team.mjs'
import { findAgents } from '../collector/tasks.mjs'
import { alone, run } from '../collector/util.mjs'
import { buildMac } from '../windows/app.mjs'
import { EDITORS, findEditor, installIn, openIn } from '../windows/editor.mjs'
import { back, lock, look, newer, noted, put, tryOut } from '../hub/update.mjs'
import { dataDir } from '../collector/names.mjs'

const HELP = `swarm ${VERSION}: see and run your coding agents on all your computers

  swarm                                   Open the dashboard, starting the hub if needed. Asks where the first time
  swarm app|vscode|cursor|chrome          Open it in its own window, VS Code, Cursor or Chrome, and there from now on
  swarm status [--json]                   Every computer, what needs you and what is running
  swarm run [computer] <agent> "<task>"   Start a task. In this folder, or --in <project or folder>
        --edit      let it change files (without this it may only read)
        --anyway    start even when another agent is changing files there
        --wait      wait for the answer and print it
        --later     put it in the queue: it starts by itself when there is room. With "any" as the computer, on whichever
                    connected one has the project and has room first
        --after <number>  the same, once that one in the queue is done. "last" is the last one in it
  swarm queue                             What waits, in order, and why
  swarm queue now|first|drop <number>     Start one now (also when paused, held or waiting for another), move it to the front, or take it out
  swarm queue pause|go                    Start nothing more, or go on, also after one went wrong
  swarm board [project|general|all|<number>]
                                          The message board of this folder's project, another channel, or one thread
  swarm board find "<words>"              Look in all posts, also old ones
  swarm board post "<text>"               Say something there. --kind update|question|opinion|warning|request|decision,
                                          --reply <number>, --order <work order>, --general for the channel of all projects
  swarm board claim "<what>"              Take on work, so that no other session does the same. --files a,b and --order <work order>
  swarm board ack <number>                Say that a post was understood
  swarm board resolve <number> ["<result>"]  Settle your own post, or finish your claim
        --as <name>  who you are, for an AI that does not say so itself. All of these take --in <folder>
  swarm board connect|disconnect [claude|codex]  Put the board into the chats of Claude and Codex on this computer, or take it out
  swarm board copy                        Save a copy of the whole board, on the hub's computer
  swarm limit [number|none]               How often a session may be compacted before it is brought to you. Without a number: what it is now
  swarm review [computer] <agent>         Have an agent look at the changes in this folder, or --in <project or folder>. "all" asks every agent
        --uncommitted  only what is not committed yet (without this: everything not merged)
        --wait      wait for the answers and print them. Ends with code 1 when changes are needed
  swarm ai                                The AIs on this computer, and how to add one that is not standard
  swarm ai add <name> --model <model> --server ollama|lmstudio|<address>
                                              Add a model that runs on this computer or in your network. It works through Codex
  swarm ai add <name> --edits="<words>" --reads="<words>" -- <command>
                                              Add any program that takes a task and writes an answer. The words are what it is
                                              started with to change files, and to only read. Give one or both
        --prompt stdin|argument|file          how it gets the task (without this: stdin)
  swarm ai remove <name>                  Take one out again
  swarm usage [--json]                    How much of each agent's plan is used, as the agent last wrote it down
  swarm add <ssh host> [--name <name>]    Check another computer and add it to the hub
        --at <folder>          where Swarm is on it, if it is not found
        --command <command>    how to start its collector, if it is not found (Windows)
  swarm doctor                            Say what does not work and how to put it right
  swarm update [--check]                  Get the newest Swarm and restart the hub. Running tasks go on. When the new one does not
                                          start, the old one comes back. --check only says whether there is one
  swarm restart                           Stop the hub and start it again. Running tasks go on
  swarm quit                              Stop the hub. Running tasks go on
  swarm --hub <name> [any of these]       A separate hub with its own computers and page. Made the first time you open it
  swarm hubs                              The hubs on this computer
  swarm service install|remove|status     Start the hub at login (macOS)

The task can also come from another command: git diff | swarm run claude -
swarm --no-open starts the hub and opens nothing`

class Stop extends Error {} // the person's to fix: shown without a stack
const fail = (text) => { throw new Stop(text) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), win = process.platform === 'win32'
const cleanLines = (s) => String(s ?? '').split(/\r?\n/).map((l) => l.replace(/\t/g, '  ').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')).join('\n')
const say = (...x) => console.log(...x)
// Which hub is meant comes first: everything below is about that one.
const argv = process.argv.slice(2), which = argv.findIndex((a) => a === '--hub' || a.startsWith('--hub='))
if (which >= 0) {
  const name = argv[which] === '--hub' ? argv[which + 1] : argv[which].slice(6); argv.splice(which, argv[which] === '--hub' ? 2 : 1)
  if (!name || !isName(name)) { console.error('Use: swarm --hub <name>, with small letters, digits and "-"'); process.exit(1) }
  process.env.SWARM_NAME = name; delete process.env.SWARM_CONFIG; delete process.env.SWARM_PORT
}
const { values: opt, positionals: [cmd = 'open', ...rest] } = (() => { try { return parseArgs({ args: argv, allowPositionals: true, options: { help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }, json: { type: 'boolean' }, 'no-open': { type: 'boolean' }, in: { type: 'string' }, edit: { type: 'boolean' }, anyway: { type: 'boolean' }, wait: { type: 'boolean' }, later: { type: 'boolean' }, after: { type: 'string' }, uncommitted: { type: 'boolean' }, name: { type: 'string' }, at: { type: 'string' }, command: { type: 'string' }, model: { type: 'string' }, server: { type: 'string' }, edits: { type: 'string' }, reads: { type: 'string' }, prompt: { type: 'string' }, kind: { type: 'string' }, reply: { type: 'string' }, order: { type: 'string' }, files: { type: 'string' }, as: { type: 'string' }, general: { type: 'boolean' }, check: { type: 'boolean' }, to: { type: 'string' } } }) } catch (e) { console.error(e.message); process.exit(1) } })()
const { cfg, port, path: cfgPath, name: hubIs } = await (async () => {
  try {
    const name = process.env.SWARM_NAME
    if (name && !opt.help && !opt.version && ['open', 'app', 'vscode', 'cursor', 'chrome', 'add'].includes(cmd) && isName(name) && await makeHub(name)) console.log(`A separate hub "${name}" was made. It has no computers yet: add them under Computers`)
    return settings()
  } catch (e) { console.error(`${e.message}${/no hub called/.test(e.message) ? `. The hubs here: ${['the main one', ...namedHubs().map((h) => h.name)].join(', ')}` : ''}`); process.exit(1) }
})()
const base = `http://127.0.0.1:${port}`, shown = `http://localhost:${port}`, log = join(hubDir(), 'hub.log'), swarm = called()

/** This folder's hub on this port: its own description, null when nothing answers, or false when something else does. */
async function hub() {
  let r
  try { r = await fetch(`${base}/config`, { signal: AbortSignal.timeout(4000) }) } catch (e) { return e.cause?.code === 'ECONNREFUSED' ? null : false }
  try { const o = await r.json(); return isHub(o) && Number.isInteger(o.pid) && o.settings === cfgPath ? o : false } catch { return false }
}
const OTHER = `Something else answers on port ${port}: an older Swarm, one with other settings, or another program. Stop it, or set another "port" in ${cfgPath}`
/** `sure`: one that does not answer in time is stopped, so that it does not stand in the way of the next. */
async function start(sure) {
  const now = await hub()
  if (now === false) fail(OTHER)
  if (now) return now
  mkdirSync(hubDir(), { recursive: true, mode: 0o700 })
  try { renameSync(log, `${log}.old`) } catch { /* the first start */ } // says why the last one ended
  const out = openSync(log, 'w', 0o600), env = { ...process.env }; delete env.XPC_SERVICE_NAME; delete env.SWARM_CHILD // the hub is nobody's child
  for (const k of ['SWARM_CONFIG', 'SWARM_COLLECTOR']) if (env[k]) env[k] = resolve(env[k]) // it runs from another folder
  let ended = false
  const child = spawn(process.execPath, [join(top, 'hub', 'server.mjs')], { cwd: homedir(), env, detached: true, windowsHide: true, stdio: ['ignore', out, out] })
  child.on('error', () => { ended = true }).on('exit', () => { ended = true }); child.unref()
  for (const until = Date.now() + 25000; Date.now() < until;) { const h = await hub(); if (h) return h; if (ended) break; await wait(100) }
  if (sure && !ended) { child.kill('SIGKILL'); for (let i = 0; i < 20 && !ended; i += 1) await wait(100) }
  return fail(`The hub did not start. ${cleanLines(readFileSync(log, 'utf8')).trim().split('\n').pop() || `See ${log}`}`)
}
/** Asks the running hub to end, once its process is seen to be the hub, and waits until it has. */
async function end(h) {
  if (!win) { const ps = await run('ps', ['-o', 'command=', '-p', String(h.pid)], { timeout: 5000 }); if (!/server\.mjs/.test(ps.out)) fail(`Process ${h.pid} is not the hub, so it was not stopped`) }
  process.kill(h.pid, 'SIGTERM')
  for (let i = 0; i < 80; i += 1) { await wait(100); const n = await hub(); if (!n || n.pid !== h.pid) return }
  fail(`The hub (process ${h.pid}) did not stop`)
}
async function restart(h, sure) {
  await end(h)
  if (!h.atLogin) return start(sure)
  for (const until = Date.now() + 30000; Date.now() < until;) { const n = await hub(); if (n) return n; await wait(200) } // macOS starts it again
  return fail(`macOS has not started the hub again. Try: ${swarm} service install`)
}
const netNow = async () => (await fetch(`${base}/api/network`, { signal: AbortSignal.timeout(10000) })).json(), queueNow = async () => (await netNow()).queue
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
  if (r.fresh) say(`${EDITORS[id].name} now has Swarm: click "Swarm" in the bar at the bottom of its window at any time. After an update, a window that was open needs "Reload Window" once`)
  const o = await openIn(id, hubIs)
  if (!o.ok) fail(`${EDITORS[id].name} did not open it: ${clean(o.err)}. Click "Swarm" in the bar at the bottom of its window`)
}
/** The ways to see the hub: [name, open]. */
const WAYS = {
  app: ['its own window', async () => {
    if (mac) {
      if (!existsSync(join(homedir(), 'Applications', `Swarm${hubIs ? ` ${hubIs}` : ''}.app`))) say('Building the window. This happens once')
      const b = await buildMac(); if (b.error) fail(b.error)
      if (b.fresh) say(`${hubIs ? 'This hub' : 'Swarm'} is now an app too: ${b.path}`)
      const o = await run('open', [b.path], { timeout: 20000 }); if (!o.ok) fail(`It could not be opened: ${clean(o.err)}`)
    } else if (!await firstOf(...(win ? winApps.map((p) => [p, [`--app=${shown}`]]) : ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].map((c) => [c, [`--app=${shown}`]])))) fail('No browser that can show a window of its own was found. Try: swarm chrome')
  }],
  vscode: ['VS Code', () => openEditor('vscode')],
  cursor: ['Cursor', () => openEditor('cursor')],
  chrome: ['Chrome', async () => {
    if (mac) { if (!(await run('open', ['-a', 'Google Chrome', shown], { timeout: 20000 })).ok && !(await run('open', [shown], { timeout: 20000 })).ok) fail(`No browser could be opened. The address is ${shown}`) }
    else if (!await firstOf(...(win ? [['cmd', ['/d', '/c', 'start', '', shown]]] : [['google-chrome', [shown]], ['xdg-open', [shown]]]))) fail(`No browser could be opened. The address is ${shown}`)
  }],
}
const choice = join(hubDir(), 'window')
async function openHub(way, opt) {
  await start(); say(`Swarm is running: ${shown}`)
  if (opt['no-open']) return
  if (!way) try { const w = readFileSync(choice, 'utf8').trim(); if (Object.hasOwn(WAYS, w)) way = w } catch { /* not chosen yet */ }
  if (!way) {
    const names = Object.keys(WAYS)
    if (!process.stdin.isTTY || !process.stdout.isTTY) { say(`To see it: swarm ${names.join(', swarm ')}`); return }
    const io = createInterface({ input: process.stdin, output: process.stdout }), closed = new Promise((r) => io.on('close', () => r('')))
    say(`Where do you want to see it?\n${names.map((n, i) => `  ${i + 1}  ${WAYS[n][0]}${EDITORS[n] && !findEditor(n) ? ' (not found on this computer)' : ''}`).join('\n')}`)
    const said = (await Promise.race([io.question('1-4: '), closed])).trim().toLowerCase(); io.close()
    way = names[Number(said) - 1] || (Object.hasOwn(WAYS, said) ? said : null)
    if (!way) fail(`Nothing was chosen. You can also say it directly: swarm ${names.join(', swarm ')}`)
  }
  await WAYS[way][1]()
  mkdirSync(hubDir(), { recursive: true, mode: 0o700 }); writeFileSync(choice, way, { mode: 0o600 }) // only a way that worked is remembered
}

function statusText(all, queue, rule) {
  const list = cards(all, Date.now(), queue, rule), out = [`Swarm${hubIs ? ` ${hubIs}` : ''}  ${shown}`, '', ...(all.length ? [] : ['No computers yet'])], wide = Math.max(...all.map((m) => clean(m.name).length))
  for (const m of all) {
    const open = AGENTS.flatMap((s) => sessions(m, s).filter((x) => !['done', 'stopped', 'failed'].includes(x.state)).map((x) => (s === 'tasks' ? x.session || x.id : x.id) + x.agent))
    const unread = m.online && !m.sources.claude
    out.push(`${clean(m.name).padEnd(wide)}  ${m.online ? unread ? 'online   first reading under way' : `online   ${count(new Set(open).size, 'open session', 'open sessions')}` : `${m.off ? 'off      disconnected here' : `offline  ${clean(m.error || 'not connected yet')}`}`}`)
  }
  const block = (title, some, max = 12) => {
    out.push('', `${title} (${some.length})`)
    for (const c of some.slice(0, max)) {
      out.push(`  ${clean(c.state).padEnd(13)} ${clean(c.title)}${c.machine && all.length > 1 ? ` on ${clean(c.machine)}` : ''}${c.off ? ' (last known, not live)' : ''}`)
      for (const s of c.subs.slice(0, 2)) out.push(`  ${''.padEnd(13)} ${clean(s)}`)
    }
    if (some.length > max) out.push(`  and ${some.length - max} more on the dashboard`)
  }
  block('Needs you', list.filter((c) => c.col === 'needs')); block('Working', list.filter((c) => c.col === 'work')); if (queue?.items.length) block(`In the queue${queue.paused ? ', paused' : ''}`, list.filter((c) => c.wait && c.col === 'queue'))
  return out.join('\n')
}
async function status(opt) {
  const h = await hub()
  if (h === false) fail(OTHER)
  if (!h) fail(`The hub is not running. Start it with: ${swarm}`)
  const all = await machines(), { queue, compactions } = await netNow()
  say(opt.json ? JSON.stringify({ computers: all.map((m) => ({ id: m.id, name: m.name, online: m.online, error: m.error })), cards: cards(all, Date.now(), queue, compactions) }, null, 2) : statusText(all, queue, compactions))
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
async function post(body, ms = 20000) { return (await fetch(`${base}/api/do`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) })).json() }
async function runTask(pos, opt, review = false) {
  if (review ? pos.length < 1 || pos.length > 2 : pos.length < 2 || pos.length > 3) fail(review ? 'Use: swarm review [computer] <agent>, or "all" for every agent' : 'Use: swarm run [computer] <agent> "<task>"\nPut the whole task in quotes')
  const [agentWord, words] = review ? [pos.at(-1), 'review'] : pos.slice(-2), named = pos.length === (review ? 2 : 3) ? pos[0] : null
  if (opt.after !== undefined) opt.later = true
  if (opt.later && (opt.wait || opt.anyway)) fail('--later cannot go with --wait or --anyway')
  const here = cfg.machines.find((m) => (m.type || 'local') === 'local')
  if (!review && named?.toLowerCase() === 'any' && !cfg.machines.some((m) => String(m.name || m.id).toLowerCase() === 'any')) return runAnywhere(agentWord, words, opt)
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
    if (!m) fail(`The running hub does not know ${clean(entry.name || entry.id)} yet. Restart it: ${swarm} quit, then ${swarm}`)
    if (m.online && !m.canStart) fail(`Starting tasks is off on ${clean(m.name)}. Set "allowStart": true in collector.json there, then restart the hub`)
    if (m.online && (m.reads?.length ? [...AGENTS, 'git'].filter((s) => m.reads.includes(s)) : ['tasks', 'claude', 'codex', 'git']).every((s) => m.sources[s])) break
    if (Date.now() > until) fail(m.online ? 'The first reading of the projects is still under way. Try again in a minute' : `${clean(m.name)} is offline: ${clean(m.error)}`)
    if (!m.online && m.error && !local) fail(`${clean(m.name)} is offline: ${clean(m.error)}`)
    if (!told) { told = true; console.error(`Waiting for the first reading of ${clean(m.name)}`) }
    await wait(500)
  }
  if (review) return runReview(m, agentWord, pickFolder(m, want), opt)
  const agent = m.canStart.find((a) => a.toLowerCase() === agentWord.toLowerCase())
  if (!agent) fail(`${clean(agentWord)} cannot be started on ${clean(m.name)}. It has: ${m.canStart.map(clean).join(', ') || 'no agent the hub can start'}`)
  if (opt.later) return enqueue({ agent, machine: m.id, cwd: pickFolder(m, want), name: '', prompt }, opt)
  const cwd = pickFolder(m, want), others = opt.edit ? writersIn(m, cwd) : []
  if (others.length && !opt.anyway) fail(`Not started: ${others.map((s) => `${clean(s.agent)} (${clean(s.title)})`).join(' and ')} may be changing files in ${clean(cwd)} now, and two at once can undo each other's work.\nTo start all the same, add --anyway`)
  const id = randomUUID()
  const r = await post({ do: 'start', machine: m.id, id, agent, cwd, mode: opt.edit ? 'edit' : 'read', prompt, anyway: opt.anyway ? 'yes' : undefined })
  if (r.error) fail(`${clean(r.error)}${/changing files in that folder/.test(r.error) ? '. To start all the same, add --anyway' : ''}`)
  const note = `${clean(agent)} has started on ${clean(m.name)} in ${clean(cwd)}. It ${opt.edit ? 'may change files there' : 'can only read'}.`
  if (!opt.wait) { say(`${note}\nFollow, answer or stop it: ${shown}`); return }
  console.error(note)
  const t = await ended(entry.id, id)
  const answer = cleanLines(t.turns.at(-1).answer).trim(); if (answer) say(answer)
  if (t.state === 'done' || (t.state === 'needs you' && !t.refused.length)) return
  fail(t.refused.length ? `It was not allowed to use: ${t.refused.map(clean).join(', ')}` : `It ${t.state === 'stopped' ? 'was stopped' : 'did not finish'}${t.error ? `: ${clean(t.error)}` : ''}`)
}

/** The one in the queue that a person means: its number in the list, or "last". */
function numbered(q, word) {
  const i = word === 'last' ? q.items.length : /^\d+$/.test(word || '') ? Number(word) : 0
  return q.items[i - 1] || fail(q.items.length ? `Give a number from 1 to ${q.items.length}. See them with: ${swarm} queue` : 'The queue is empty')
}
async function enqueue(o, opt) {
  const after = opt.after === undefined ? null : numbered(await queueNow(), opt.after), r = await post({ do: 'queue', id: randomUUID(), mode: opt.edit ? 'edit' : 'read', from: after?.id || '', ...o })
  if (r.error) fail(clean(r.error))
  say(`It is in the queue${after ? `, after "${clean(after.title)}"` : ''}. ${clean(o.agent)} starts by itself when there is room, while the hub is running.\nSee it with: ${swarm} queue`)
}
/** Puts work in the queue for whichever computer has the project and room first. */
async function runAnywhere(word, words, opt) {
  if (!opt.later) fail('Use --later with "any": the hub then starts it on the first computer that has room')
  if (!opt.in) fail('Say which project: --in <project>')
  const prompt = words === '-' ? await piped() : words; if (!prompt.trim()) fail('Write what should be done')
  await start(); const all = (await machines()).filter((m) => m.online && m.canStart), agent = all.flatMap((m) => m.canStart).find((a) => a.toLowerCase() === word.toLowerCase()); if (!agent) fail(`${clean(word)} cannot be started on any connected computer`)
  const found = [...new Map(all.flatMap((m) => projectsOf(m)).filter((r) => r.name.toLowerCase() === opt.in.toLowerCase()).map((r) => [r.same, r])).values()], same = found.filter((r) => r.same)
  if (!same.length) fail(found.length ? `${clean(opt.in)} is not pushed to a server, so the hub cannot tell whether two computers have the same project. Name the computer instead of "any"` : `No connected computer has a project called ${clean(opt.in)}, or it is still being read`)
  if (same.length > 1) fail(`More than one project is called ${clean(opt.in)}. Name the computer instead of "any"`)
  return enqueue({ agent, machine: '', cwd: '', name: same[0].same, prompt }, opt)
}
const projectsOf = (m) => data(m, 'git')?.items || []
async function showQueue([what, which, ...more]) {
  const h = await hub(); if (h === false) fail(OTHER); if (!h) fail(`The hub is not running. Start it with: ${swarm}`)
  const q = await queueNow(); if (!q) fail(`The running hub is an older one. Restart it: ${swarm} quit, then ${swarm}`)
  if (more.length || (what && !['now', 'first', 'drop', 'pause', 'go'].includes(what)) || (['pause', 'go'].includes(what) && which)) fail('Use: swarm queue, or swarm queue now, first or drop with a number, or swarm queue pause or go')
  if (['now', 'first', 'drop'].includes(what)) { const e = numbered(q, which), r = await post({ do: `queue${what}`, id: e.id }); if (r.error) fail(`${clean(r.error)}${/changing files in that folder/.test(r.error) ? '. To start it all the same, open it on the dashboard' : ''}`); say(`"${clean(e.title)}" ${{ now: 'has started', first: 'is the first now', drop: 'was taken out' }[what]}`); return }
  if (what) {
    const r = await post(what === 'pause' ? { do: 'queuepause', options: 'on' } : { do: 'queuego' }); if (r.error) fail(clean(r.error))
    say(what === 'pause' ? 'The queue is paused. What is running goes on' : 'The queue goes on'); return
  }
  if (q.error) fail(clean(q.error))
  if (!q.items.length) { say(`The queue is empty${q.paused ? ', and paused' : ''}. Put work in it with: ${swarm} run claude "<task>" --later`); return }
  const all = await machines(); if (q.paused) say(`The queue is paused. Go on with: ${swarm} queue go\n`)
  q.items.forEach((e, i) => say(`${String(i + 1).padStart(2)}  ${clean(e.title)}\n    ${clean(e.agent)}, ${e.mode === 'edit' ? 'may change files' : 'only reads'}, ${e.machine ? `${clean(e.cwd)} on ${clean(all.find((m) => m.id === e.machine)?.name || e.machine)}` : `${clean(e.project)} on any computer`}\n    ${clean(e.why)}`))
}
/** Waits until a task has ended, and gives it. */
async function ended(machine, id) {
  for (let lost = 0; ;) {
    await wait(1000)
    let now; try { now = (await machines()).find((m) => m.id === machine); lost = 0 } catch { lost += 1; if (lost > 30) fail(`The hub stopped answering. The task may still run. Look on the dashboard: ${shown}`); continue }
    const t = now && fresh(now, 'tasks') && sessions(now, 'tasks').find((x) => x.id === id)
    if (t && t.state !== 'working') return t
  }
}
async function runReview(m, word, cwd, opt) {
  const reads = (a) => sessions(m, 'ai').find((x) => x.name === a)?.reads !== false
  const agents = word.toLowerCase() === 'all' ? m.canStart.filter(reads) : m.canStart.filter((a) => a.toLowerCase() === word.toLowerCase()), group = randomUUID(), begun = []
  if (!agents.length) fail(`${clean(word)} cannot be started on ${clean(m.name)}. It has: ${m.canStart.map(clean).join(', ') || 'no agent the hub can start'}`)
  if (!m.reads.includes('usage')) fail(`${clean(m.name)} has an older Swarm, which cannot review. Update the folder there`)
  let bad = 0
  for (const agent of agents) {
    const id = randomUUID(), r = await post({ do: 'review', machine: m.id, id, agent, cwd: checkoutOf(m, cwd), scope: opt.uncommitted ? 'uncommitted' : 'all', group }, 65000)
    if (r.error) { bad += 1; console.error(`${clean(agent)}: ${clean(r.error)}`) } else { begun.push({ id, agent }); console.error(`${clean(agent)} is reviewing ${clean(folder(cwd))} on ${clean(m.name)}. It can only read`) }
  }
  if (!begun.length) fail('No review was started')
  if (!opt.wait) { say(`Read the answers on the dashboard: ${shown}`); if (bad) process.exitCode = 1; return }
  for (const { id, agent } of begun) {
    const t = await ended(m.id, id), answer = cleanLines(t.turns.at(-1).answer).trim()
    if (t.verdict !== 'ready') bad += 1
    say(`${agents.length > 1 ? `== ${clean(agent)}\n` : ''}${answer || `No answer: ${clean(t.error || t.state)}`}${agents.length > 1 ? '\n' : ''}`)
    if (answer && !t.verdict) console.error(`${clean(agent)} gave no clear verdict${t.error ? `: ${clean(t.error)}` : ''}`)
  }
  if (bad) process.exitCode = 1
}
/** Who runs this command: an agent says so in what it sets for its commands. Codex inside of Claude is the usual way around. */
function whoAsks(as) {
  const { CODEX_THREAD_ID: codex, CLAUDE_CODE_SESSION_ID: claude, SWARM_AGENT: agent, SWARM_TASK: task } = process.env
  return codex ? { agent: 'Codex', id: codex } : claude ? { agent: 'Claude', id: claude } : agent ? { agent, id: task || null } : { agent: as?.trim() || 'Terminal', id: null }
}
async function boardIn(words, opt) {
  const home = homedir(), known = ['find', 'post', 'claim', 'ack', 'resolve', 'connect', 'disconnect', 'copy'], what = known.includes(words[0]) ? words[0] : 'read', rest = what === 'read' ? words : words.slice(1), most = { copy: 0, resolve: 2 }[what] ?? 1
  if (rest.length > most) fail(`Put the text in quotes. See: ${swarm} help`)
  const only = { read: ['in', 'as'], find: ['in', 'as'], post: ['in', 'as', 'kind', 'reply', 'order', 'general'], claim: ['in', 'as', 'order', 'files'], ack: ['in', 'as'], resolve: ['in', 'as'] }[what] || []
  for (const k of Object.keys(opt)) if (!only.includes(k)) fail(`--${k} has no meaning for "swarm board ${what === 'read' ? '' : what}". See: ${swarm} help`)
  if (what === 'copy') { const h = await hub(); if (h === false) fail(OTHER); if (!h) fail(`The hub is not running on this computer. Start it with: ${swarm}`); const r = await post({ do: 'boardcopy' }, 60000); if (r.error) fail(clean(r.error)); say(`A copy of the board is in ${r.path}`); return }
  if (what === 'connect' || what === 'disconnect') {
    const own = (() => { try { return JSON.parse(readFileSync(process.env.SWARM_COLLECTOR || join(top, 'collector.json'), 'utf8')) } catch { return {} } })(), found = findAgents(home, own.agents), on = what === 'connect'; if (own.allowStart !== true) fail('This needs "allowStart": true in collector.json in the Swarm folder')
    const list = ['Claude', 'Codex'].filter((a) => rest[0] ? a.toLowerCase() === rest[0].toLowerCase() : on ? found[a] : hooksOf(home, a) !== 'off'); if (!list.length) fail(rest[0] ? 'Only the chats of Claude and Codex can be connected' : on ? 'Claude or Codex was not found on this computer' : 'Nothing is connected')
    for (const a of list) { try { if (on && linkOf(home, a) !== 'on') await link(home, a, true, found[a]); await setHooks(home, a, on) } catch (e) { fail(`${a}: ${e.message}`) } say(on ? `${a} is connected. New chats get the board of projects that use it${a === 'Codex' ? '. Codex first asks you to look at the new hook and allow it: type /hooks in Codex in a terminal, or press Review hooks in its window' : ''}` : `${a} is no longer connected. The tools stay, because Teamwork uses them too; Disconnect under Teamwork takes them out`) }
    return
  }
  const from = opt.in ? resolve(opt.in) : process.cwd(); if (!existsSync(from)) fail(`There is no folder ${clean(from)}`)
  const at = placeOf(home, realpathSync.native(from)); if (!at) fail(`This folder's project does not use a message board. Turn it on in the dashboard, under Message Board${Object.keys(boards(home)).length ? `. On this computer these use one:\n${Object.keys(boards(home)).map((p) => `  ${clean(p)}`).join('\n')}` : ''}`)
  const me = whoAsks(opt.as), full = { ...me, machine: at.copy.me.id, channel: at.channel }, ask = async (o) => { try { return await askBoard(home, at.hub, { ...stand(at), ...o, by: me }) } catch (e) { return fail(clean(e.message)) } }
  const n = (v) => /^#?\d+$/.test(v || '') ? Number(v.replace('#', '')) : fail('Give the number of a post'), told = async () => rest[0] === '-' ? piped() : rest[0] || fail('Write what you want to say')
  if (what === 'post') { if (opt.kind && (opt.kind === 'claim' || !KINDS.includes(opt.kind))) fail(`--kind is one of: ${KINDS.filter((k) => k !== 'claim').join(', ')}`); const r = await ask({ do: 'post', text: await told(), kind: opt.kind || 'update', reply: opt.reply ? n(opt.reply) : undefined, order: opt.order, ...(opt.general ? { channel: GENERAL } : {}) }); say(`Posted as #${r.n}, by @${handle(me)}`); return }
  if (what === 'claim') { let files = []; try { files = filesIn(opt.files?.split(',').map((f) => f.trim()).filter(Boolean).map((f) => resolve(realpathSync.native(from), f)), at.at) } catch (e) { fail(e.message) } const r = await ask({ do: 'post', kind: 'claim', text: await told(), order: opt.order, files }); say(`${r.renewed ? 'You had this already. It holds for another 8 hours' : 'Claimed for 8 hours'}: #${r.n}, by @${handle(me)}${besides(r) && `.${clean(besides(r))}`}`); return }
  if (what === 'ack') { const r = await ask({ do: 'ack', n: n(rest[0]) }); say(`#${r.n} is acknowledged`); return }
  if (what === 'resolve') { const r = await ask({ do: 'resolve', n: n(rest[0]), text: rest[1] }); say(`#${r.n} is resolved${besides(r) && `.${clean(besides(r))}`}`); return }
  const found = what === 'find' ? (await ask({ do: 'find', words: await told() })).items : null, number = !found && /^#?\d+$/.test(rest[0] || '') ? n(rest[0]) : undefined
  let r; try { const all = number ? await threadOf(home, at, me, number) : null; r = boardText(at, full, { channel: number ? undefined : found ? undefined : rest[0], thread: all, found, live: alive(home, at.hub) }) } catch (e) { fail(clean(e.message)) }
  if (me.id) tellRead(home, me, at, r.ns, false); say(cleanLines(r.text))
}
async function limit(n) {
  const h = await hub(); if (h === false) fail(OTHER); if (!h) fail(`The hub is not running. Start it with: ${swarm}`)
  if (n !== undefined && n !== 'none' && !/^[1-9]\d?$/.test(n)) fail('Use: swarm limit, or swarm limit with a number from 1 to 99, or none')
  if (!(await netNow()).compactions) fail(`The running hub is an older one. Restart it: ${swarm} quit, then ${swarm}`)
  if (n !== undefined) { const r = await post({ do: 'compactions', options: n }); if (r.error) fail(clean(r.error)) }
  const now = (await netNow()).compactions
  say(now.limit ? `You are told when a session was compacted ${now.limit === 1 ? 'once' : `${now.limit} times`}` : 'There is no limit. How often a session was compacted is still on its card')
}
async function usage(opt) {
  const h = await hub()
  if (h === false) fail(OTHER)
  if (!h) fail(`The hub is not running. Start it with: ${swarm}`)
  const all = (await machines()).filter((m) => !m.off), rows = all.flatMap((m) => limits(m).map((l) => ({ computer: m.name, live: fresh(m, 'usage'), ...l })))
  if (opt.json) { say(JSON.stringify({ limits: rows, tokens: all.flatMap((m) => (data(m, 'usage')?.items || []).filter((u) => u.tokens).map((u) => ({ computer: m.name, agent: u.agent, ...u.tokens }))) }, null, 2)); return }
  for (const m of all) if (!m.sources.usage) say(`${clean(m.name)}: ${!m.online ? 'offline' : m.reads.includes('usage') ? 'the first reading is under way' : 'it has an older Swarm, which does not report this'}`)
  if (!rows.length && all.some((m) => m.sources.usage)) say('No agent has written down a limit')
  for (const l of rows) say(`${all.length > 1 ? `${clean(l.computer)}  ` : ''}${clean(l.agent).padEnd(8)} ${clean(l.name + (l.only ? `, ${l.only} only` : '')).padEnd(18)} ${l.used == null ? 'started again since the last figure' : `${String(l.used).padStart(3)}% used${l.resets ? `, starts again in ${until(l.resets)}` : ''}`}${l.at ? `  (seen ${ago(l.at) === 'now' ? 'just now' : `${ago(l.at)} ago`})` : ''}`)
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
  line(Number(process.versions.node.split('.')[0]) >= 20, `Node ${process.versions.node} on this computer`, Number(process.versions.node.split('.')[0]) >= 20 ? '' : 'Swarm needs Node 20 or later')
  const h = await hub()
  if (h === false) line(false, OTHER)
  else if (!h) line(false, 'The hub is not running', `Start it with: ${swarm}`)
  else line(h.version === VERSION, `The hub is running (${h.version})`, h.version === VERSION ? '' : `Its files are now version ${VERSION}. Restart it: ${swarm} quit, then ${swarm}`)
  for (const r of await Promise.all(cfg.machines.filter((m) => !m.off).map(async (m) => reportLines(clean(m.name || m.id), await examine(m))))) { bad += r.bad; for (const l of r.lines) say(l) }
  if (!cfg.machines.length) line(false, 'This hub has no computers yet', 'Add one on the page under Computers, or with: ' + `${swarm} add <ssh host>`)
  if (h) for (const m of await machines()) {
    if (m.off) { say(`    ${clean(m.name)} is disconnected in this hub, as you chose`); continue }
    if (!m.online) line(false, `The hub is not connected to ${clean(m.name)}: ${clean(m.error || 'still trying')}`)
    for (const [k, s] of Object.entries(m.sources)) { if (s.error) line(false, `${clean(m.name)}, ${k}: ${clean(s.error)}`); for (const p of (data(m, k)?.problems || []).slice(0, 5)) line(false, `${clean(m.name)}, ${k}: ${clean(p)}`) }
  }
  say(bad ? `\n${count(bad, 'thing', 'things')} to look at` : '\nEverything works')
  if (bad) process.exitCode = 1
}

async function add(host, opt) {
  if (!isHost(host)) fail('Use: swarm add <ssh host>, for one: swarm add my-laptop')
  if (cfg.machines.some((m) => m.host === host)) fail(`${host} is already one of the hub's computers`)
  const name = opt.name || host.replace(/^.*@/, '')
  let command = opt.command
  if (!command) {
    say(`Looking on ${host}`)
    const p = await prepare(host, opt.at)
    if (p.problem) fail(`${host}: ${p.problem}\n${p.todo}${p.run && !p.todo.includes(p.run) ? `\n  ${p.run}` : ''}`)
    command = p.command
  }
  const m = { name, type: 'ssh', host, command }, seen = await examine(m)
  for (const l of reportLines(name, seen).lines) say(l)
  if (!seen.report) fail('It was not added')
  try { enlist(m) } catch (e) { fail(e.message) }
  const h = await hub()
  if (h) await restart(h)
  say(`${name} was added. ${h ? 'The hub has restarted and is connecting to it.' : `Start the hub with: ${swarm}`}`)
  if (!seen.report.canStart) say('It can be watched. To start tasks there too, set "allowStart": true in collector.json on it, then restart the hub')
}
/** Words as a terminal would split them: spaces between, quotes around what belongs together. */
const split = (s) => [...s.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(([w]) => w.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b))
/** The AIs on this very computer: what they are, one more, or one less. */
async function ai([what, name, ...command], opt) {
  const home = homedir(), own = (() => { try { return JSON.parse(readFileSync(process.env.SWARM_COLLECTOR || join(top, 'collector.json'), 'utf8')).agents } catch { return undefined } })()
  if (what === 'add') {
    if (!name) fail(`Give it a name. See: ${swarm} help`)
    if (opt.model ? command.length || opt.edits !== undefined || opt.reads !== undefined || opt.prompt : opt.server || !command.length) fail(`Use --model with --server, or a command after "--". See: ${swarm} help`)
    try { await addAI(home, name, opt.model ? { model: opt.model, server: opt.server || 'ollama' } : { command, ...(opt.edits !== undefined ? { edit: split(opt.edits) } : {}), ...(opt.reads !== undefined ? { read: split(opt.reads) } : {}), ...(opt.prompt ? { prompt: opt.prompt } : {}) }) } catch (e) { fail(e.message) }
    const found = Object.hasOwn(findAgents(home, own), name)
    say(`${clean(name)} was added.${found ? '' : opt.model ? ' It works through Codex, which was not found here yet.' : ` Its command "${clean(command[0])}" was not found here yet.`} A hub that is running shows it within half a minute. Try it: ${swarm} run "${clean(name)}" ${opt.model || opt.reads !== undefined ? '' : '--edit '}"Say hello"`); return
  }
  if (what === 'remove') { if (!name || command.length) fail(`Use: ${swarm} ai remove <name>`); try { await removeAI(home, name) } catch (e) { fail(e.message) } say(`${clean(name)} was taken out`); return }
  if (what) fail(`Use: ${swarm} ai, ai add or ai remove. See: ${swarm} help`)
  const { items, models, problems } = aisNow(home, findAgents(home, own), await modelsHere()), wide = Math.max(...items.map((a) => a.name.length))
  for (const a of items) say(`${a.name.padEnd(wide)}  ${a.state === 'ready' ? 'ready    ' : 'not found'}  ${clean(a.kind === 'model' ? `model: ${a.detail}` : a.state === 'ready' || !a.install ? a.detail : `how to install: ${a.install}`)}`)
  for (const m of models) say(`\nFound here, not added: ${m.model}\n  ${swarm} ai add ${JSON.stringify(m.model.split('/').pop())} --model ${m.model} --server ${m.server}`)
  for (const p of problems) say(`!!  ${clean(p)}`)
  say(`\nTo add any other AI that has a command, for one:\n  ${swarm} ai add "My AI" --edits="run" --reads="run --read-only" -- my-ai`)
}
async function listHubs() {
  const all = [{ name: '', port: null }, ...namedHubs()], wide = Math.max(9, ...all.map((h) => h.name.length))
  for (const h of all) {
    let s; try { s = settings(h.name) } catch (e) { say(`${(h.name || 'main hub').padEnd(wide)}  ${clean(e.message)}`); continue }
    let up = false; try { const o = await (await fetch(`http://127.0.0.1:${s.port}/config`, { signal: AbortSignal.timeout(2000) })).json(); up = isHub(o) && o.settings === s.path } catch { /* not running */ }
    say(`${(h.name || 'main hub').padEnd(wide)}  ${up ? `running      http://localhost:${s.port}` : 'not running'}  ${s.cfg.machines.map((m) => clean(m.name || m.id)).join(', ') || 'no computers yet'}`)
  }
}
async function quit() {
  const h = await hub()
  if (h === false) fail(OTHER)
  if (!h) { say('The hub is not running'); return }
  if (h.atLogin) fail(`macOS keeps this hub running. To stop it: ${swarm} service remove`)
  await end(h); say('The hub has stopped. Tasks that were running go on')
}
/** Stops the hub and starts it with the files as they are now. */
async function again() {
  const h = await hub(); let n = null
  // One that macOS keeps running may hang or end again and again: macOS is told to begin it anew.
  if (!h && mac && existsSync(plistOf(serviceName())) && (await run('launchctl', ['kickstart', '-k', `gui/${process.getuid()}/${serviceName()}`], { timeout: 20000 })).ok) for (const until = Date.now() + 30000; !n && Date.now() < until;) { await wait(200); n = await hub() }
  if (!n) { if (h === false) fail(OTHER); n = h ? await restart(h, true) : await start(true) }
  await wait(1500)
  const still = await hub(), well = n.version === VERSION && still
  if (!well && still === false && !n.atLogin && (win || /server\.mjs/.test((await run('ps', ['-o', 'command=', '-p', String(n.pid)], { timeout: 5000 })).out))) try { process.kill(n.pid, 'SIGKILL'); await wait(300) } catch { /* it has ended */ } // it hangs, and would stand in the way of the next
  if (!well) fail(`The hub did not stay up. See ${log}`)
  say(`Swarm ${VERSION} is running: ${shown}`)
}
/** The app and the editors' extension are made anew where they are already, so that they fit the new version. */
async function renew() {
  if (mac && existsSync(join(process.env.SWARM_APPS || join(homedir(), 'Applications'), `Swarm${hubIs ? ` ${hubIs}` : ''}.app`))) { const b = await buildMac(); if (b.error) say(b.error) }
  for (const id of hubIs ? [] : Object.keys(EDITORS)) if (existsSync(join(dataDir(homedir()), `${id}.json`)) && findEditor(id)) { const r = await installIn(id); if (r.error) say(r.error) }
}
/** The hubs that run from this folder: [{ name, version }], the main one without a name. */
async function running() {
  const all = await Promise.all(['', ...namedHubs().map((h) => h.name)].map(async (name) => {
    try { const s = settings(name), o = await (await fetch(`http://127.0.0.1:${s.port}/config`, { signal: AbortSignal.timeout(4000) })).json(); return isHub(o) && o.settings === s.path && (!o.folder || o.folder === top) ? [{ name, version: o.version }] : [] } catch { return [] }
  })); return all.flat()
}
/** `to`: the version that was shown on the page, whose button this is. The page reads there how it went. */
async function update({ check, to }) {
  const did = { at: Date.now(), from: VERSION, to: VERSION, error: null }
  try { await getNewest(did, check, to) } catch (e) { if (to || did.begun) { delete did.begun; did.error = clean(e.message).slice(0, 600); noted(did) } fail(e.message) }
}
async function getNewest(did, check, to) {
  const BUSY = 'Swarm is being updated already', unchanged = () => { if (JSON.parse(readFileSync(join(top, 'package.json'), 'utf8')).version !== VERSION) throw new Error('Swarm was updated by something else just now. Look again') }
  // Each hub is started anew by the files that are there then, not by this program, which is of the old version.
  const own = (name, ...words) => { const env = { ...process.env }; delete env.SWARM_NAME; return run(process.execPath, [join(top, 'bin', 'swarm.mjs'), ...(name ? ['--hub', name] : []), ...words], { env, timeout: words[0] === 'renew' ? 400000 : 90000 }) }
  const found = await look({ sha: to || null })
  if (!newer(found.latest, VERSION)) {
    const behind = async () => (await running()).filter((h) => newer(VERSION, h.version)) // its files were brought up to date by hand, and it still runs with the old ones
    const old = check ? [] : await behind()
    if (old.length) await alone(lock(), BUSY, async () => { unchanged(); for (const h of await behind()) { did.from = h.version; const r = await own(h.name, 'restart'); if (!r.ok) throw new Error(`Swarm ${VERSION} is in place, but it did not start: ${r.err}`) } noted(did) })
    if (old.length) { for (const name of ['', ...namedHubs().map((h) => h.name)]) await own(name, 'renew') }
    say(`Swarm ${VERSION} is the newest version${old.length ? '. The hub has restarted with it' : ''}`); return
  }
  did.to = found.latest
  say(`Swarm ${found.latest} is there. This is ${VERSION}`); for (const n of found.news) say(`\n${n.version}\n${n.lines.map((l) => `  - ${cleanLines(l)}`).join('\n')}`)
  if (check) { if (found.stop) say(`\nIt cannot be put in by itself. ${found.stop}`); return }
  if (found.stop) throw new Error(found.stop)
  did.begun = true
  await alone(lock(), BUSY, async () => {
    // Looked at once more: until now something else could change this folder.
    unchanged(); const { from, branch, stop } = await look({ sha: found.sha }); if (stop) throw new Error(stop)
    const hubs = (await running()).map((h) => h.name), begun = []; say('\nGetting it'); await put(found.sha)
    // It is tried out beside the hubs first, so that one that does not work at all does not stop them.
    let wrong = await tryOut(found.latest).catch((e) => e.message || 'it could not be tried out'); if (!wrong) for (const name of hubs) { begun.push(name); const r = await own(name, 'restart'); if (!r.ok) { wrong = r.err; break } }
    if (wrong) {
      try { await back(from, found.sha, branch) } catch (e) { throw new Error(`Swarm ${found.latest} did not start (${wrong}), and the old files could not be put back: ${e.message}`) }
      const still = []; for (const name of begun) { const r = await own(name, 'restart'); if (!r.ok) still.push(r.err) }
      throw new Error(`Swarm ${found.latest} did not start, so ${VERSION} is back. ${still.length ? `It could not be started again: ${still[0]}` : `What went wrong: ${wrong}`}`)
    }
    delete did.begun; noted(did); say(`Swarm ${found.latest} is in place.${hubs.length ? ' The hub has restarted with it' : ''}`); for (const name of ['', ...namedHubs().map((h) => h.name)]) await own(name, 'renew')
  })
}
async function service(what) {
  if (!['install', 'remove', 'status'].includes(what)) fail('Use: swarm service install, remove or status')
  if (process.platform !== 'darwin') fail('This is for macOS. Elsewhere, start "npm start" from your own service manager')
  if (what === 'install') { const h = await hub(); if (h === false) fail(OTHER); if (h && !h.atLogin) await end(h) } // it would hold the port
  const child = spawn(process.execPath, [join(top, 'bin', 'service.mjs'), what], { stdio: 'inherit' })
  process.exitCode = await new Promise((r) => child.on('error', () => r(1)).on('exit', (c) => r(c ?? 1)))
}

try {
  // An option that does nothing here is refused, so that a misplaced one is noticed.
  const takes = { open: ['no-open'], status: ['json'], run: ['in', 'edit', 'anyway', 'wait', 'later', 'after'], review: ['in', 'uncommitted', 'wait'], usage: ['json'], add: ['name', 'at', 'command'], ai: ['model', 'server', 'edits', 'reads', 'prompt'], board: Object.keys(opt), update: ['check', 'to'] }[cmd] || []
  if (opt.version) say(VERSION)
  else if (opt.help || cmd === 'help') say(HELP)
  else {
    for (const k of Object.keys(opt)) if (!takes.includes(k)) fail(`--${k} has no meaning for "swarm ${cmd}". See: swarm help`)
    const most = { run: 3, review: 2, queue: 2, add: 1, service: 1, limit: 1 }[cmd] ?? 0
    if (rest.length > most && cmd !== 'run' && cmd !== 'review' && cmd !== 'ai' && cmd !== 'board') fail(`Too many words. See: swarm help`)
    if (cmd === 'open') await openHub(null, opt)
    else if (Object.hasOwn(WAYS, cmd)) await openHub(cmd, opt)
    else if (cmd === 'status') await status(opt)
    else if (cmd === 'run') await runTask(rest, opt)
    else if (cmd === 'review') await runTask(rest, opt, true)
    else if (cmd === 'usage') await usage(opt)
    else if (cmd === 'queue') await showQueue(rest)
    else if (cmd === 'board') await boardIn(rest, opt)
    else if (cmd === 'limit') await limit(rest[0])
    else if (cmd === 'ai') await ai(rest, opt)
    else if (cmd === 'add') await add(rest[0], opt)
    else if (cmd === 'doctor') await doctor()
    else if (cmd === 'quit') await quit()
    else if (cmd === 'restart') await again()
    else if (cmd === 'update') await update(opt)
    else if (cmd === 'renew') await renew()
    else if (cmd === 'hubs') await listHubs()
    else if (cmd === 'service') await service(rest[0])
    else fail(`There is no command "${clean(cmd)}". See: swarm help`)
  }
} catch (e) {
  if (!(e instanceof Stop)) throw e
  console.error(e.message); process.exitCode = 1
}
