#!/usr/bin/env node
// Streams this computer's agent work as JSON lines on stdout. Ends when its stdin closes (the hub went away).
// It only reads, unless collector.json has "allowStart": true: then the hub may start, answer and stop tasks (tasks.mjs).
//   node collect.mjs [--once | --doctor]     settings: collector.json beside package.json (see the README)
// Messages: hello; data (a source's new reading, or its error); check (a source was read again and nothing changed); beat;
// reply (to a request on stdin: { req, do: start | reply | stop | review | handoff | notes | tell | team | link | halt | addai | dropai | board | answered |
// boardin | hooks, ... }); board (what a session here asks of the message board: board.mjs).
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, hostname, platform, setPriority } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { activityReader, terminalReader } from './sources/activity.mjs'
import { claude } from './sources/claude.mjs'
import { codexReader } from './sources/codex.mjs'
import { mistralReader } from './sources/mistral.mjs'
import { gitReader, inside } from './sources/git.mjs'
import { docs } from './sources/docs.mjs'
import { healthReader } from './sources/health.mjs'
import { usageReader } from './sources/usage.mjs'
import { AGENTS, agentOf } from './agents/index.mjs'
import { addAI, addedPrograms, aisNow, modelsHere, readAdded, removeAI } from './ais.mjs'
import { inDesktop, leaveDesktop, overSsh } from './desktop.mjs'
import { allNotes, notesFor, saveNotes, tellChats } from './notes.mjs'
import { boards, desk, heard, setBoard, tidyBoard, channelOf } from './board.mjs'
import { hooksOf, setHooks } from './hooks.mjs'
import { talk } from './talk.mjs'
import { freshBrief } from './brief.mjs'
import { standOf } from './changes.mjs'
import { findAgents, taskList } from './tasks.mjs'
import { link, linkOf, nothingAllowed, setTeam, teamNow } from './team.mjs'
import { run, stopAll } from './util.mjs'
import { dataDir } from './names.mjs'

const home = homedir(), once = process.argv.includes('--once')
const top = join(dirname(fileURLToPath(import.meta.url)), '..'), cfgPath = process.env.SWARM_COLLECTOR || join(top, 'collector.json')
let ending = false
async function end(code = 0) { if (ending) return; ending = true; await stopAll(); process.exit(code) }
process.stdout.on('error', () => end())
process.on('SIGTERM', () => end()).on('SIGINT', () => end()).on('SIGHUP', () => end())

// One writer: a message waits while the hub is slow to read, so nothing piles up here.
let blocked = null
const write = async (o) => {
  while (blocked) await blocked
  if (!process.stdout.write(JSON.stringify(o) + '\n')) blocked = new Promise((r) => process.stdout.once('drain', () => { blocked = null; r() }))
}
let cfg = {}, cfgError = null
try { if (existsSync(cfgPath)) cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) } catch (e) { cfgError = `collector.json: ${e.message}` }
const full = (p) => String(p).replace(/^~(?=$|[\\/])/, home)
const roots = (cfg.roots || ['~/Documents', '~/Projects', '~/Developer', '~/code', '~/src']).map(full).filter((p) => cfg.roots || existsSync(p))
try { setPriority(10) } catch { /* not allowed: normal priority */ }

