#!/usr/bin/env node
// The hub: one collector per computer (local or over ssh), one page, pushed live. Listens on this computer only.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newsWatcher, tell } from './alerts.mjs'
import { messageBoard } from './board.mjs'
import { CHATS, COMPACT, cards, sessions } from './cards.mjs'
import { SOURCES, checked } from './check.mjs'
import { clean, enlist, examine, isHost, prepare } from './computers.mjs'
import { VERSION, boardFile, changeSettings, collector, isHub, isName, namedHubs, networkFile, queueFile, service, settings, top } from './config.mjs'
import { finder } from './network.mjs'
import { newClaudeChat } from '../windows/editor.mjs'
import { idleSeconds, newTopic, phoneSettings, send as sendToPhone, toPhone, whenToTell } from './phone.mjs'
import { workQueue } from './queue.mjs'
import { updates } from './update.mjs'
import { run, stopAll } from '../collector/util.mjs'


const here = dirname(fileURLToPath(import.meta.url))
let cfg, port, cfgPath, name
try { ({ cfg, port, path: cfgPath, name } = settings()) } catch (e) { console.error(e.message); process.exit(1) }
const quietMs = (Number(cfg.quietMinutes) > 0 ? Number(cfg.quietMinutes) : 15) * 60000 // a working agent silent for this long is shown as quiet
const alertCommand = Array.isArray(cfg.alertCommand) && cfg.alertCommand.length ? cfg.alertCommand.map(String) : null
const SILENT = cfg.silentMs || 20000 // no line for this long: the computer is offline
const MAX_LINE = 16 * 1024 * 1024, MAX_WAITING = 16 * 1024 * 1024
const SLOW = ['review', 'handoff', 'link', 'fresh'] // these read the changes in a project first, or wait for an agent's own command
const runUrl = /^https?:\/\//.test(cfg.runUrl || '') ? cfg.runUrl : null

