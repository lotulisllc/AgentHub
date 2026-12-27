import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cards, reading } from '../hub/cards.mjs'
import { checked } from '../hub/check.mjs'

const hub = fileURLToPath(new URL('../hub/server.mjs', import.meta.url)), wait = (ms) => new Promise((r) => setTimeout(r, ms))
const HELLO = { type: 'hello', host: 'h', agents: [], limits: { claude: 400 } }
const DATA = { type: 'data', source: 'claude', data: { items: [{ agent: 'Claude', id: '1', title: 'T', cwd: '/x', state: 'working', at: 1 }], problems: [] } }
const win = process.platform === 'win32' // it gives an old process number to a new program at once, so nothing is stopped by number there
/** A hub over one made-up collector: `body` is its script, with say(object). */
async function start(t, body, more = {}, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-hub-')), cfg = join(dir, 'machines.json'), pids = join(dir, 'pids')
  const script = `const fs=require('fs');fs.appendFileSync(${JSON.stringify(pids)},process.pid+'\\n');const say=o=>process.stdout.write(JSON.stringify(o)+'\\n');const HELLO=${JSON.stringify(HELLO)},DATA=${JSON.stringify(DATA)};const RUN=fs.readFileSync(${JSON.stringify(pids)},'utf8').trim().split('\\n').length;setInterval(()=>{},1000);${win ? "process.stdin.on('end',()=>process.exit()).on('error',()=>process.exit()).resume();" : ''}${body}`
  writeFileSync(cfg, JSON.stringify({ port: 0, alerts: false, search: false, machines: [{ id: 'm', name: 'M', type: 'command', command: [process.execPath, '-e', script] }], ...more })); for (const [n, text] of Object.entries(files)) writeFileSync(join(dir, n), text, { mode: 0o755 })
  const child = spawn(process.execPath, [hub], { env: { ...process.env, HOME: dir, USERPROFILE: dir, PATH: `${dir}${delimiter}${process.env.PATH}`, AGENT_HUB_CONFIG: cfg, AGENT_HUB_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(async () => { if (child.exitCode === null) { child.kill('SIGKILL'); await wait(100) } if (!win) for (const p of all()) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) })
  const all = () => existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : []
  const url = await new Promise((r, no) => child.on('exit', () => no(new Error('the hub ended'))).stdout.on('data', (d) => { const m = /http:\/\/localhost:\d+/.exec(d); if (m) r(m[0].replace('localhost', '127.0.0.1')) }))
  const state = async () => (await (await fetch(`${url}/api/state`)).json())[0]
  const until = async (f, what) => { for (let i = 0; i < 160; i += 1) { const s = await state(); if (f(s)) return s; await wait(50) } assert.fail(`never: ${what}`) }
  const ask = async (body, origin = url) => (await fetch(`${url}/api/do`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })).json()
  const network = async (f, what) => { for (let i = 0; i < 160; i += 1) { const n = await (await fetch(`${url}/api/network`)).json(); if (f(n)) return n; await wait(50) } assert.fail(`never: ${what}`) }
  return { child, url, until, ask, network, dir, cfg: () => JSON.parse(readFileSync(cfg, 'utf8')), pids: all }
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
test('the page finds a computer, connects it, switches it off and on, and removes it', { skip: process.platform === 'win32' }, async (t) => {
  // A made-up ssh: "locked" refuses the key; any other host has Node and an Agent Hub whose collector says hello.
  const reply = "const say=o=>process.stdout.write(JSON.stringify(o)+'\\n');if(process.argv.includes('--doctor')){say({type:'doctor',host:'h',node:'22.0.0',canStart:false,agents:[],problems:[]});process.exit()}say({type:'hello',host:'h',agents:[],limits:{claude:60000}});setInterval(()=>say({type:'beat'}),100);process.stdin.on('end',()=>process.exit()).resume()"
  const h = await start(t, "say(HELLO);setInterval(()=>say({type:'beat'}),100)", { search: true, networkCommand: [process.execPath, '-e', 'console.log(JSON.stringify([{address:"10.0.0.7",name:"Mac",services:["Remote login (SSH)"],from:["Scan"]},{address:"10.0.0.9",host:"locked",services:["File sharing"],from:["Scan"]}].slice(0,process.argv[1]==="scan"?2:1)))'] },
    { 'collect.cjs': reply, ssh: `#!/bin/sh\n[ "$1" = -G ] && exit 1\nwhile [ "$1" != "--" ]; do shift; done\n[ "$2" = locked ] && { echo "locked: Permission denied (publickey)." >&2; exit 255; }\ncase "$3" in *REACHED*) echo NODE=${process.execPath}; echo HUB=/nowhere; echo REACHED;; *) case "$3" in *--doctor) a=--doctor;; esac; exec ${process.execPath} "$(dirname "$0")/collect.cjs" $a;; esac\n` })
  const first = await h.network((n) => n.looked && !n.busy, 'first look'); assert.deepEqual(first.items.map((i) => i.name), ['Mac']) // by itself, the first time
  assert.match((await h.ask({ do: 'scan' }, 'http://evil.example')).error, /own page/)
  assert.equal((await h.ask({ do: 'scan' })).error, null); await h.network((n) => n.items.length === 2 && !n.busy, 'scan')
  await h.ask({ do: 'connect', id: '10.0.0.9' }); const locked = (await h.network((n) => n.items.some((i) => i.problem && !i.checking), 'needs setup')).items.find((i) => i.problem)
  assert.match(locked.problem, /Permission denied/); assert.equal(locked.run, 'ssh-copy-id locked'); assert.equal(h.cfg().machines.length, 1)
  for (const [body, why] of [[{ id: '-oProxyCommand=x' }, /Write the name/], [{ id: 'a b' }, /Write the name/], [{ id: 'x', user: '-l' }, /user name/], [{ id: 'x', user: 'a@b' }, /user name/]]) assert.match((await h.ask({ do: 'connect', ...body })).error, why)
  assert.equal((await h.ask({ do: 'connect', id: '10.0.0.7', user: 'ann', name: 'Ann' })).error, null)
  await h.network((n) => n.items.some((i) => i.machine === 'ann'), 'connected'); assert.deepEqual([h.cfg().machines[1].host, h.cfg().machines[1].name], ['ann@10.0.0.7', 'Ann']); assert.match((await h.ask({ do: 'connect', id: '10.0.0.7' })).error, /already/)
  const ann = async (f, what) => { for (let i = 0; i < 160; i += 1) { const m = (await (await fetch(`${h.url}/api/state`)).json()).find((x) => x.id === 'ann'); if (f(m)) return m; await wait(50) } assert.fail(`never: ${what}`) }
  await ann((m) => m?.online, 'online'); assert.equal((await h.ask({ do: 'off', id: 'ann' })).error, null); await wait(1500); await ann((m) => m.off && !m.online, 'off'); assert.equal(h.cfg().machines[1].off, true)
  await h.ask({ do: 'on', id: 'ann' }); await ann((m) => m.online && !m.off, 'on again'); assert.equal(h.cfg().machines[1].off, undefined)
  await h.ask({ do: 'remove', id: 'ann' }); await ann((m) => !m, 'gone'); await wait(1500); await ann((m) => !m, 'still gone'); assert.equal(h.cfg().machines.length, 1); assert.equal((await h.network(() => true)).items.find((i) => i.name === 'Mac').machine, null)
})
test('a hub over sample data changes nothing', async (t) => {
  const h = await start(t, 'say(HELLO)', { sample: true }); assert.equal((await h.network(() => true)).sample, true); for (const d of ['connect', 'off', 'remove', 'hub']) assert.match((await h.ask({ do: d, id: 'm' })).error, /sample/)
})
test('a hub that is stopping takes no new work', { skip: process.platform === 'win32' }, async (t) => {
  const h = await start(t, "say(HELLO);process.on('SIGTERM',()=>{});setInterval(()=>say({type:'beat'}),100)", {}, { ssh: '#!/bin/sh\ntouch "$(dirname "$0")/ran"\nexec sleep 5\n' }); await h.until((s) => s.online, 'on') // a collector that is slow to end
  h.child.kill('SIGTERM'); await wait(300); assert.match((await h.ask({ do: 'connect', id: 'late' })).error, /stopping/); await new Promise((r) => h.child.on('exit', r)); assert.ok(!existsSync(join(h.dir, 'ran')))
})
test('stopping the hub during a check ends the check too', { skip: process.platform === 'win32' }, async (t) => {
  const h = await start(t, 'say(HELLO)', { networkCommand: [process.execPath, '-e', 'console.log("[]")'] }, { ssh: '#!/bin/sh\necho $$ > "$(dirname "$0")/ssh.pid"\nexec sleep 25\n' }), at = join(h.dir, 'ssh.pid')
  await h.ask({ do: 'connect', id: 'slow' }); for (let i = 0; i < 100 && !(existsSync(at) && readFileSync(at, 'utf8').trim()); i += 1) await wait(50); const pid = Number(readFileSync(at, 'utf8')); process.kill(pid, 0)
  h.child.kill('SIGTERM'); await new Promise((r) => h.child.on('exit', r)); await wait(100); assert.throws(() => process.kill(pid, 0)); assert.equal(h.cfg().machines.length, 1)
})
