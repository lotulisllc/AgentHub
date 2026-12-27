import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cards, reading } from '../hub/cards.mjs'
import { checked } from '../hub/check.mjs'

const hub = fileURLToPath(new URL('../hub/server.mjs', import.meta.url)), wait = (ms) => new Promise((r) => setTimeout(r, ms))
const HELLO = { type: 'hello', host: 'h', agents: [], limits: { claude: 400 } }
const DATA = { type: 'data', source: 'claude', data: { items: [{ agent: 'Claude', id: '1', title: 'T', cwd: '/x', state: 'working', at: 1 }], problems: [] } }
/** A hub over one made-up collector: `body` is its script, with say(object). */
async function start(t, body, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-hub-')), cfg = join(dir, 'machines.json'), pids = join(dir, 'pids')
  const script = `const fs=require('fs');fs.appendFileSync(${JSON.stringify(pids)},process.pid+'\\n');const say=o=>process.stdout.write(JSON.stringify(o)+'\\n');const HELLO=${JSON.stringify(HELLO)},DATA=${JSON.stringify(DATA)};const RUN=fs.readFileSync(${JSON.stringify(pids)},'utf8').trim().split('\\n').length;setInterval(()=>{},1000);${body}`
  writeFileSync(cfg, JSON.stringify({ port: 0, alerts: false, machines: [{ id: 'm', name: 'M', type: 'command', command: [process.execPath, '-e', script] }], ...more }))
  const child = spawn(process.execPath, [hub], { env: { ...process.env, AGENT_HUB_CONFIG: cfg, AGENT_HUB_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(async () => { if (child.exitCode === null) { child.kill('SIGKILL'); await wait(100) } for (const p of all()) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) })
  const all = () => existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : []
  const url = await new Promise((r, no) => child.on('exit', () => no(new Error('the hub ended'))).stdout.on('data', (d) => { const m = /http:\/\/localhost:\d+/.exec(d); if (m) r(m[0].replace('localhost', '127.0.0.1')) }))
  const state = async () => (await (await fetch(`${url}/api/state`)).json())[0]
  const until = async (f, what) => { for (let i = 0; i < 160; i += 1) { const s = await state(); if (f(s)) return s; await wait(50) } assert.fail(`never: ${what}`) }
  return { child, url, until, pids: all }
}
test('an empty column says what is being read and where, and only for what it shows', () => {
  const m = (name, sources, online = true) => ({ name, online, reads: ['claude', 'git'], sources }), got = { checked: 1 }
  assert.equal(reading([], 'git'), 'Connecting')
  assert.match(reading([m('A', { claude: got }), m('B', { claude: got })], 'git'), /^Reading the git state of your projects on A, B\. The first time/)
  assert.equal(reading([m('A', { claude: got })], 'idle'), null); assert.match(reading([m('A', { claude: got })], 'needs'), /git state/)
  assert.equal(reading([m('A', { git: got })], 'idle'), 'Reading Claude sessions on A.'); assert.equal(reading([m('A', {}, false)], 'git'), null)
})
test('after a reconnection, an old reading is not live until it is read again', async (t) => {
  const h = await start(t, 'say(HELLO); if(RUN===1){say(DATA);setTimeout(()=>process.exit(),600)} else setTimeout(()=>say(DATA),1500)')
  await h.until((s) => s.sources.claude?.fresh, 'first reading')
  const back = await h.until((s) => s.online && h.pids().length === 2, 'reconnected')
  assert.equal(back.sources.claude.fresh, false); assert.equal(cards([back]).find((c) => c.type === 'session').off, true)
  await h.until((s) => s.sources.claude.fresh, 'read again')
})
test('a reader that stops while the beats go on is not live, and is again when it answers', async (t) => {
  const h = await start(t, "say(HELLO);say(DATA);setInterval(()=>say({type:'beat'}),50);setTimeout(()=>setInterval(()=>say({type:'check',source:'claude'}),50),2500)")
  await h.until((s) => s.sources.claude?.fresh, 'live')
  const s = await h.until((x) => x.online && !x.sources.claude.fresh, 'old')
  assert.ok(cards([s]).some((c) => c.state === 'no answer'))
  await h.until((x) => x.sources.claude.fresh, 'live again')
})
test('messages in the wrong form become errors and the hub goes on', async (t) => {
  const h = await start(t, "say(null);say(5);say({...HELLO,platform:{toString:null}});say({...HELLO,limits:{work:{toString:null}}});say(HELLO);process.stdout.write('not json\\n');say({type:'data',source:'work',data:{blocked:[{what:'blocked'}]}});say({type:'data',source:'claude',data:{items:[null]}});say({type:'data',source:'__proto__',data:1});say({type:'data',source:'git',data:{items:[{repo:'r',id:'r',name:'r',trees:[{path:'x',error:'',changed:1,ahead:0,branch:{toString:null}}],branches:[]}]}})")
  const s = await h.until((x) => x.sources.work && x.sources.claude && x.sources.git, 'errors')
  assert.match(s.sources.work.error, /expected form/); assert.equal(cards([s]).filter((c) => c.state === 'error').length, 3)
})
test('a computer that takes back a reading and then confirms it does not end the hub', async (t) => {
  const h = await start(t, "say(HELLO);say(DATA);setTimeout(()=>{say({...HELLO,limits:{codex:400}});say({type:'check',source:'claude'});say({type:'data',source:'codex',data:{items:[],problems:[]}})},300)")
  await h.until((s) => s.sources.claude, 'first'); const s = await h.until((x) => x.sources.codex && !x.sources.claude, 'second greeting'); assert.equal(s.online, true); assert.equal(h.child.exitCode, null)
})
test('only known fields get through, and a wrong one is refused', () => {
  const odd = { toString: null }, git = (tree) => checked({ type: 'data', source: 'git', data: { extra: odd, items: [{ repo: 'r', id: 'r', name: 'r', trees: [tree], branches: [] }] } })
  assert.deepEqual(git({ path: 'x', error: 'oops', changed: 1, branch: odd }).data.items[0].trees, [{ path: 'x', error: 'oops' }])
  assert.deepEqual(Object.keys(git({ path: 'x', branch: 'main', changed: 0, ahead: 0, at: 1, more: odd }).data.items[0].trees[0]), ['path', 'branch', 'changed', 'ahead', 'at'])
  assert.equal(git({ path: 'x', error: 'oops' }).data.extra, undefined); assert.match(git({ path: 'x', error: odd }).error, /expected form/)
  assert.deepEqual(checked({ ...HELLO }).limits, HELLO.limits)
})
test('a collector that goes silent or never ends a line is dropped', async (t) => {
  const h = await start(t, 'say(HELLO);say(DATA)', { silentMs: 500 })
  await h.until((s) => s.online, 'on'); const s = await h.until((x) => !x.online, 'offline')
  assert.match(s.error, /no answer/); assert.equal(s.sources.claude.fresh, false)
  const long = await start(t, "say(HELLO);const x='y'.repeat(1<<20);const go=()=>process.stdout.write(x,go);go()")
  await long.until((x) => /too long/.test(x.error || ''), 'long line')
})
test('stopping the hub stops its collectors, and only this computer may ask', async (t) => {
  const h = await start(t, 'say(HELLO)'); await h.until((s) => s.online, 'on')
  const code = await new Promise((r) => get(`${h.url}/`, { headers: { host: 'evil.example' } }, (x) => { x.resume(); r(x.statusCode) }))
  assert.equal(code, 403)
  if (process.platform === 'win32') return // Windows has no gentle stop signal
  h.child.kill('SIGTERM'); await new Promise((r) => h.child.on('exit', r))
  for (const p of h.pids()) assert.throws(() => process.kill(p, 0))
})
const machine = (id, work, more = {}) => ({ id, name: id, online: true, sources: { work: { data: work, fresh: true, checked: 1 } }, ...more })
test('orders: a shared queue is shown once, separate queues each with their computer', () => {
  const o = (id) => ({ orders: [{ id, status: 'pending' }] }), orders = (x) => cards(x).filter((c) => c.type === 'order').map((c) => [c.title, c.machine])
  assert.deepEqual(orders([machine('a', o('1')), machine('b', o('2'))]), [['1', 'a'], ['2', 'b']])
  assert.deepEqual(orders([machine('a', { queue: 'q', ...o('1') }, { online: false }), machine('b', { queue: 'q', ...o('1') })]), [['1', null]])
})
test('the sample plug-in passes the check', async () => {
  const { run } = await import('../collector/util.mjs')
  const r = await run(process.execPath, [fileURLToPath(new URL('../examples/work-plugin.mjs', import.meta.url))])
  assert.equal(checked({ type: 'data', source: 'work', data: JSON.parse(r.out) }).error, undefined)
})