// Each source: { data, error, fresh, checked, limit }. fresh is false from a disconnect until that source is read again.
const blank = (m) => ({ id: m.id, name: String(m.name || m.id), type: m.type || 'local', to: m.type === 'ssh' ? m.host : null, online: false, off: m.off === true, lastSeen: null, error: null, host: null, agents: [], canStart: null, room: null, board: null, reads: [], quietMs, sources: {} })
const machines = new Map(cfg.machines.map((m) => [m.id, blank(m)]))
const links = new Map() // machine id -> ask(request) on its open connection
const closers = new Map() // machine id -> ends its connection for good
const FILES = { '/': ['index.html', 'text/html'], '/app.mjs': ['app.mjs', 'text/javascript'], '/cards.mjs': ['cards.mjs', 'text/javascript'], '/style.css': ['style.css', 'text/css'] }
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const clients = new Set(), children = new Set()
let stopping = false
function send(c, o) {
  if (c.writableLength > MAX_WAITING) { clients.delete(c); c.destroy(); return } // a page that stopped reading: it connects again
  c.write(`data: ${JSON.stringify(o)}\n\n`)
}
const push = (m) => { for (const c of clients) send(c, m) }
const net = finder({ file: cfg.networkCommand ? null : networkFile({ path: cfgPath, name }), command: Array.isArray(cfg.networkCommand) ? cfg.networkCommand.map(String) : null, machines: () => cfg.machines, changed: () => push(network()) })
let phone = cfg.sample ? null : phoneSettings(cfg.phone), phoneLast = null, phoneUnsure = false // when something was last sent to the phone, and what went wrong; whether this Mac does not say if anyone is at it
/** Asks a computer something for the queue. */
const askFor = async (id, o) => { const ask = links.get(id); return ask ? ask({ req: randomUUID(), ...o }) : { error: 'That computer is not connected now' } }
const queue = workQueue({ file: cfg.sample ? null : queueFile({ path: cfgPath, name }), begin: cfg.sample ? { items: (cfg.queue || []).map((x) => ({ at: Date.now(), after: null, machine: null, cwd: null, ...x })), begun: cfg.begun || [], holds: [] } : null, all: () => [...machines.values()], ask: askFor, changed: () => push(network()) })
// The message board. The computers get what changed on it, and the pages too.
const board = messageBoard({ file: cfg.sample ? ':memory:' : boardFile({ path: cfgPath, name }), changed: () => boardLater() }), copies = new Map() // computer -> up to which change it has the board
const sample = cfg.sample ? await import('../examples/board.mjs') : null
if (cfg.sample) try { board.begin() } catch { /* this Node has no SQLite: the page says so */ }
if (cfg.sample) for (const { by, ...what } of sample.posts(Date.now())) board.sample(what, by)
if (cfg.sample) for (const { by, ...what } of sample.sessions()) board.sample(what, by)
let boardSoon = null, shownTo = 0
const boardLater = () => { boardSoon ||= setTimeout(() => { boardSoon = null; boardNow(); for (const id of links.keys()) tellBoard(id) }, 100) }
/** A page takes this for a beat when it is of an older version. */
const boardNews = (r) => { const n = board.news(r); return { beat: true, board: { id: board.about()?.id || null, r: n?.r || 0, full: n?.full ?? true, items: n?.items || [], ...board.more() } } }
function boardNow() { const n = boardNews(shownTo); shownTo = n.board.r; push(n) }
/** Brings a computer's copy of the board up to date, in parts. Resolves once it has what there was when this was asked. */
function tellBoard(id) {
  const ask = links.get(id), m = machines.get(id), about = board.about(); if (!ask || !m?.board || !about) return Promise.resolve()
  let c = copies.get(id); if (c?.ask !== ask) copies.set(id, c = { ask, r: null, last: Promise.resolve() })
  return (c.last = c.last.then(async () => {
    if (links.get(id) !== ask) return
    const n = board.news(c.r); if (!n || (c.r !== null && !n.items.length)) return
    let items = n.items, full = n.full
    do {
      let size = 0, k = 0; while (k < items.length && (k === 0 || size < 200000)) { size += JSON.stringify(items[k]).length; k += 1 } // a computer reads lines of a million signs at most
      const part = items.slice(0, k), r = await ask({ req: randomUUID(), do: 'board', hub: { id: about.id, name }, me: { id, name: m.name }, full, more: k < items.length, items: part }); items = items.slice(k); full = false
      if (r.error) { c.r = null; setTimeout(() => tellBoard(id), 30000).unref(); return }
    } while (items.length)
    c.r = n.r; board.reached(id, n.items.filter((x) => !x.gone).map((x) => x.n))
  }))
}
/** What a session asked, by way of its computer. That computer is named as the hub knows it. */
async function boardAsk(id, { id: which, what }) {
  let answer; try { answer = board.ask(what.do === 'post' ? { ...what, id: which } : what, { agent: what.by?.agent, id: what.by?.id, machine: id, on: machines.get(id)?.name || id }) } catch (e) { answer = { error: String(e.message || e).slice(0, 400) } }
  if (!what.quiet && !answer.error && what.do !== 'find' && what.do !== 'thread') await tellBoard(id) // so that who posted reads its own post
  links.get(id)?.({ req: randomUUID(), do: 'answered', id: which, answer })
}
const cardsNow = (all) => cards(all, Date.now(), queue.view(), rule())
/** How often a session may be compacted, and the ones that may go on all the same. */
const rule = () => ({ limit: cfg.compactions === 'none' ? 0 : Number.isInteger(cfg.compactions) && cfg.compactions > 0 ? cfg.compactions : COMPACT, on: cfg.compacted && typeof cfg.compacted === 'object' ? cfg.compacted : {} })
// Whether there is a newer Swarm. It is put in by a program of its own, because the hub has to end for it.
const newest = cfg.sample ? null : updates({ on: () => cfg.updates !== false, changed: () => push(network()) }); let updating = false
function update(sha) {
  const env = { ...process.env, ...(name ? { SWARM_NAME: name } : {}) }; delete env.SWARM_CHILD
  const child = spawn(process.execPath, [join(top, 'bin', 'swarm.mjs'), 'update', '--to', sha], { cwd: homedir(), env, detached: true, windowsHide: true, stdio: 'ignore' })
  const over = () => { updating = false; push(network()) }; updating = true; push(network()); child.on('error', over).on('exit', over); child.unref() // still here then: it did not get as far as ending this hub
}
const network = () => ({ ...net.view(), update: newest && { ...newest.view(), updating }, queue: queue.view(), compactions: rule(), phone: phone && { ...phone, last: phoneLast, unsure: phoneUnsure }, ...(cfg.sample ? { host: 'This computer', sample: true } : {}), version: VERSION, hub: name, computers: [...machines.keys()] })

