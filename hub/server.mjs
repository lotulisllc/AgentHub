#!/usr/bin/env node
// The hub: one collector per computer (local or over ssh), one page, pushed live. Listens on this computer only.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newsWatcher, tell } from './alerts.mjs'
import { cards } from './cards.mjs'
import { SOURCES, checked } from './check.mjs'
import { SERVICE, VERSION, collector, settings } from './config.mjs'

const here = dirname(fileURLToPath(import.meta.url))
let cfg, port, cfgPath
try { ({ cfg, port, path: cfgPath } = settings()) } catch (e) { console.error(e.message); process.exit(1) }
const quietMs = (Number(cfg.quietMinutes) > 0 ? Number(cfg.quietMinutes) : 15) * 60000 // a working agent silent for this long is shown as quiet
const alertCommand = Array.isArray(cfg.alertCommand) && cfg.alertCommand.length ? cfg.alertCommand.map(String) : null
const SILENT = cfg.silentMs || 20000 // no line for this long: the computer is offline
const MAX_LINE = 16 * 1024 * 1024, MAX_WAITING = 16 * 1024 * 1024
const runUrl = /^https?:\/\//.test(cfg.runUrl || '') ? cfg.runUrl : null

// Each source: { data, error, fresh, checked, limit }. fresh is false from a disconnect until that source is read again.
const machines = new Map(cfg.machines.map((m) => [m.id, { id: m.id, name: String(m.name || m.id), online: false, lastSeen: null, error: null, host: null, agents: [], canStart: null, reads: [], quietMs, sources: {} }]))
const links = new Map() // machine id -> ask(request) on its open connection
const FILES = { '/': ['index.html', 'text/html'], '/app.mjs': ['app.mjs', 'text/javascript'], '/cards.mjs': ['cards.mjs', 'text/javascript'], '/style.css': ['style.css', 'text/css'] }
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const clients = new Set(), children = new Set()
let stopping = false
function send(c, o) {
  if (c.writableLength > MAX_WAITING) { clients.delete(c); c.destroy(); return } // a page that stopped reading: it connects again
  c.write(`data: ${JSON.stringify(o)}\n\n`)
}
const push = (m) => { for (const c of clients) send(c, m) }

function connect(m, wait = 1000) {
  if (stopping) return
  const state = machines.get(m.id)
  const [cmd, args] = collector(m)
  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  children.add(child)
  const read = new Set() // the sources read on this connection
  let heard = Date.now(), errText = '', good = false, ended = false, parts = [], size = 0, limits = {}
  child.stdin.on('error', () => {})
  const asked = new Map() // request id -> its answer's receiver
  const ask = (o) => new Promise((resolve) => {
    const done = (r) => { clearTimeout(timer); asked.delete(o.req); resolve(r) }
    const timer = setTimeout(() => done({ error: 'No answer yet. Look whether it happened before you try again' }), 15000)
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
    if (d.type === 'reply') { asked.get(d.req)?.({ error: d.error }); return }
    if (d.type === 'hello') { good = true; read.clear(); links.set(m.id, ask); state.canStart = d.canStart; limits = d.limits; state.reads = Object.keys(limits); for (const k of Object.keys(state.sources)) if (state.reads.length && !state.reads.includes(k)) delete state.sources[k]; Object.assign(state, { online: true, error: null, host: d.host, agents: d.agents, platform: d.platform }); changed = true }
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
  function drop(why) { errText = why; child.kill(); setTimeout(() => { if (children.has(child)) child.kill('SIGKILL') }, 1500); end(why) }
  function end(why) {
    if (ended) return
    ended = true
    clearInterval(watch)
    if (links.get(m.id) === ask) links.delete(m.id)
    for (const done of asked.values()) done({ error: 'The connection ended. Look whether it happened before you try again' })
    state.online = false; state.error = (errText.trim().split('\n').pop() || why || 'the connection ended').slice(0, 240)
    for (const s of Object.values(state.sources)) s.fresh = false
    push(state)
    setTimeout(() => connect(m, good ? 1000 : Math.min(wait * 2, 30000)), wait)
  }
  child.on('error', (e) => { children.delete(child); end(e.message) }).on('close', () => { children.delete(child); end() })
}

/** Starts, answers or stops a task. Only this page may ask: a browser names the page a request comes from in Origin. */
function act(req, res) {
  const say = (code, o) => { if (!res.headersSent) res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(o)) }
  if (req.headers.origin !== `http://${req.headers.host}`) { say(403, { error: 'Only the hub\'s own page may do this' }); req.resume(); return }
  if (!/^application\/json(;|$)/.test(req.headers['content-type'] || '')) { say(415, { error: 'JSON only' }); req.resume(); return }
  const parts = []; let size = 0
  req.on('error', () => {}).on('data', (d) => { size += d.length; if (size > 300000) { say(413, { error: 'That text is too long' }); req.destroy() } else parts.push(d) }).on('end', () => answer().catch(() => say(500, { error: 'The hub could not do that' })))
  async function answer() {
    let b; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { return say(400, { error: 'That request could not be read' }) }
    const keys = ['machine', 'do', 'id', 'agent', 'cwd', 'mode', 'prompt', 'anyway']
    if (!b || typeof b !== 'object' || keys.some((k) => b[k] !== undefined && typeof b[k] !== 'string')) return say(400, { error: 'That request could not be read' })
    const ask = links.get(b.machine)
    if (!ask) return say(409, { error: 'That computer is not connected now' })
    const r = await ask({ req: randomUUID(), do: b.do, id: b.id, agent: b.agent, cwd: b.cwd, mode: b.mode, prompt: b.prompt, anyway: b.anyway })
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
    return
  }
  if (req.url === '/api/state') return json([...machines.values()])
  if (req.url === '/config') return json({ app: 'agent-hub', version: VERSION, pid: process.pid, settings: cfgPath, atLogin: process.env.XPC_SERVICE_NAME === SERVICE, runUrl, sources: SOURCES })
  const f = Object.hasOwn(FILES, req.url) && FILES[req.url]
  if (f) { res.writeHead(200, { 'content-type': `${f[1]}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': CSP, 'referrer-policy': 'no-referrer' }).end(readFileSync(join(here, f[0]))); return }
  res.writeHead(404).end()
})
server.on('error', (e) => { console.error(e.message); process.exit(1) })
server.listen(port, '127.0.0.1', () => { console.log(`Agent Hub: http://localhost:${server.address().port}`); for (const m of cfg.machines) connect(m) })
setInterval(() => push({ beat: true }), 5000) // the page calls its data old when these stop
const news = newsWatcher()
setInterval(() => {
  const all = [...machines.values()]; let n
  try { n = news(cards(all), all) } catch (e) { console.error(`The cards could not be made: ${e.message}`); return } // one computer's odd message must not end the hub
  if (n.length) tell(n, { alerts: cfg.alerts !== false, alertCommand }).catch((e) => console.error(`An alert could not be sent: ${e.message}`))
}, Math.min(5000, quietMs))
async function stop() {
  if (stopping) return
  stopping = true
  for (const c of children) { c.stdin.end(); c.kill() }
  const until = Date.now() + 1500
  while (children.size && Date.now() < until) await new Promise((r) => setTimeout(r, 25))
  for (const c of children) c.kill('SIGKILL')
  process.exit(0)
}
process.on('SIGTERM', stop).on('SIGINT', stop).on('SIGHUP', stop)
