import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { freshBrief, handoffBrief } from '../collector/brief.mjs'
import { compactions } from '../collector/compact.mjs'
import { claude } from '../collector/sources/claude.mjs'
import { talk, talkFrom } from '../collector/talk.mjs'
import { newsWatcher as watcher } from '../hub/alerts.mjs'
import { cards, worn } from '../hub/cards.mjs'
import { checked } from '../hub/check.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms)), win = process.platform === 'win32', path = (p) => fileURLToPath(new URL(p, import.meta.url))
const temp = (t) => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'swarm-'))); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d }
const line = (o) => `${JSON.stringify(o)}\n`, MARK = line({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted' }), CODEX = line({ timestamp: 'x', type: 'compacted', payload: { message: '' } })

test('compactions are counted as the file grows, once each, and not when a chat only talks about them', (t) => {
  const p = join(temp(t), 'a.jsonl'); writeFileSync(p, line({ type: 'user', message: { content: `it says ${MARK}` } })); assert.equal(compactions('claude', p), 0)
  appendFileSync(p, MARK); assert.equal(compactions('claude', p), 1); assert.equal(compactions('claude', p), 1)
  for (const c of MARK) { appendFileSync(p, c); assert.ok(compactions('claude', p) <= 2) } // written bit by bit
  assert.equal(compactions('claude', p), 2)
  const big = join(temp(t), 'b.jsonl'), half = 4 * 1024 * 1024, at = MARK.indexOf('"subtype"') // marks across the ends of the parts that are read
  writeFileSync(big, `${'\n'.repeat(half - at - 9)}${MARK}${'\n'.repeat(half - MARK.length)}${MARK}${MARK}`); assert.equal(compactions('claude', big), 3)
  writeFileSync(big, MARK); assert.equal(compactions('claude', big), 1, 'a new file in its place is counted anew')
  const other = (text) => { writeFileSync(`${big}.new`, text); renameSync(`${big}.new`, big); return compactions('claude', big) }
  assert.equal(other(' '.repeat(MARK.length)), 0, 'also one of the same length'); assert.equal(other(`${' '.repeat(MARK.length)}${MARK}`), 1, 'and a longer one'); writeFileSync(big, `${MARK}${MARK}${MARK}`); assert.equal(compactions('claude', big), 3, 'and one written over it')
  const n = join(temp(t), 'n.jsonl'), inner = { type: 'system', subtype: 'compact_boundary' }; writeFileSync(n, line({ type: 'assistant', message: { content: [{ type: 'tool_use', input: inner }] } }) + line({ a: [inner] }) + line({ isSidechain: true, ...inner }) + line({ ...inner, isSidechain: true }) + line({ parentUuid: null, meta: { a: '{' }, ...inner })); assert.equal(compactions('claude', n), 1, 'only a record of its own counts')
  const c = join(temp(t), 'c.jsonl'); writeFileSync(c, CODEX + CODEX + line({ type: 'response_item', payload: { text: CODEX } })); assert.equal(compactions('codex', c), 2)
})
test('what the agent summed up goes along, the latest one only', () => {
  const u = (content, more = {}) => JSON.stringify({ type: 'user', message: { content }, ...more })
  const got = talkFrom('claude', [u('build the shop'), u('old summary', { isCompactSummary: true }), u('add a cart'), u('new summary', { isCompactSummary: true }), u('a helper\'s', { isCompactSummary: true, isSidechain: true })])
  assert.deepEqual(got, { asked: ['build the shop', 'add a cart'], last: '', summary: 'new summary' })
  const was = { agent: 'Claude', title: 'Shop', cwd: '/x', state: 'idle', compacted: 6, ...got, summary: 'new </summary> summary' }
  for (const text of [freshBrief(was, null), handoffBrief(was, null, 'go on')]) { assert.match(text, /new <\\\/summary> summary/); assert.match(text, /add a cart/) }
  assert.match(handoffBrief(was, null, 'go on'), /Claude has stopped/); assert.match(handoffBrief({ ...was, state: 'working' }, null, 'go on'), /still at work there/)
  assert.match(freshBrief(was, null), /compacted 6 times/); assert.match(freshBrief(was, null), /Change nothing until they answer/)
})
test('the latest summary is found in the middle of a very long chat', (t) => {
  const home = temp(t), dir = join(home, '.claude', 'projects', 'p'), u = (content, more) => line({ type: 'user', message: { content }, ...more }), fill = u('x'.repeat(1000000)).repeat(6), was = process.env.CLAUDE_CONFIG_DIR; delete process.env.CLAUDE_CONFIG_DIR; t.after(() => { if (was !== undefined) process.env.CLAUDE_CONFIG_DIR = was })
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'long.jsonl'), u('build the shop') + MARK + u('old one', { isCompactSummary: true }) + fill + MARK + u([{ type: 'text', text: 'new one' }], { isCompactSummary: true }) + fill.repeat(6) + u('and now?'))
  const got = talk(home, 'claude', { id: 'long', cwd: '/x' }); assert.equal(got.summary, 'new one'); assert.equal(got.asked[0], 'build the shop'); assert.equal(got.asked.at(-1), 'and now?')
})
test('the limit: a warning before it, none without a limit, and it counts anew for one that may go on', () => {
  const s = (compacted) => ({ id: 's', compacted }), at = (n, rule) => worn(s(n), rule)
  assert.equal(at(0), null); assert.equal(at(3).over, false); assert.match(at(4).line, /next time reaches your limit/); assert.equal(at(5).over, true); assert.match(at(5).line, /your limit is 5/)
  assert.equal(at(50, { limit: 0, on: {} }).over, false); assert.equal(at(3, { limit: 3, on: {} }).over, true); assert.equal(at(1, { limit: 1, on: {} }).over, true)
  const on = { limit: 5, on: { s: { at: 6, how: 'on' } } }; assert.equal(at(6, on).over, false); assert.equal(at(10, on).over, false); assert.equal(at(11, on).over, true)
})
const board = (items, rule, tasks = [], now = Date.now()) => cards([{ id: 'm', name: 'M', online: true, reads: [], sources: { claude: { data: { items, problems: [] }, checked: now, fresh: true }, tasks: { data: { items: tasks, problems: [] }, checked: now, fresh: true } } }], now, null, rule).filter((c) => c.type === 'session')
const chat = (more) => ({ agent: 'Claude', id: 's', title: 'T', cwd: '/x', state: 'working', at: Date.now(), compacted: 5, ...more })
test('the board: at the limit a session needs you, unless something worse is up, it is old or another went on', () => {
  const one = (more, rule, tasks) => { const [c] = board([chat(more)], rule, tasks).filter((x) => !x.task); return [c.col, c.state] }
  assert.deepEqual(one(), ['needs', 'compacted']); assert.deepEqual(one({ state: 'idle' }), ['needs', 'compacted']); assert.deepEqual(one({ compacted: 4 }), ['work', 'working'])
  assert.deepEqual(one({ state: 'idle', at: Date.now() - 2 * 3600000 }), ['idle', 'idle']); assert.deepEqual(one({ state: 'needs you' }), ['needs', 'needs you']); assert.deepEqual(one({ state: 'failed' }), ['needs', 'failed'])
  assert.deepEqual(one({}, { limit: 10, on: {} }), ['work', 'working']); assert.deepEqual(one({}, { limit: 5, on: { s: { at: 5, how: 'fresh' } } }), ['work', 'working'])
  const task = { id: 't', agent: 'Codex', cwd: '/x', mode: 'read', title: 'N', state: 'done', refused: [], at: Date.now(), started: Date.now(), turns: [], from: { kind: 'handoff', source: 'claude', id: 's', agent: 'Claude', title: 'T', group: null } }
  assert.deepEqual(one({ state: 'idle', at: Date.now() - 5000 }, null, [task]), ['done', 'idle'])
  const own = (state) => board([chat()], null, [{ ...task, from: null, session: 's', state }]); assert.equal(own('working').length, 1, 'a task is not shown again as a chat'); assert.equal(own('working')[0].state, 'compacted'); assert.deepEqual([own('working')[0].worn.source, own('working')[0].worn.id], ['claude', 's']); assert.equal(own('done')[0].col, 'done')
})
test('one alert for each time the limit is reached, not one for every step', () => {
  const tell = watcher(), seen = [], m = (at) => [{ id: 'm', name: 'M', online: true, reads: [], sources: { claude: { data: { items: [chat({ at })], problems: [] }, checked: at, fresh: true } } }]
  tell(board([chat({ compacted: 1 })]), m(1), 1e12); for (let i = 1; i < 9; i += 1) seen.push(...tell(board([chat({ at: Date.now() + i })]), m(i), 1e12 + i * 5000).filter((c) => c.state === 'compacted'))
  assert.equal(seen.length, 1)
  const on = { limit: 5, on: { s: { at: 5, how: 'on' } } }; for (let i = 9; i < 20; i += 1) seen.push(...tell(board([chat({ compacted: i < 13 ? 6 : 10 })], on), m(i), 1e12 + i * 5000).filter((c) => c.state === 'compacted'))
  assert.equal(seen.length, 2, 'again when it reaches the limit once more')
})
test('only a count gets through the check, and the way to the file with it', () => {
  const d = (compacted) => checked({ type: 'data', source: 'claude', data: { items: [chat({ compacted })], problems: [] } })
  assert.equal(d(3).data.items[0].compacted, 3); assert.ok(!d('3').data); assert.equal(checked({ type: 'reply', req: 'r', error: null, brief: '/x/y.md' }).brief, '/x/y.md'); assert.equal(checked({ type: 'reply', req: 'r', brief: 5 }).brief, undefined)
})
test('a real chat over the limit: the board, a file for the new one, letting it go on, and the setting', { skip: win }, async (t) => {
  const home = temp(t), cwd = join(home, 'shop'), id = '11111111-2222-4333-8444-555555555555', dir = join(home, '.claude', 'projects', 'p'), cfg = join(home, 'machines.json'), mine = join(home, '.swarm', 'fresh')
  for (const d of [cwd, dir, join(home, '.claude', 'sessions'), mine]) mkdirSync(d, { recursive: true })
  execFileSync('git', ['-C', cwd, 'init', '-q', '-b', 'main']); writeFileSync(join(mine, 'old.md'), 'x'); utimesSync(join(mine, 'old.md'), 1, 1)
  const talkFile = join(dir, `${id}.jsonl`); writeFileSync(talkFile, line({ type: 'user', cwd, sessionId: id, timestamp: new Date().toISOString(), message: { content: 'build the shop' } }) + MARK.repeat(5) + line({ type: 'user', isCompactSummary: true, cwd, sessionId: id, message: { content: 'The cart is half done' } }))
  const alive = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }); t.after(() => alive.kill()); await wait(300)
  writeFileSync(join(home, '.claude', 'sessions', `${alive.pid}.json`), JSON.stringify({ pid: alive.pid, sessionId: id, cwd, name: 'Shop', status: 'idle', statusUpdatedAt: Date.now(), updatedAt: Date.now(), startedAt: Date.now(), entrypoint: 'cli' }))
  const seen = claude(home); assert.equal((await seen).items[0]?.compacted, 5, JSON.stringify(await seen))
  writeFileSync(cfg, JSON.stringify({ port: 0, alerts: false, search: false, machines: [{ id: 'm', name: 'M', type: 'local' }] }))
  const child = spawn(process.execPath, [path('../hub/server.mjs')], { env: { ...process.env, HOME: home, SWARM_CONFIG: cfg, SWARM_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] }); t.after(async () => { child.kill(); await wait(300) })
  const url = await new Promise((r) => child.stdout.on('data', (d) => { const m = /http:\/\/localhost:\d+/.exec(d); if (m) r(m[0].replace('localhost', '127.0.0.1')) }))
  const json = async (p) => (await fetch(`${url}${p}`)).json(), ask = async (body) => (await fetch(`${url}/api/do`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body) })).json()
  const now = async () => cards(await json('/api/state'), Date.now(), null, (await json('/api/network')).compactions).find((c) => c.title === 'Shop'), about = { machine: 'm', source: 'claude', id }
  let c; for (let i = 0; i < 200 && !c; i += 1) { c = await now(); await wait(50) } assert.equal(c?.state, 'compacted')
  for (const options of ['0', '-1', '5x', '100', '', undefined]) assert.match((await ask({ do: 'compactions', options })).error, /number from 1 to 99/)
  assert.equal((await ask({ do: 'compactions', options: '10' })).error, null); assert.equal((await now()).state, 'idle'); assert.equal((await ask({ do: 'compactions', options: 'none' })).error, null); assert.equal((await now()).worn.over, false)
  await ask({ do: 'compactions', options: '3' }); assert.equal((await now()).state, 'compacted'); assert.equal(JSON.parse(readFileSync(cfg, 'utf8')).compactions, 3)
  assert.deepEqual(readdirSync(mine), [], 'an old one goes by itself')
  const [r, twice] = await Promise.all([ask({ do: 'fresh', ...about }), ask({ do: 'fresh', ...about })]); assert.match(twice.error, /made ready already/); assert.equal(r.error, null); assert.equal(r.opened, false); assert.equal(r.cwd, cwd); assert.equal((await now()).state, 'idle'); assert.match((await now()).worn.line, /fresh session/)
  const file = join(mine, readdirSync(mine)[0]); assert.equal(readdirSync(mine).length, 1, 'one, although it was asked for twice'); assert.ok(r.prompt.includes(file)); assert.equal(statSync(file).mode & 0o777, 0o600); assert.match(readFileSync(file, 'utf8'), /The cart is half done/); assert.match(readFileSync(file, 'utf8'), /build the shop/)
  appendFileSync(talkFile, MARK.repeat(3)); for (let i = 0; i < 200 && c.worn?.n !== 8; i += 1) { c = await now(); await wait(50) } assert.equal(c.state, 'compacted')
  assert.equal((await ask({ do: 'goon', ...about })).error, null); assert.equal((await now()).state, 'idle'); assert.deepEqual(JSON.parse(readFileSync(cfg, 'utf8')).compacted, { [id]: { at: 8, how: 'on' } })
  for (const x of [{ id: 'none' }, { machine: 'x' }, { source: 'tasks' }, { source: '__proto__' }]) assert.match((await ask({ do: 'fresh', ...about, ...x })).error, /no longer on the board/)
})