function connect(m, wait = 1000) {
  const state = machines.get(m.id)
  if (stopping || !state || state.off) return
  const [cmd, args] = collector(m)
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  children.add(child)
  const read = new Set() // the sources read on this connection
  let heard = Date.now(), errText = '', good = false, ended = false, again = true, parts = [], size = 0, limits = {}
  child.stdin.on('error', () => {})
  const asked = new Map() // request id -> its answer's receiver
  const ask = (o) => new Promise((resolve) => {
    const done = (r) => { clearTimeout(timer); asked.delete(o.req); resolve(r) }
    const timer = setTimeout(() => done({ error: 'No answer yet. Look whether it happened before you try again' }), SLOW.includes(o.do) ? 60000 : 15000)
    asked.set(o.req, done); child.stdin.write(`${JSON.stringify(o)}\n`)
  })
  child.stderr.on('data', (d) => { errText = (errText + d).slice(-400) })
  /** What one computer sends can end only its own connection. */
  const line = (l) => { try { take(l) } catch (e) { drop(`its message could not be used: ${e.message}`) } }
  function take(l) {
    if (ended || !l.trim()) return
    let raw; try { raw = JSON.parse(l) } catch { return } // a login banner, for one
    const d = checked(raw)
    if (!d) { errText = 'this computer sent something that is not from a collector'; return }
    heard = Date.now(); state.lastSeen = heard
    let changed = !state.online
    if (d.type === 'board') { if (good) boardAsk(m.id, d); return }
    if (d.type === 'reply') { asked.get(d.req)?.({ error: d.error, found: d.found, brief: d.brief }); return }
    if (d.type === 'hello') { good = true; read.clear(); links.set(m.id, ask); state.canStart = d.canStart; state.room = d.room; state.board = d.board; limits = d.limits; state.reads = Object.keys(limits); for (const k of Object.keys(state.sources)) if (state.reads.length && !state.reads.includes(k)) delete state.sources[k]; Object.assign(state, { online: true, error: null, host: d.host, agents: d.agents, platform: d.platform }); changed = true; if (d.board) tellBoard(m.id) }
    if (!good) return
    const s = state.sources[d.source]
    if (d.type === 'data') {
      read.add(d.source)
      const limit = Math.min(Math.max(limits[d.source] || 60000, 50), 3600000)
      state.sources[d.source] = d.error ? { data: s?.data ?? null, error: d.error, fresh: false, checked: heard, limit } : { data: d.data, error: null, fresh: true, checked: heard, limit }
      changed = true
    }
    if (d.type === 'check' && s && read.has(d.source)) { s.checked = heard; if (!s.fresh && !s.error) { s.fresh = true; changed = true } }
    if (changed) push(state)
  }
  child.stdout.on('data', (d) => {
    let from = 0, at
    while ((at = d.indexOf(10, from)) >= 0) { parts.push(d.subarray(from, at)); const l = Buffer.concat(parts).toString('utf8'); parts = []; size = 0; from = at + 1; line(l) }
    if (from < d.length) { parts.push(d.subarray(from)); size += d.length - from }
    if (size > MAX_LINE) { parts = []; size = 0; drop('this computer sent a line that is too long') }
  })
  const watch = setInterval(() => {
    if (Date.now() - heard > SILENT) { drop(`no answer for ${Math.round(SILENT / 1000)} seconds`); return }
    let changed = false
    for (const s of Object.values(state.sources)) if (s.fresh && Date.now() - s.checked > s.limit) { s.fresh = false; changed = true }
    if (changed) push(state)
  }, Math.min(1000, SILENT / 4))
  closers.set(m.id, () => { again = false; drop('disconnected') })
  function drop(why) { errText = why; child.kill(); setTimeout(() => { if (children.has(child)) child.kill('SIGKILL') }, 1500); end(why) }
  function end(why) {
    if (ended) return
    ended = true
    clearInterval(watch)
    if (links.get(m.id) === ask) links.delete(m.id)
    for (const done of asked.values()) done({ error: 'The connection ended. Look whether it happened before you try again' })
    state.online = false; state.error = (errText.trim().split('\n').pop() || why || 'the connection ended').slice(0, 240)
    for (const s of Object.values(state.sources)) s.fresh = false
    if (!again) return
    push(state)
    setTimeout(() => { if (again) connect(m, good ? 1000 : Math.min(wait * 2, 30000)) }, wait)
  }
  child.on('error', (e) => { children.delete(child); end(e.message) }).on('close', () => { children.delete(child); end() })
}

