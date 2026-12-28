import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { taskList } from '../collector/tasks.mjs'
import { argsFor, turnAfter } from '../collector/turns.mjs'
import { cards, places } from '../hub/cards.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
// A made-up Claude: says what it was given, and does what the prompt asks.
const FAKE = `let p='';process.stdin.on('data',d=>p+=d).on('end',()=>{const say=o=>console.log(JSON.stringify(o));
say({type:'assistant',message:{content:[{type:'text',text:'heard '+p}]}});
if(p==='wait'){process.on('SIGTERM',()=>{});setInterval(()=>{},1000);return}
if(p==='break'){console.error('it broke');process.exit(3)}
say({type:'result',is_error:false,result:JSON.stringify({p,args:process.argv.slice(2),nested:process.env.CLAUDECODE||process.env.CODEX_THREAD_ID||null}),permission_denials:p==='deny'?[{tool_name:'Bash'}]:[]})})`
function setup(t, more = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'swarm-'))), work = join(home, 'work'), fake = join(home, 'fake.cjs')
  mkdirSync(work); writeFileSync(fake, FAKE)
  const list = taskList(home, { agents: { Claude: [process.execPath, fake] }, knows: (p) => p === work, ...more })
  const get = (id) => list.list().items.find((x) => x.id === id)
  t.after(async () => { for (const x of list.list().items) if (x.state === 'working') { await list.stop({ id: x.id }).catch(() => {}); for (let i = 0; i < 160 && get(x.id).state === 'working'; i += 1) await wait(50) } await wait(100); rmSync(home, { recursive: true, force: true, maxRetries: 5 }) })
  const until = async (id, f) => { for (let i = 0; i < 200; i += 1) { const x = get(id); if (x && f(x)) return x; await wait(50) } assert.fail(`never: ${JSON.stringify(get(id))}`) }
  const start = async (prompt, o = {}) => { const id = randomUUID(); await list.start({ id, agent: 'Claude', cwd: work, mode: 'read', prompt, ...o }); return id }
  return { home, work, list, until, start }
}
test('the prompt is never an argument, and only "edit" may change files', () => {
  const read = argsFor({ agent: 'Claude', mode: 'read', session: 's' }), any = argsFor({ agent: 'Claude', mode: 'anything', session: 's' })
  assert.equal(read[read.indexOf('--tools') + 1], 'Read,Grep,Glob'); assert.deepEqual(any, read)
  assert.ok(!argsFor({ agent: 'Claude', mode: 'edit', session: 's' }).includes('bypassPermissions'))
  const codex = argsFor({ agent: 'Codex', mode: 'read', session: 's', resume: true }); assert.equal(codex[codex.indexOf('--sandbox') + 1], 'read-only'); assert.deepEqual(codex.slice(-3), ['resume', 's', '-'])
})
test('Codex output: session, command, answer, failure', () => {
  const go = (...x) => x.reduce((r, o) => turnAfter(r, 'Codex', JSON.stringify(o)), {})
  const r = go({ type: 'thread.started', thread_id: 'x' }, { type: 'item.started', item: { type: 'command_execution', command: 'ls' } }); assert.equal(r.session, 'x'); assert.equal(r.now, 'ls')
  assert.equal(go({ type: 'item.completed', item: { type: 'agent_message', text: 'hi' } }, { type: 'turn.completed' }).answer, 'hi')
  assert.equal(go({ type: 'turn.failed', error: { message: 'no' } }).failed, 'no'); assert.deepEqual(turnAfter({}, 'Codex', 'null'), {})
})
test('Mistral: only "edit" may change files, refusals are kept, and ending well is what finishes a turn', async (t) => {
  const read = argsFor({ agent: 'Mistral', mode: 'read', session: 's' }), edit = argsFor({ agent: 'Mistral', mode: 'edit', session: 's', resume: true })
  assert.equal(read[read.indexOf('--approval-policy') + 1], 'ask'); assert.equal(read[read.indexOf('--enabled-tools') + 1], 'read_file'); assert.equal(edit[edit.indexOf('--approval-policy') + 1], 'accept-edits'); assert.deepEqual(edit.slice(-2), ['--resume', 's']); assert.ok(!edit.includes('--auto-approve'))
  const go = (...x) => x.reduce((r, o) => turnAfter(r, 'Mistral', JSON.stringify(o)), { session: 's', refused: [] }), say = (text, sessionId = 's') => ({ type: 'message', role: 'assistant', sessionId, content: [{ type: 'text', text }] })
  const r = go({ type: 'effect', sessionId: 's', detail: { toolName: 'file_system.write_file', display: { summary: 'Writing b.txt' } }, state: { status: 'failed', error: { code: 'tool_denied' } } }, { type: 'reasoning', text: 'secret' }, say('hi'), say('a helper', 'other'))
  assert.deepEqual([r.refused, r.answer], [['write_file'], 'hi'])
  const s = setup(t), fake = join(s.home, 'vibe.cjs'); writeFileSync(fake, `let p='';process.stdin.on('data',d=>p+=d).on('end',()=>{const id=process.argv.at(-1);console.error('Reading API keys');console.log(JSON.stringify({type:'message',role:'assistant',sessionId:id,content:[{type:'text',text:process.argv.at(-2)+' '+p}]}));if(p==='break'){console.error('no credit');process.exit(2)}})`)
  const list = taskList(s.home, { agents: { Mistral: [process.execPath, fake] }, knows: () => true }), id = randomUUID()
  await list.start({ id, agent: 'Mistral', cwd: s.work, mode: 'read', prompt: 'one' }); assert.equal((await s.until(id, (x) => x.state === 'done')).last, '--session-id one')
  await list.reply({ id, prompt: 'two' }); assert.equal((await s.until(id, (x) => x.state === 'done' && x.turns.length === 2)).last, '--resume two')
  await list.reply({ id, prompt: 'break' }); assert.equal((await s.until(id, (x) => x.state === 'failed')).error, 'no credit')
})
test('a task runs, answers, takes a reply in the same session, and is kept private', async (t) => {
  process.env.CLAUDECODE = '1'; process.env.CODEX_THREAD_ID = 'another'; t.after(() => { delete process.env.CLAUDECODE; delete process.env.CODEX_THREAD_ID })
  const s = setup(t), id = await s.start('one'), a = await s.until(id, (x) => x.state === 'done'), said = JSON.parse(a.turns[0].answer)
  assert.equal(said.p, 'one'); assert.equal(said.nested, null); assert.equal(said.args[said.args.indexOf('--session-id') + 1], id)
  await s.list.reply({ id, prompt: 'two' }); const b = await s.until(id, (x) => x.state === 'done' && x.turns.length === 2), again = JSON.parse(b.turns[1].answer)
  assert.equal(again.p, 'two'); assert.equal(again.args[again.args.indexOf('--resume') + 1], id)
  if (process.platform !== 'win32') { assert.equal(statSync(join(s.home, '.swarm/tasks', id)).mode & 0o77, 0); assert.equal(statSync(join(s.home, '.swarm/tasks', id, 'log.jsonl')).mode & 0o77, 0) }
})
test('a refused action needs the person, and a broken agent is a failure', async (t) => {
  const s = setup(t), a = await s.start('deny'), b = await s.start('break')
  assert.deepEqual((await s.until(a, (x) => x.state !== 'working')).refused, ['Bash']); assert.equal(s.list.list().items.find((x) => x.id === a).state, 'needs you')
  const f = await s.until(b, (x) => x.state !== 'working'); assert.equal(f.state, 'failed'); assert.equal(f.error, 'it broke')
})
test('a task that ignores the first signal is stopped, and one whose runner is gone is stalled', async (t) => {
  const s = setup(t), id = await s.start('wait'); await s.until(id, (x) => x.last === 'heard wait')
  await assert.rejects(s.list.reply({ id, prompt: 'x' }), /still working/)
  await s.list.stop({ id }); assert.equal((await s.until(id, (x) => x.state !== 'working')).state, 'stopped')
  const p = join(s.home, '.swarm/tasks', id), run = JSON.parse(readFileSync(join(p, 'run.json'), 'utf8'))
  writeFileSync(join(p, 'run.json'), JSON.stringify({ ...run, state: 'working' })); utimesSync(join(p, 'beat'), 1, 1)
  assert.equal(s.list.list().items[0].state, 'stalled')
})
test('an agent whose runner died is ended before a reply starts another', { skip: process.platform === 'win32' }, async (t) => {
  const s = setup(t), id = await s.start('wait'), p = join(s.home, '.swarm/tasks', id); await s.until(id, (x) => x.last === 'heard wait')
  for (let i = 0; i < 100 && !existsSync(join(p, 'who.json')); i += 1) await wait(50)
  const who = JSON.parse(readFileSync(join(p, 'who.json'), 'utf8')), alive = (n) => { try { process.kill(n, 0); return true } catch { return false } }
  process.kill(who.runner.pid, 'SIGKILL'); await wait(200); utimesSync(join(p, 'beat'), 1, 1)
  assert.equal(alive(who.agent.pid), true, 'the agent outlived its runner'); assert.equal(s.list.list().items[0].state, 'stalled')
  await s.list.reply({ id, prompt: 'two' }); assert.equal(alive(who.agent.pid), false)
  await s.until(id, (x) => x.state === 'done')
})
test('an agent gets no instructions before it is written down, and an overtaken runner changes nothing', { skip: process.platform === 'win32' }, async (t) => {
  const s = setup(t), id = await s.start('one'), p = join(s.home, '.swarm/tasks', id), a = await s.until(id, (x) => x.state === 'done')
  assert.equal(a.last.startsWith('{'), true); assert.ok(JSON.parse(readFileSync(join(p, 'who.json'), 'utf8')).agent.start)
  const before = readFileSync(join(p, 'run.json'), 'utf8'), old = spawn(process.execPath, [fileURLToPath(new URL('../collector/runner.mjs', import.meta.url)), p, 'an older turn'], { stdio: 'ignore' })
  assert.equal(await new Promise((r) => old.on('exit', r)), 0); assert.equal(readFileSync(join(p, 'run.json'), 'utf8'), before)
})
test('two tasks that change files do not start in one folder unless told to', async (t) => {
  const s = setup(t), both = await Promise.allSettled([s.start('wait', { mode: 'edit' }), s.start('wait', { mode: 'edit' })])
  assert.deepEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected']); assert.match(both.find((x) => x.reason).reason.message, /changing files/)
  await s.start('one'); await s.start('one', { mode: 'edit', anyway: 'yes' })
})
test('a turn that is sent twice runs once', async (t) => {
  const s = setup(t), id = await s.start('wait'), p = join(s.home, '.swarm/tasks', id); await s.until(id, (x) => x.last === 'heard wait')
  const { turn } = JSON.parse(readFileSync(join(p, 'run.json'), 'utf8')), who = readFileSync(join(p, 'who.json'), 'utf8')
  const again = spawn(process.execPath, [fileURLToPath(new URL('../collector/runner.mjs', import.meta.url)), p, turn], { stdio: 'ignore' })
  assert.equal(await new Promise((r) => again.on('exit', r)), 0); assert.equal(readFileSync(join(p, 'who.json'), 'utf8'), who); assert.equal(s.list.list().items[0].state, 'working')
})
test('two hubs on one computer cannot start more than the limit, or reply twice', async (t) => {
  const s = setup(t, { limit: 1 }), other = taskList(s.home, { agents: { Claude: [process.execPath, join(s.home, 'fake.cjs')] }, knows: () => true, limit: 1 })
  const ask = (l) => l.start({ id: randomUUID(), agent: 'Claude', cwd: s.work, mode: 'read', prompt: 'wait' })
  const got = await Promise.allSettled([ask(s.list), ask(other), ask(s.list), ask(other)]); assert.equal(got.filter((x) => x.status === 'fulfilled').length, 1)
  const { id } = s.list.list().items[0]; await s.until(id, (x) => x.last === 'heard wait'); await s.list.stop({ id }); await s.until(id, (x) => x.state === 'stopped')
  const two = await Promise.allSettled([s.list, other].map((l) => l.reply({ id, prompt: 'wait' }))); assert.equal(two.filter((x) => x.status === 'fulfilled').length, 1)
})
test('what may not start does not', async (t) => {
  const s = setup(t, { limit: 1 }), id = await s.start('wait')
  await assert.rejects(s.start('x'), /already running/)
  for (const [o, why] of [[{ cwd: s.home }, /not one the hub knows/], [{ mode: 'all' }, /may do/], [{ agent: 'constructor' }, /cannot be started/], [{ id: '../../x' }, /proper id/], [{ prompt: ' ' }, /Write what/]]) await assert.rejects(s.start('x', o), why)
  await assert.rejects(s.list.stop({ id: '../x' }), /not on this computer/)
  await s.list.stop({ id }); await s.until(id, (x) => x.state === 'stopped'); await assert.rejects(s.start('x', { id }), /already started/)
})
test('the whole way: only the hub\'s own page can start a task, and only where it is allowed', async (t) => {
  const s = setup(t), sessions = join(s.home, '.claude', 'sessions'); mkdirSync(sessions, { recursive: true })
  writeFileSync(join(sessions, '1.json'), JSON.stringify({ pid: process.pid, sessionId: 'x', cwd: s.work, status: 'idle', startedAt: Date.now() }))
  for (const allowStart of [false, true]) {
    const cfg = join(s.home, 'c.json'), hubCfg = join(s.home, 'm.json')
    writeFileSync(cfg, JSON.stringify({ roots: [], allowStart, agents: { Claude: [process.execPath, join(s.home, 'fake.cjs')], Codex: ['none'] } })); writeFileSync(hubCfg, JSON.stringify({ search: false, machines: [{ id: 'm', name: 'M', type: 'local' }] }))
    const hub = spawn(process.execPath, [fileURLToPath(new URL('../hub/server.mjs', import.meta.url))], { env: { ...process.env, HOME: s.home, USERPROFILE: s.home, SWARM_CONFIG: hubCfg, SWARM_COLLECTOR: cfg, SWARM_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] })
    const gone = new Promise((r) => hub.on('exit', r)); t.after(() => hub.kill('SIGKILL'))
    const port = await new Promise((r) => hub.stdout.on('data', (d) => { const m = /localhost:(\d+)/.exec(d); if (m) r(Number(m[1])) })), host = `localhost:${port}`
    const state = async () => (await (await fetch(`http://127.0.0.1:${port}/api/state`)).json())[0]
    for (let i = 0; i < 200 && !(await state()).sources.claude; i += 1) await wait(50)
    const id = randomUUID(), body = { do: 'start', machine: 'm', id, agent: 'Claude', cwd: s.work, mode: 'read', prompt: 'hello' }
    const post = (headers, b = JSON.stringify(body)) => new Promise((r, no) => { const q = request({ port, host: '127.0.0.1', path: '/api/do', method: 'POST', headers: { host, 'content-type': 'application/json', origin: `http://${host}`, ...headers } }, (x) => { let o = ''; x.on('data', (d) => { o += d }).on('end', () => r([x.statusCode, JSON.parse(o || '{}')])) }); q.on('error', no); q.end(b) })
    if (!allowStart) { const [code, r] = await post({}); assert.equal(code, 409); assert.match(r.error, /off on this computer/) } else {
      assert.equal((await post({ origin: 'http://evil.example' }))[0], 403); assert.equal((await post({ origin: 'null' }))[0], 403); assert.equal((await post({ 'content-type': 'text/plain' }))[0], 415); assert.equal((await post({}, 'x'))[0], 400); assert.equal((await post({}, '{"machine":"m","do":{"toString":null}}'))[0], 400); assert.equal((await post({}, 'null'))[0], 400)
      assert.equal(existsSync(join(s.home, '.swarm')), false)
      assert.deepEqual(await post({}), [200, { error: null }]); assert.equal((await post({}))[0], 409, 'the same task twice')
      let m; for (let i = 0; i < 200; i += 1) { m = await state(); if (m.sources.tasks?.data.items[0]?.state === 'done') break; await wait(50) }
      assert.equal(cards([m]).find((c) => c.task)?.col, 'done'); assert.deepEqual(places(m)[0].folders.map((f) => f.path), [s.work])
    }
    hub.kill(); await gone
  }
})