const KNOWN = [['anthropic.claude-code', 'Claude'], ['openai.chatgpt', 'Codex'], ['mistralai.mistral-vibe-code', 'Mistral'], ['github.copilot', 'Copilot'], ['google.geminicodeassist', 'Gemini'], ['saoudrizwan.claude-dev', 'Cline'], ['rooveterinaryinc.roo-cline', 'Roo'], ['continue.continue', 'Continue'], ['kilocode.kilo-code', 'Kilo'], ['sourcegraph.amp', 'Amp']]
function installed() {
  let names = []; try { names = readdirSync(join(home, '.vscode', 'extensions')).map((n) => n.toLowerCase()) } catch { /* no VS Code */ }
  return KNOWN.filter(([id]) => names.some((n) => n.startsWith(id))).map(([, n]) => n)
}
const before = new Map(), told = new Map()
async function check(source) { if (Date.now() - (told.get(source) || 0) < 3000) return; told.set(source, Date.now()); await write({ type: 'check', source }) }
async function tick(source, read) {
  let msg
  try { if (cfgError && !['claude', 'codex', 'mistral', 'tasks', 'health', 'usage', 'ai', 'others', 'activity'].includes(source)) throw new Error(cfgError); msg = { type: 'data', source, data: await read() } } catch (e) { msg = { type: 'data', source, error: String(e.message || e).slice(0, 240) } }
  const body = JSON.stringify(msg)
  if (before.get(source) === body) return check(source)
  before.set(source, body); told.set(source, Date.now())
  return write(msg)
}
const chats = { claude: null, codex: null, mistral: null, others: null } // each one's last reading
const seen = (f) => [...new Set(Object.values(chats).flatMap((r) => r ? f(r) : []))]
const chat = (name, read) => async () => (chats[name] = await read())
const working = (r) => r.items.filter((s) => s.state === 'working').map((s) => s.cwd)
let commands = { at: 0, ids: new Set() } // the chats and tasks that have a command running, as last seen: source|id
const codex = codexReader(home, { runs: (id) => Date.now() - commands.at < 60000 && commands.ids.has(`codex|${id}`) }), mistral = mistralReader(home)
const git = gitReader(roots, { active: () => seen(working), gap: once ? 0 : 300 })
/** The optional plug-in: a command that prints { queue, orders, lanes, blocked } as JSON. */
async function work() {
  if (!cfg.work) return null
  if (!Array.isArray(cfg.work)) throw new Error('"work" in collector.json must be a list: the command, then its arguments')
  const [cmd, ...args] = cfg.work.map(full)
  const r = await run(cmd === 'node' ? process.execPath : cmd, args, { cwd: top, timeout: 90000 })
  if (!r.ok) throw new Error(`The work plug-in failed: ${r.err}`)
  try { return JSON.parse(r.out) } catch { throw new Error('The work plug-in did not print JSON') }
}
// source, pause between readings, how long the hub trusts a reading that nothing has confirmed since. Git's is long because
// one pass over many big checkouts is; each of its cards says when that checkout was read.
let checkouts = [], projects = []
const places = (r) => r.items.map((s) => s.cwd).filter(Boolean)
/** A chat on the board with what was asked in it, for a handover: { agent, title, cwd, state, asked, last }. */
async function chatOf(source, id) {
  const item = source !== 'others' && Object.hasOwn(chats, String(source)) && chats[source]?.items.find((s) => s.id === id)
  return item ? { agent: item.agent, title: item.title, cwd: item.cwd, state: item.state, compacted: item.compacted, ...talk(home, source, item) } : null
}
/** Writes down what a new chat needs to go on with an old one, in a file that only this user can read. Gives its path. */
async function fresh({ source, id }) {
  const was = await chatOf(source, id); if (!was) throw new Error('That session is no longer on this computer\'s board')
  const dir = join(dataDir(home), 'fresh'), path = join(dir, `${randomUUID()}.md`), text = freshBrief(was, await standOf(was.cwd))
  mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(path, text, { mode: 0o600 })
  tidy(); return path
}
/** Deletes what was written down for new chats more than 30 days ago. */
function tidy() { const dir = join(dataDir(home), 'fresh'); try { for (const n of readdirSync(dir)) try { if (Date.now() - statSync(join(dir, n)).mtimeMs > 30 * 86400000) rmSync(join(dir, n)) } catch { /* gone */ } } catch { /* none yet */ } }
const mayStart = cfg.allowStart === true, agents = mayStart ? findAgents(home, cfg.agents) : {}
const checkoutOf = (p) => checkouts.filter((c) => inside(p, c)).sort((a, b) => b.length - a.length)[0] || p
const tasks = taskList(home, { agents, knows: (p) => checkouts.includes(p) || seen(places).includes(p), checkout: checkoutOf, limit: Number(cfg.maxTasks) || 3, chat: chatOf, notes: (cwd, writes) => { const at = checkoutOf(cwd), r = checkouts.includes(at) && projects.find((p) => p.trees.includes(at)); return r ? notesFor(at, r.path, writes) : '' } })
const noteJobs = {
  notes: ({ cwd, prompt, from }) => saveNotes(noted(cwd), prompt ?? '', from),
  tell: ({ cwd }) => tellChats(noted(cwd)),
}
const teamJobs = {
  team: ({ cwd, options }) => tasks.settle(() => setTeam(home, noted(cwd), options)),
  link: ({ agent, options }) => link(home, String(agent), options === 'on', agents[agent]),
  halt: () => tasks.halt(() => nothingAllowed(home)),
}
// The message board: a copy of it here, and what sessions here ask of it. The hub it belongs to is the one this was started by.
const board = desk(home)
/** For the page: { items: which projects use the board, links: whether each agent's chats have the tools and the hook, problems }. */
function boardNow() {
  const problems = [], links = [], ran = heard(home), hub = board.hub()?.id; let on = {}; try { on = boards(home) } catch (e) { problems.push(`Which projects use it: ${e.message}`) }
  for (const agent of ['Claude', 'Codex']) if (Object.hasOwn(agents, agent)) try { links.push({ agent, tools: linkOf(home, agent), hooks: hooksOf(home, agent), heard: ran[agent] || null }) } catch (e) { problems.push(`${agent}'s settings: ${e.message}`) }
  return { items: projects.map((p) => ({ project: p.name, path: p.path, channel: board.me() ? channelOf(p, board.me().id) : null, on: !Object.hasOwn(on, p.path) ? null : on[p.path] === hub ? 'here' : 'other' })), links, problems }
}
const boardJobs = {
  board: (m) => board.take(m),
  answered: (m) => board.answered(m),
  boardin: ({ cwd, options }) => { if (options === 'on' && !board.hub()) throw new Error('The hub has not sent its message board yet. Try again in a moment'); return setBoard(home, noted(cwd), options === 'on' ? board.hub().id : null) },
  hooks: async ({ agent, options }) => { if (options === 'on' && linkOf(home, String(agent)) !== 'on') await link(home, String(agent), true, agents[agent]); await setHooks(home, String(agent), options === 'on') },
}
/** Takes what sessions here ask to the hub. */
async function boardPost() { if (mayStart && !once) for (const r of board.waiting()) await write({ type: 'board', ...r }) }
/** The agents at work now, for what they have running: tasks, and chats that are not a task's own. A Codex chat counts as stalled once it is silent, so what it runs decides that. */
function atWork() {
  const mine = tasks.running(), own = new Set(tasks.list().items.map((t) => t.session))
  return [...mine, ...['claude', 'codex', 'mistral', 'others'].flatMap((source) => (chats[source]?.items || []).filter((s) => (s.state === 'working' || (source === 'codex' && s.state === 'stalled' && Date.now() - s.at < 3 * 3600000)) && s.cwd && !own.has(s.id) && s.where !== 'exec').map((s) => ({ source, id: s.id, cwd: s.cwd, pid: s.pid || null, at: s.at })))]
}
const activity = activityReader(atWork), terminals = terminalReader({ own: () => tasks.running().map((t) => t.pid), more: () => addedPrograms(home) })
let models = [] // on this computer, as last seen
const hello = () => ({ type: 'hello', host: hostname(), platform: platform(), agents: [...new Set([...installed(), ...Object.keys(agents)])], canStart: mayStart ? Object.keys(agents) : null, room: Number(cfg.maxTasks) || 3, board: mayStart, limits: Object.fromEntries(jobs.map(([s, , l]) => [s, l])) })
/** Looks again at which agents there are. When that changed, the hub is told, and gets every reading anew. */
async function lookForAgents() {
  if (!mayStart) return
  const now = findAgents(home, cfg.agents), was = JSON.stringify(agents); if (JSON.stringify(now) === was) return
  for (const k of Object.keys(agents)) delete agents[k]
  Object.assign(agents, now); before.clear(); await write(hello())
}
async function ais() { models = await modelsHere(); if (!once) await lookForAgents(); return aisNow(home, mayStart ? agents : findAgents(home, cfg.agents), models) }
const aiJobs = {
  // Only a model that was found here can be added from a page. A program is added on the computer itself: swarm ai add.
  addai: ({ agent, source, options }) => { if (!models.some((m) => m.server === source && m.model === options)) throw new Error('That model is not on this computer now'); if (!agents.Codex) throw new Error('Models on this computer work through Codex, which was not found here'); return addAI(home, agent, { server: source, model: options }) },
  dropai: ({ agent }) => removeAI(home, agent),
}
const noted = (cwd) => { if (!projects.some((p) => p.path === cwd)) throw new Error('That is not a project the hub knows on this computer'); return cwd }
function docsNow() {
  const inRepo = (p) => checkouts.some((c) => inside(p, c)), loose = seen(places).filter((p) => !inRepo(p) && existsSync(p))
  return docs([...projects, ...loose.map((path) => ({ name: path.split(/[\\/]/).filter(Boolean).pop(), path }))])
}
const jobs = [
  ['tasks', 1000, 20000, () => tasks.list()], ['health', 10000, 60000, healthReader()],
  ['claude', 1500, 20000, chat('claude', () => claude(home))],
  ['codex', 3000, 30000, chat('codex', () => codex())], ['mistral', 3000, 30000, chat('mistral', () => mistral())],
  ['others', 15000, 60000, chat('others', () => terminals())], ['activity', 5000, 60000, async () => { const r = await activity(); commands = { at: Date.now(), ids: new Set(r.items.filter((i) => i.kind && i.kind !== 'server').map((i) => `${i.source}|${i.id}`)) }; return r }],
  ['git', 10000, 900000, async () => { const r = await git(), had = projects.map((p) => p.path).join('\n'); checkouts = r.items.flatMap((x) => x.trees.filter((t) => !t.error).map((t) => t.path)); projects = r.items.map((x) => ({ name: x.name, path: x.repo, same: x.same, trees: x.trees.map((t) => t.path) })); board.know(projects); if (!once && projects.map((p) => p.path).join('\n') !== had) { tick('notes', () => allNotes(projects)); tick('team', () => teamNow(home, projects, agents)); tick('board', boardNow) } return r }],
  ['docs', 60000, 300000, docsNow], ['usage', 60000, 300000, usageReader(home)], ['notes', 10000, 60000, () => allNotes(projects)], ['team', 10000, 60000, () => teamNow(home, projects, agents)], ['board', 10000, 60000, boardNow], ['ai', 15000, 120000, ais], ['work', 180000, 300000, work],
]
/** What `swarm doctor` asks of each computer: { type, host, node, canStart, agents: [{ name, signedIn }], problems, notes }. */
async function doctor() {
  const problems = cfgError ? [cfgError] : [], found = findAgents(home, cfg.agents)
  if (!(await run('git', ['--version'], { timeout: 10000 })).ok) problems.push('git is not installed, so git work cannot be shown')
  for (const r of roots) if (!existsSync(r)) problems.push(`The folder ${r} in collector.json ("roots") does not exist`)
  if (!roots.length) problems.push('No folder to look for projects in. Set "roots" in collector.json')
  for (const [what, ...at] of [['tasks cannot be started', 'tasks', 'lock'], ['notes cannot be changed', 'notes.lock'], ['the message board cannot be set up', 'board.lock']]) {
    const lock = join(dataDir(home), ...at)
    try { if (Date.now() - statSync(lock).mtimeMs > 60000) problems.push(`A lock was left behind, so ${what}. Delete ${lock}`) } catch { /* none, as it should be */ }
  }
  // Only whether it worked is used: what these commands print names the account.
  const signedIn = await Promise.all(Object.entries(found).map(async ([name, [cmd, ...first]]) => { const ask = agentOf(name, readAdded(home)[name]).signedIn; return { name, signedIn: ask && (await run(cmd, [...first, ...ask], { timeout: 15000 })).ok } }))
  const notes = installed().filter((n) => AGENTS[n] && !found[n]).map((n) => `${n} can be watched but not started: its command "${AGENTS[n].command}" was not found`)
  return { type: 'doctor', host: hostname(), node: process.versions.node, canStart: cfg.allowStart === true, agents: signedIn, problems, notes }
}
/** The same, asked over SSH on a Mac: from the desktop session, which is where tasks run and sign-ins can be seen. */
async function doctorInDesktop() {
  const dir = dataDir(home), name = `doctor-${randomUUID()}`, out = join(dir, `${name}.out`), label = `local.swarm.${name}`
  mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(out, '', { mode: 0o600 })
  try {
    if (!await inDesktop(label, [fileURLToPath(import.meta.url), '--doctor'], { cwd: dir, plist: join(dir, `${name}.plist`), out })) return null
    for (const until = Date.now() + 25000; Date.now() < until;) { const t = readFileSync(out, 'utf8'); if (t.endsWith('\n')) return JSON.parse(t); await new Promise((r) => setTimeout(r, 100)) }
    return null
  } catch { return null } finally { await leaveDesktop(label); rmSync(out, { force: true }) }
}
async function request(m) {
  let error = null, found, brief
  try {
    if (!mayStart && !['halt', 'forget', 'fresh'].includes(m.do)) throw new Error('Starting tasks is off on this computer. Set "allowStart": true in its collector.json')
    if (Object.hasOwn(noteJobs, m.do)) await noteJobs[m.do](m)
    else if (Object.hasOwn(teamJobs, m.do)) await teamJobs[m.do](m)
    else if (Object.hasOwn(aiJobs, m.do)) await aiJobs[m.do](m)
    else if (Object.hasOwn(boardJobs, m.do)) await boardJobs[m.do](m)
    else if (m.do === 'forget') found = await tasks.forget(m)
    else if (m.do === 'fresh') brief = await fresh(m)
    else if (['start', 'reply', 'stop', 'review', 'handoff'].includes(m.do)) await tasks[m.do](m)
    else throw new Error('Unknown request')
  } catch (e) { error = String(e.message || e).slice(0, 240) }
  await write({ type: 'reply', req: m.req, error, found, brief })
  if (error || brief || m.do === 'board' || m.do === 'answered') return
  if (Object.hasOwn(boardJobs, m.do)) { await tick('board', boardNow); return }
  if (Object.hasOwn(aiJobs, m.do)) { await tick('ai', ais); return }
  if (Object.hasOwn(noteJobs, m.do)) tick('notes', () => allNotes(projects)); else tick('tasks', () => tasks.list())
  if (Object.hasOwn(teamJobs, m.do)) tick('team', () => teamNow(home, projects, agents))
}
if (process.argv.includes('--doctor')) { await write((overSsh() && await doctorInDesktop()) || await doctor()); process.stdout.write('', () => process.exit(0)); await new Promise(() => {}) }
await write(hello())
if (once) { for (const [s, , , f] of jobs) await tick(s, f); process.stdout.write('', () => end()) } else {
  let waiting = ''
  process.stdin.setEncoding('utf8').on('end', () => end()).on('error', () => end()).on('data', (d) => {
    waiting += d
    const lines = waiting.split('\n'); waiting = lines.pop()
    if (waiting.length > 1000000) waiting = ''
    for (const l of lines) { let m; try { m = JSON.parse(l) } catch { continue } if (m && typeof m.req === 'string') request(m) }
  })
  for (const [s, ms, , f] of jobs) (async () => { while (!ending) { await tick(s, f); await new Promise((r) => setTimeout(r, ms)) } })()
  setInterval(() => { if (!blocked) write({ type: 'beat' }) }, 5000); tidy(); tidyBoard(home); setInterval(() => { tidy(); tidyBoard(home) }, 3600000)
  setInterval(() => { try { board.beat() } catch { /* the disk is full, for one: sessions are told that the board is away */ } }, 5000);
  (async () => { while (!ending) { await boardPost().catch(() => {}); await new Promise((r) => setTimeout(r, 300)) } })()
}