/** Changes one computer in the settings, here and in the file. */
function amend(id, f) { changeSettings((now) => ({ ...now, machines: now.machines.flatMap((m) => m.id === id ? f({ ...m }) : [m]) })); cfg.machines = cfg.machines.flatMap((m) => m.id === id ? f({ ...m }) : [m]) }
function admit(entry) { cfg.machines = [...cfg.machines, entry]; machines.set(entry.id, blank(entry)); push(machines.get(entry.id)); push(network()); connect(entry) }
/** Checks a computer that was found, and makes it one of the hub's when all is well. Otherwise its card says what to do. */
async function take(id, { host, name: called }) {
  net.checking(id, true)
  try {
    const p = await prepare(host); if (stopping) return
    if (p.problem) { net.set(id, { problem: p.problem, todo: p.todo, run: p.run, tried: host }); return }
    const m = { name: called, type: 'ssh', host, command: p.command }, seen = await examine(m); if (stopping) return
    if (!seen.report) { net.set(id, { problem: seen.error, todo: seen.hint || 'Put this right on that computer, then try again', tried: host }); return }
    const entry = enlist(m)
    net.set(id, { tried: host }); net.met(host, net.item(id)?.address); admit(entry)
  } catch (e) { net.set(id, { problem: String(e.message || e).slice(0, 240), todo: 'Try again', tried: host }) } finally { net.checking(id, false) }
}
/** The hubs on this computer, and whether each answers: [{ name, port, running, here }]. */
async function hubs() {
  let first = []; try { first = [{ name: '', port: settings('').port }] } catch { /* its settings are broken */ }
  return Promise.all([...first, ...namedHubs()].map(async (h) => {
    if (h.name === name) return { ...h, port: server.address().port, running: true, here: true }
    let running = false; try { const o = await (await fetch(`http://127.0.0.1:${h.port}/config`, { signal: AbortSignal.timeout(1500) })).json(); running = isHub(o) && o.hub === h.name } catch { /* not running */ }
    return { ...h, running, here: false }
  }))
}
/** A chat on the board. Throws when it is not there. */
const chatOn = ({ machine, source, id }) => { const m = machines.get(machine), s = m && CHATS.includes(source) && sessions(m, source).find((x) => x.id === id); if (!s) throw new Error('That chat is no longer on the board'); return s }
/** Notes that a session may go on although it was compacted often: the limit counts anew from here. The latest 200 are kept. */
function letOn(id, at = 0, how) { const f = (was) => Object.fromEntries([...Object.entries(was || {}).filter(([k]) => k !== id), [id, { at: at || 0, how }]].slice(-200)); changeSettings((now) => ({ ...now, compacted: f(now.compacted) })); cfg.compacted = f(cfg.compacted); push(network()) }
const freshening = new Set() // the chats that a new one is being made ready for
/** Lets a new chat go on with an old one. It opens in VS Code with its first words filled in when that can be done from here; otherwise the person takes them along. */
async function freshChat(s, { machine, source, id }) {
  const r = await askFor(machine, { do: 'fresh', source, id })
  if (r.error || !r.brief) throw new Error(!r.error || /^(Unknown request|Starting tasks is off)/.test(r.error) ? 'That computer has an older Swarm, which cannot do this. Update the folder there' : r.error)
  const prompt = `Go on with the work of an earlier chat. What you need to know is in ${r.brief} - read all of it first.`; letOn(id, s.compacted, 'fresh')
  const here = (cfg.machines.find((m) => m.id === machine)?.type || 'local') === 'local' && source === 'claude' && s.where === 'VS Code'
  return { prompt, cwd: s.cwd, opened: here && await newClaudeChat(s.cwd, prompt).catch(() => false) }
}
/** What the page may ask of the hub itself. Each throws what went wrong. */
const HERE = {
  look: () => { if (net.view().busy) throw new Error('It is already looking'); net.find('look') },
  scan: () => { if (net.view().busy) throw new Error('It is already looking'); net.find('scan') },
  connect: ({ id, user, name: called }) => {
    if (id === 'this') { if (cfg.machines.some((m) => (m.type || 'local') === 'local')) throw new Error('This computer is already one of the hub\'s'); admit(enlist({ name: clean(called).slice(0, 60) || hostname().replace(/\..*$/, '') || 'This computer', type: 'local' })); return }
    const found = net.item(id); let host = found?.tried || found?.host || id
    if (user) { if (!/^[\w.-]+$/.test(user) || user.startsWith('-')) throw new Error('That user name cannot be used'); host = `${user}@${host.replace(/^.*@/, '')}` }
    if (!isHost(host)) throw new Error('Write the name or address of a computer, such as my-laptop.local')
    if (net.isChecking(id)) throw new Error('It is being checked already')
    if (cfg.machines.some((m) => m.host === host) || net.view().items.some((i) => i.id === id && i.machine)) throw new Error('That is already one of the hub\'s computers')
    if (!found) net.set(id, {})
    take(id, { host, name: clean(called).slice(0, 60) || found?.name || host.replace(/^.*@/, '') })
  },
  off: ({ id }) => { const s = machines.get(id); if (!s) throw new Error('The hub does not have that computer'); amend(id, (m) => [{ ...m, off: true }]); closers.get(id)?.(); links.delete(id); Object.assign(s, { off: true, online: false, error: null, sources: {} }); push(s) },
  on: ({ id }) => { const s = machines.get(id); if (!s?.off) throw new Error('That computer is not switched off here'); amend(id, ({ off, ...m }) => [m]); Object.assign(s, { off: false, error: null }); push(s); connect(cfg.machines.find((m) => m.id === id)) },
  remove: ({ id }) => { if (!machines.has(id)) throw new Error('The hub does not have that computer'); amend(id, () => []); closers.get(id)?.(); links.delete(id); closers.delete(id); machines.delete(id); push(network()) },
  phone: async ({ what, options = '' }) => {
    const change = (p) => { changeSettings((now) => { const { phone: was, ...rest } = now; return p ? { ...rest, phone: p } : rest }); cfg.phone = p; if (!p || p.topic !== phone?.topic) { phoneNews = newsWatcher(forPhone, true); phoneLast = null } phone = phoneSettings(p); push(network()) }
    if (what === 'on') { if (phone) throw new Error('It is on already'); change({ ...(cfg.phone?.server ? { server: cfg.phone.server } : {}), topic: newTopic() }); return }
    if (!phone) throw new Error('Phone alerts are off')
    if (what === 'off') { change(cfg.phone.server ? { server: cfg.phone.server } : undefined); return }
    if (what === 'set') { const on = options.split(','); change({ ...cfg.phone, titles: on.includes('titles'), done: on.includes('done'), always: on.includes('always') }); return }
    if (what !== 'test') throw new Error('Unknown request')
    const error = await sendToPhone(phone, ['Swarm', 'This is a test. Alerts will look like this']); phoneLast = { at: Date.now(), error }; push(network()); if (error) throw new Error(`The test was not sent. ${error}`)
  },
  queue: ({ id, agent, machine, cwd, name: same, mode, prompt, from }) => queue.add({ id, agent, machine, cwd, same, mode, prompt, after: from }),
  queuenow: (b) => queue.now(b), queuefirst: (b) => queue.first(b), queuedrop: (b) => queue.drop(b),
  queuepause: ({ options }) => queue.pause(options === 'on'), queuego: ({ machine, agent }) => queue.goOn({ machine, agent }),
  compactions: ({ options }) => {
    const n = options === 'none' ? 'none' : /^[1-9]\d?$/.test(options || '') ? Number(options) : null; if (!n) throw new Error('Choose a number from 1 to 99, or none')
    changeSettings((now) => ({ ...now, compactions: n })); cfg.compactions = n; push(network())
  },
  updates: ({ options }) => { if (!['on', 'off'].includes(options)) throw new Error('Unknown request'); const f = ({ updates: was, ...rest }) => options === 'on' ? rest : { ...rest, updates: false }; changeSettings(f); cfg = f(cfg); push(network()); newest.tick() },
  newest: async () => { await newest.look(); const { error } = newest.view(); if (error) throw new Error(error) },
  update: ({ id }) => { const v = newest.view(); if (updating) throw new Error('It is being updated already'); if (!v.sha || v.sha !== id) throw new Error('There is another version now. Look again'); if (v.stop) throw new Error(v.stop); update(id) },
  goon: (b) => { chatOn(b); letOn(b.id, chatOn(b).compacted, 'on') },
  fresh: async ({ machine, source, id }) => {
    const s = chatOn({ machine, source, id }), k = `${machine}|${id}`; if (freshening.has(k)) throw new Error('A fresh session is being made ready already')
    freshening.add(k); try { return await freshChat(s, { machine, source, id }) } finally { freshening.delete(k) }
  },
  // The person's own part in the message board. As everywhere on this page, a program that runs as the person could ask this too: sessions are told that a post marked as the person's proves nothing.
  say: ({ prompt, options, id, name: project, from }) => { if (id && id !== 'general' && !boardChannels().has(id)) throw new Error('There is no such channel'); return board.ask({ do: 'post', id: randomUUID(), kind: options || 'update', text: prompt, channel: id || 'general', project: boardChannels().get(id) || project, reply: from || null }, { person: true }) },
  settle: ({ id }) => { board.ask({ do: 'resolve', n: id }, { person: true }) },
  unsay: ({ id }) => { board.ask({ do: 'drop', n: id }, { person: true }) },
  boardfind: ({ prompt }) => board.ask({ do: 'find', words: prompt }, { person: true }),
  boardthread: ({ id }) => board.ask({ do: 'thread', n: id }, { person: true }),
  boardcopy: () => { const d = new Date(), to = join(dirname(boardFile({ path: cfgPath, name })), `board-copy-${d.toISOString().slice(0, 19).replace(/[T:]/g, '-')}.sqlite`); board.copy(to); return { path: to } },
  hubs: async () => ({ hubs: await hubs() }),
  hub: async ({ name: which }) => {
    if (which && !isName(which)) throw new Error('Use small letters, digits and "-" for its name')
    const env = { ...process.env }; for (const k of ['SWARM_CONFIG', 'SWARM_PORT', 'SWARM_NAME']) delete env[k]
    const r = await run(process.execPath, [join(top, 'bin', 'swarm.mjs'), ...(which ? ['--hub', which] : []), '--no-open'], { env, timeout: 14000 })
    if (!r.ok) throw new Error(r.err); return { hubs: await hubs() }
  },
}
/** The channels of the projects that use this board: key -> name. */
const boardChannels = () => new Map([...machines.values()].flatMap((m) => (m.sources.board?.data?.items || []).filter((p) => p.on === 'here').map((p) => [p.channel, p.project])))
const CHANGES = ['say', 'settle', 'unsay', 'boardcopy', 'connect', 'off', 'on', 'remove', 'hub', 'phone', 'queue', 'queuenow', 'queuefirst', 'queuedrop', 'queuepause', 'queuego', 'compactions', 'updates', 'newest', 'update', 'goon', 'fresh'] // refused by a hub over sample data
/** Starts, answers or stops a task, or changes the hub's computers. Only this page may ask: a browser names the page a request comes from in Origin. */
function act(req, res) {
  const say = (code, o) => { if (!res.headersSent) res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(o)) }
  if (req.headers.origin !== `http://${req.headers.host}`) { say(403, { error: 'Only the hub\'s own page may do this' }); req.resume(); return }
  if (!/^application\/json(;|$)/.test(req.headers['content-type'] || '')) { say(415, { error: 'JSON only' }); req.resume(); return }
  const parts = []; let size = 0
  req.on('error', () => {}).on('data', (d) => { size += d.length; if (size > 300000) { say(413, { error: 'That text is too long' }); req.destroy() } else parts.push(d) }).on('end', () => answer().catch(() => say(500, { error: 'The hub could not do that' })))
  async function answer() {
    if (stopping) return say(503, { error: 'The hub is stopping' })
    let b; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { return say(400, { error: 'That request could not be read' }) }
    const keys = ['machine', 'do', 'id', 'agent', 'cwd', 'mode', 'prompt', 'anyway', 'name', 'user', 'scope', 'group', 'source', 'from', 'what', 'options']
    if (!b || typeof b !== 'object' || keys.some((k) => b[k] !== undefined && typeof b[k] !== 'string')) return say(400, { error: 'That request could not be read' })
    if (Object.hasOwn(HERE, String(b.do))) {
      if (cfg.sample && CHANGES.includes(b.do)) return say(409, { error: 'This is sample data. Start your own hub to do this' })
      try { return say(200, { error: null, ...await HERE[b.do]({ id: '', name: '', user: '', ...b }) }) } catch (e) { return say(409, { error: String(e.message || e).slice(0, 300) }) }
    }
    if (cfg.sample) return say(409, { error: 'This is sample data. Start your own hub to do this' })
    const ask = links.get(b.machine)
    if (!ask) return say(409, { error: 'That computer is not connected now' })
    if (b.do === 'boardin' && b.options === 'on') try { board.begin(); await tellBoard(b.machine) } catch (e) { return say(409, { error: e.message }) }
    const r = await ask({ req: randomUUID(), do: b.do, id: b.id, agent: b.agent, cwd: b.cwd, mode: b.mode, prompt: b.prompt, anyway: b.anyway, scope: b.scope, group: b.group, source: b.source, from: b.from, options: b.options })
    say(r.error ? 409 : 200, r)
  }
}
const server = createServer((req, res) => {
  // Only this computer's own names: a web page elsewhere cannot read the hub by pointing its name here.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(403).end(); return }
  if (req.method === 'POST' && req.url === '/api/do') return act(req, res)
  if (req.method !== 'GET') { res.writeHead(405).end(); return }
  const json = (o) => res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(JSON.stringify(o))
  if (req.url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    clients.add(res); res.on('close', () => clients.delete(res)).on('error', () => clients.delete(res))
    for (const m of machines.values()) send(res, m)
    send(res, network()); send(res, boardNews(null))
    return
  }
  if (req.url === '/api/state') return json([...machines.values()])
  if (req.url === '/api/network') return json(network())
  if (req.url === '/config') return json({ app: 'swarm', version: VERSION, hub: name, pid: process.pid, settings: cfgPath, folder: top, atLogin: process.env.XPC_SERVICE_NAME === service(), runUrl, sources: SOURCES })
  const f = Object.hasOwn(FILES, req.url) && FILES[req.url]
  if (f) { res.writeHead(200, { 'content-type': `${f[1]}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': CSP, 'referrer-policy': 'no-referrer' }).end(readFileSync(join(here, f[0]))); return }
  res.writeHead(404).end()
})
server.on('error', (e) => { console.error(e.message); process.exit(1) })
server.listen(port, '127.0.0.1', () => { console.log(`Swarm: http://localhost:${server.address().port}`); for (const m of cfg.machines) connect(m); if (cfg.search !== false && (cfg.networkCommand || !net.looked())) net.find('look'); else net.locate() })
setInterval(() => push({ beat: true }), 5000) // the page calls its data old when these stop
const news = newsWatcher(), forPhone = (c) => c.alert || c.away
let phoneNews = newsWatcher(forPhone, true), idle = null, looking = false
async function phoneRound() {
  if (!phone || looking) return
  looking = true
  try {
    if (!phone.always) idle = await idleSeconds() // looked at just before anything is sent
    const unsure = !!phone && !phone.always && idle === undefined; if (unsure !== phoneUnsure) { phoneUnsure = unsure; push(network()) }
    if (!phone) return
    const all = [...machines.values()], { topic } = phone, some = phoneNews(cardsNow(all), all, Date.now(), whenToTell(phone, idle))
    if (!some.length) return
    const error = await toPhone(() => phone, some, (c) => cardsNow([...machines.values()]).some((x) => x.key === c.key && x.state === c.state && forPhone(x)?.id === forPhone(c).id)); if (phone?.topic === topic) { phoneLast = { at: Date.now(), error }; push(network()) }
  } catch (e) { console.error(`The phone could not be told: ${e.message}`) } finally { looking = false }
}
setInterval(() => {
  const all = [...machines.values()]; let n
  try { n = news(cardsNow(all), all) } catch (e) { console.error(`The cards could not be made: ${e.message}`); return } // one computer's odd message must not end the hub
  phoneRound()
  if (n.length) tell(n, { alerts: cfg.alerts !== false, alertCommand }).catch((e) => console.error(`An alert could not be sent: ${e.message}`))
}, Math.min(5000, quietMs))
if (!cfg.sample) setInterval(() => { if (!stopping) try { queue.tick() } catch (e) { console.error(`The queue could not go on: ${e.message}`) } }, 2000)
setInterval(() => { if (!stopping) board.tick() }, 5000)
if (newest) { const see = () => { if (!stopping) newest.tick() }; setTimeout(see, 60000); setInterval(see, 1800000) } // not in the first minute, which is busy enough
async function stop() {
  if (stopping) return
  stopping = true; queue.close(); board.close()
  for (const c of children) { c.stdin.end(); c.kill() }
  const others = stopAll() // a check or a look that is still going
  const until = Date.now() + 1500
  while (children.size && Date.now() < until) await new Promise((r) => setTimeout(r, 25))
  await others; for (const c of children) c.kill('SIGKILL')
  process.exit(0)
}
process.on('SIGTERM', stop).on('SIGINT', stop).on('SIGHUP', stop)
