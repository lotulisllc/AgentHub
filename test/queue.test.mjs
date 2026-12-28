// Work that waits its turn: when it starts, where, and what holds it back.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { taskList } from '../collector/tasks.mjs'
import { sameAs } from '../collector/sources/git.mjs'
import { cards } from '../hub/cards.mjs'
import { workQueue } from '../hub/queue.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms)), win = process.platform === 'win32', T = 1_900_000_000_000, uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const temp = (t) => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'agent-hub-'))); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })); return d }
const src = (items) => ({ fresh: true, data: { items } }), READS = ['tasks', 'claude', 'codex', 'mistral', 'others', 'git', 'usage']
const computer = (id, more = {}) => ({ id, name: id.toUpperCase(), online: true, off: false, canStart: ['Claude', 'Codex'], room: 2, reads: READS, sources: { ...Object.fromEntries(READS.map((s) => [s, src([])])), git: src([{ repo: `/${id}/cake`, id, same: 'x', name: 'cake', trees: [{ path: `/${id}/cake`, branch: 'main', changed: 0, ahead: 0 }], branches: [] }]) }, ...more })
/** A queue over made-up computers. What is started becomes a working task there, unless `answer` says otherwise. */
function setup({ all = [computer('a'), computer('b')], file = null } = {}) {
  const s = { all, asked: [], forgot: [], t: T, answer: () => ({ error: null }) }, tasks = (id) => all.find((m) => m.id === id).sources.tasks.data.items
  const ask = async (id, o) => {
    if (o.do === 'forget') { s.forgot.push([id, o.id]); return s.found?.(id, o) || { error: null, found: tasks(id).find((x) => x.id === o.id) || false } }
    s.asked.push([id, uid(Number(o.prompt.split(' ')[1])), o.cwd, o.id]); const r = s.answer(id, o); if (!r.error || r.began) tasks(id).push({ id: o.id, agent: o.agent, title: o.prompt, cwd: o.cwd, mode: o.mode, state: 'working', at: s.t, started: s.t, error: null, refused: [], turns: [], last: '' }); return r
  }
  s.open = () => { s.q?.close(); return workQueue({ file, all: () => all, ask, now: () => s.t }) }; s.ask = ask; s.q = s.open(); s.n = 0
  s.add = (o = {}) => { const id = uid(s.n += 1); s.q.add({ id, agent: 'Claude', machine: 'a', cwd: '/a/cake', mode: 'read', prompt: `task ${s.n}`, ...o }); return id }
  s.set = (id, state, error = null) => { for (const m of all) for (const x of m.sources.tasks.data.items) if (x.id === id || x.title === `task ${Number(id.slice(-6))}`) Object.assign(x, { state, error, at: s.t }) }
  s.go = async () => { for (let i = 0; i < 3; i += 1) { s.q.tick(); await wait(5) } return s.asked.map((x) => x[1]) }
  s.why = (id) => { const e = s.q.view().items.find((x) => x.id === id); return e && `${e.state}: ${e.why}` }
  return s
}
test('tasks start in order while there is room, and the next one when a place is free', async () => {
  const s = setup(), [a, b, c] = [s.add(), s.add(), s.add()]; assert.deepEqual(await s.go(), [a, b]); assert.match(s.why(c), /^queued: 2 tasks are running on A/); s.set(a, 'done'); assert.deepEqual(await s.go(), [a, b, c]); assert.deepEqual(s.q.view().items, [])
})
test('one that comes after another waits until that is done, and is held when it is not', async () => {
  const s = setup(), a = s.add(), b = s.add({ after: a }), c = s.add({ after: b }); assert.deepEqual(await s.go(), [a]); assert.match(s.why(b), /^queued: Waits until "task 1" is done$/); assert.match(s.why(c), /which is in the queue too/)
  s.set(a, 'needs you'); await s.go(); assert.match(s.why(b), /^held: .*needs you/); s.set(a, 'stopped'); await s.go(); assert.match(s.why(b), /^held: "task 1" came first, and is not done: stopped/)
  s.set(a, 'done'); assert.deepEqual(await s.go(), [a, b]); assert.throws(() => s.add({ after: uid(99) }), /not on the board/)
  s.all[0].sources.tasks.data.items = []; await s.go(); assert.match(s.why(c), /^queued/); s.t += 61000; await s.go(); assert.match(s.why(c), /^held: "task 2" came first, and is not on the board any more/)
  s.q.pause(true); const d = s.add(), e = s.add({ after: d }); s.q.drop({ id: d }); assert.match(s.why(e), /^held: .*not known any more/)
  const own = uid(500); s.all[0].sources.tasks.data.items = [{ id: own, state: 'done', agent: 'Codex', title: 'By hand', cwd: '/z', mode: 'read', at: s.t }]; s.q.drop({ id: c }); s.q.drop({ id: e }); s.q.pause(false); const f = s.add({ after: own }); assert.equal((await s.go()).at(-1), f, 'also after one that was not from the queue')
})
test('what may change files waits for others in that folder, one that only reads does not', async () => {
  const s = setup(); s.all[0].sources.claude = src([{ id: 'chat', agent: 'Claude', title: 'My chat', cwd: '/a/cake/sub', state: 'working', at: T }]); const e = s.add({ mode: 'edit' }), r = s.add(); assert.deepEqual(await s.go(), [r]); assert.match(s.why(e), /^queued: Claude \("My chat"\) may be changing files in cake now/)
  await assert.rejects(s.q.now({ id: e }), /may be changing files in that folder now/); delete s.all[0].sources.codex; s.all[0].sources.claude = src([]); await s.go(); assert.match(s.why(e), /still being read/, 'nothing is guessed'); s.all[0].sources.codex = src([]); assert.deepEqual(await s.go(), [r, e])
})
test('any computer: the one with the project and the most room gets it', async () => {
  const s = setup(); s.all[0].sources.tasks.data.items.push({ id: 'own', state: 'working', agent: 'Claude', cwd: '/z', mode: 'read', title: 'x', at: T }); const any = { machine: '', cwd: '', same: 'x' }, a = s.add(any); await s.go(); assert.deepEqual(s.asked.map((x) => x.slice(0, 3)), [['b', a, '/b/cake']])
  s.all[0].online = s.all[1].online = false; const b = s.add(any); await s.go(); assert.match(s.why(b), /^queued: A is offline/); s.all[1].online = true; await s.go(); assert.equal(s.asked.at(-1)[0], 'b'); assert.throws(() => s.add({ ...any, same: 'nothing' }), /No connected computer/)
})
test('after one went wrong the AI is held, until the person lets it go on', async () => {
  const s = setup(), a = s.add(); await s.go(); s.set(a, 'failed', 'Not signed in'); const b = s.add(), c = s.add({ agent: 'Codex' }); assert.deepEqual(await s.go(), [a, c], 'only that AI'); assert.match(s.why(b), /^held: The last one from the queue for Claude on A went wrong: Not signed in/); assert.equal(s.q.view().items[0].broke, 'a')
  const card = cards(s.all, T, s.q.view()).find((x) => x.wait); assert.deepEqual([card.col, card.state, !!card.alert], ['needs', 'held', true]); s.q.goOn({ machine: 'a', agent: 'Claude' }); assert.deepEqual(await s.go(), [a, c, b])
})
test('a used-up plan makes its tasks wait, and they start by themselves when it starts again', async () => {
  const s = setup(); s.all[0].sources.usage = src([{ agent: 'Claude', at: T, limits: [{ name: '5 hours', only: null, used: 100, resets: T + 3600000 }] }]); const a = s.add(); await s.go(); assert.match(s.why(a), /^queued: Claude's plan is used up on A\. It starts again in 1 h/); s.t += 3600001; assert.deepEqual(await s.go(), [a])
  s.set(a, 'out of usage', 'limit reached'); s.all[0].sources.usage = src([{ agent: 'Claude', at: s.t, limits: [{ name: '5 hours', only: null, used: 99, resets: s.t + 5000 }] }]); const b = s.add(); await s.go(); assert.match(s.why(b), /^held/); s.t += 6000; assert.deepEqual(await s.go(), [a, b])
})
test('pause, first, now and out', async () => {
  const s = setup(); s.q.pause(true); const [a, b, c] = [s.add(), s.add(), s.add()]; assert.deepEqual(await s.go(), []); assert.match(s.why(a), /paused/); s.q.first({ id: c }); s.q.drop({ id: b }); assert.deepEqual(s.q.view().items.map((x) => x.id), [c, a]); await s.q.now({ id: a }); assert.deepEqual(s.asked.map((x) => x[1]), [a]); assert.throws(() => s.q.drop({ id: b }), /not in the queue/); s.q.pause(false); assert.deepEqual(await s.go(), [a, c])
})
test('it outlives the hub, and a start without an answer is asked again there and nowhere else', async (t) => {
  const file = join(temp(t), 'own', 'queue.json'), s = setup({ file }); s.answer = () => ({ error: 'No answer yet', began: true }); s.found = () => ({ error: 'No answer yet' }); const a = s.add({ machine: '', cwd: '', same: 'x' }); await s.go(); assert.equal(s.asked.length, 1); const at = s.asked[0][0]; if (!win) assert.equal(statSync(file).mode & 0o77, 0)
  s.all.find((m) => m.id === at).online = false; s.q = s.open(); s.t += 60000; await s.go(); assert.equal(s.asked.length, 1, 'never on the other computer'); assert.match(s.why(a), /^starting: It may have begun on [AB], which cannot be asked now/)
  s.all.find((m) => m.id === at).online = true; s.all[0].room = s.all[1].room = 1; s.found = null; await s.go(); assert.deepEqual(s.asked.map((x) => x.slice(0, 2)), [[at, a]], 'it is asked about, not started again, also where there is no room now'); assert.deepEqual(s.q.view().items, []); assert.equal(JSON.parse(readFileSync(file, 'utf8')).begun[0].id, a)
  writeFileSync(file, '{broken'); s.q = s.open(); assert.match(s.q.view().error, /could not be read/); assert.throws(() => s.add(), /could not be read/); s.q.tick(); assert.equal(readFileSync(file, 'utf8'), '{broken'); assert.ok(cards(s.all, T, s.q.view()).some((c) => c.title === 'The queue has stopped'))
})
test('a computer that refuses is asked again after a minute, and its reason is shown', async () => {
  const s = setup(); s.answer = () => ({ error: 'That folder is not one the hub knows on this computer' }); const a = s.add(); await s.go(); assert.equal(s.asked.length, 1); assert.match(s.why(a), /^held: That folder is not one/); s.t += 61000; await s.go(); assert.equal(s.asked.length, 2); s.t += 61000; await s.go(); assert.equal(s.asked.length, 2, 'less and less often'); s.forgot.shift(); s.asked.shift(); s.answer = () => ({ error: null }); s.t += 61000; assert.equal((await s.go()).length, 2); assert.notEqual(s.asked[0][3], s.asked[1][3], 'a new attempt, the first was ruled out'); assert.deepEqual(s.forgot, [['a', s.asked[0][3]]]); for (const [o, why] of [[{ prompt: ' ' }, /what should be done/], [{ mode: 'x' }, /may do/], [{ machine: 'z' }, /does not have that computer/], [{ id: 'x' }, /proper id/], [{ agent: '' }, /agent/], [{ prompt: 'x'.repeat(50001) }, /too long/]]) assert.throws(() => s.add(o), why)
})
test('an attempt that did not begin is ruled out first, and the next one passes every check again', async (t) => {
  const file = join(temp(t), 'queue.json'), s = setup({ file }); s.answer = () => ({ error: 'The connection ended' }); s.found = () => ({ error: 'The connection ended' }); const a = s.add({ mode: 'edit' }); await s.go(); assert.match(s.why(a), /^starting: .*No clear answer yet/); s.q = s.open(); s.q.pause(true); await wait(5); s.found = null; s.answer = () => ({ error: null }); s.t += 6000; await s.go()
  assert.equal(s.asked.length, 1, 'not while paused'); assert.match(s.why(a), /paused/); s.t += 61000; s.all[0].sources.claude = src([{ id: 'chat', agent: 'Claude', title: 'My chat', cwd: '/a/cake', state: 'working', at: s.t }]); s.q.pause(false); await s.go(); assert.equal(s.asked.length, 1, 'not beside a chat that came meanwhile'); assert.match(s.why(a), /My chat/)
  s.all[0].sources.claude = { ...src([]), fresh: false }; await s.go(); assert.match(s.why(a), /still being read/, 'an old reading says nothing about now'); await assert.rejects(s.q.now({ id: a }), /still being read/); s.all[0].sources.claude = src([]); await s.go(); assert.equal(s.asked.length, 2)
  s.set(a, 'done'); await s.go(); s.answer = () => ({ error: '"Why was already started shown" is changing files in that folder now' }); const b = s.add({ mode: 'edit' }); await s.go(); assert.match(s.why(b), /was already started shown/, 'words never decide what happened')
  const old = s.all[0].room; s.all[0].room = null; s.t += 61000; await s.go(); assert.match(s.why(b), /^held: A has an older Agent Hub/); s.all[0].room = old
})
test('a failure holds its AI until it is let go on, whatever else ends well meanwhile', async (t) => {
  const file = join(temp(t), 'queue.json'), s = setup({ file }), a = s.add(), b = s.add(); await s.go(); s.set(a, 'failed', 'Broken'); const c = s.add(); await s.go(); s.set(b, 'done'); await s.go(); assert.match(s.why(c), /^held: .*Broken/); s.q = s.open(); await s.go(); assert.match(s.why(c), /^held/, 'also after a restart')
  s.q.pause(true); assert.match(s.why(c), /paused/); s.q.goOn(); assert.equal(s.q.view().paused, false); await s.go(); assert.equal(s.asked.length, 3, 'one word resumes the queue and lets the AI go on'); s.set(c, 'failed'); const d = s.add(); await s.go(); assert.match(s.why(d), /^held/); s.set(c, 'working'); await s.go(); assert.equal(s.why(d), undefined, 'it was answered and works again')
})
test('a plan that started again while the hub was off holds nothing', async (t) => {
  const file = join(temp(t), 'queue.json'), s = setup({ file }), use = (used, resets) => { s.all[0].sources.usage = src([{ agent: 'Claude', at: s.t, limits: [{ name: '5 hours', only: null, used, resets }] }]) }; use(97, T + 1000); const a = s.add(); await s.go(); s.set(a, 'out of usage', 'limit'); const b = s.add(); await s.go(); assert.match(s.why(b), /^held/)
  s.t += 5000; use(3, s.t + 18000000); s.q = s.open(); await s.go(); assert.equal(s.asked.length, 2); use(8, s.t + 18000000); const c = s.add(); await s.go(); assert.ok(!/^held/.test(s.why(c) || ''), 'and does not come back')
  const n = setup(), x = n.add(); await n.go(); n.set(x, 'out of usage', 'limit'); const y = n.add(); await n.go(); assert.match(n.why(y), /^held/); n.t += 60000; n.all[0].sources.usage = src([{ agent: 'Claude', at: n.t, limits: [{ name: '5 hours', only: null, used: 2, resets: n.t + 9e6 }] }]); await n.go(); assert.equal(n.asked.length, 2, 'the agent wrote down that much is left')
})
test('one hub at a time works from a queue, and the next takes over when it stops', async (t) => {
  const file = join(temp(t), 'queue.json'), s = setup({ file }), other = workQueue({ file, all: () => s.all, ask: s.ask, now: () => s.t }); s.q.pause(true); const a = s.add(); other.tick(); assert.deepEqual([other.view().elsewhere, other.view().items.length], [true, 0]); assert.throws(() => other.pause(false), /Another hub/); assert.ok(cards(s.all, T, other.view()).some((c) => c.title === 'The queue is with another hub'))
  s.q.pause(false); await s.go(); other.tick(); assert.deepEqual(s.asked.map((x) => x[1]), [a]); s.q.pause(true); s.add(); s.q.close(); other.tick(); assert.deepEqual([other.view().error, other.view().items.length], [null, 1]); s.q.tick(); assert.equal(s.q.view().elsewhere, true, 'the first one sees that it has lost it'); assert.throws(() => s.add(), /Another hub/)
  const by = (o) => writeFileSync(`${file}.hub`, o === null ? '' : JSON.stringify({ pid: process.pid, start: Date.now(), id: 'x', ...o })); other.close(); by({ pid: 2 ** 30 }); s.q.tick(); assert.equal(s.q.view().error, null, 'left behind by one that was ended'); other.tick(); assert.equal(other.view().elsewhere, true)
  by({}); for (let i = 0; i < 60; i += 1) s.q.tick(); await wait(1500); s.q.tick(); assert.equal(s.q.view().elsewhere, true, 'never from one that lives, however long it is silent')
  by({ start: Date.now() - 9e6 }); for (let i = 0; i < 200 && s.q.view().elsewhere; i += 1) { s.q.tick(); await wait(50) } assert.equal(s.q.view().error, null, 'another program has its number now'); by(null); for (let i = 0; i < 30; i += 1) s.q.tick(); assert.equal(s.q.view().error, null, 'cut off')
  by({ pid: 2 ** 30 }); writeFileSync(`${file}.hub.taking`, ''); for (let i = 0; i < 30; i += 1) s.q.tick(); assert.match(s.q.view().error, /Delete .*taking to go on/); assert.equal(s.q.view().elsewhere, false); rmSync(`${file}.hub.taking`); s.q.tick(); assert.equal(s.q.view().error, null); s.q.close(); assert.deepEqual(readdirSync(join(file, '..')), ['queue.json'], 'nothing is left lying about')
  const none = join(temp(t), 'x', 'queue.json'), n = setup({ file: none }); n.q.tick(); assert.equal(existsSync(join(none, '..')), false, 'nothing is made before there is a queue')
})
test('how a task ended is asked for when the board has forgotten it', async (t) => {
  const file = join(temp(t), 'queue.json'), s = setup({ file }), a = s.add(); await s.go(); s.q.pause(true); const b = s.add(), c = s.add({ after: a, agent: 'Codex' }); s.all[0].sources.tasks.data.items = []; s.t += 9 * 86400000; s.found = () => ({ error: 'No answer yet' }); s.q = s.open(); s.q.pause(false); await s.go(); assert.equal(s.asked.length, 1); assert.match(s.why(b), /asked how the last one ended/)
  s.found = () => ({ error: null, found: { state: 'failed', at: s.t - 8 * 86400000, error: 'Broken' } }); s.t += 61000; await s.go(); assert.equal(s.asked.length, 1); assert.match(s.why(b), /^held: .*Broken/); assert.match(s.why(c), /^held: .*not done: failed/)
  const n = setup(); n.answer = () => ({ error: 'The connection ended' }); n.found = () => ({ error: null, found: { state: 'failed', at: n.t, error: 'Old' } }); n.add(); const d = n.add(); await n.go(); assert.equal(n.asked.length, 1); assert.match(n.why(d), /^held: .*Old/, 'also when it is only learned then that it had begun')
})
test('one that is taken out while nobody knows whether it began still counts when it failed', async () => {
  const s = setup(); s.answer = () => ({ error: 'The connection ended', began: true }); s.found = () => ({ error: 'The connection ended' }); const a = s.add(); await s.go(); assert.match(s.why(a), /^starting/); s.q.drop({ id: a }); assert.deepEqual(s.q.view().items, []); s.all[0].sources.tasks.data.items = []; const b = s.add(); await s.go(); assert.equal(s.asked.length, 1); assert.match(s.why(b), /asked how the last one ended/)
  s.found = () => ({ error: null, found: { state: 'failed', at: s.t, error: 'Broken' } }); s.t += 61000; await s.go(); assert.match(s.why(b), /^held: .*Broken/); assert.equal(s.asked.length, 1)
})
test('any computer: not by an old reading of its projects', async () => {
  const s = setup({ all: [computer('a')] }); const x = s.add({ machine: '', cwd: '', same: 'x' }, s.all[0].sources.git.fresh = false); await s.go(); assert.equal(s.asked.length, 0); assert.match(s.why(x), /still being read/); await assert.rejects(s.q.now({ id: x }), /No computer/); s.all[0].sources.git.fresh = true; await s.go(); assert.equal(s.asked.length, 1)
})
test('one that still runs is remembered however many come after it', async () => {
  const s = setup({ all: [{ ...computer('a'), room: 5 }] }), a = s.add(); await s.go(); for (let i = 0; i < 210; i += 1) { const id = s.add(); await wait(0); s.q.tick(); await wait(0); s.set(id, 'done') } s.q.tick(); await s.go(); assert.equal(s.asked.length, 211); s.set(a, 'failed', 'Late'); assert.throws(() => s.q.add({ id: uid(2), agent: 'Claude', machine: 'a', cwd: '/a/cake', mode: 'read', prompt: 'x' }), /already/, 'asked for again after a lost answer'); const b = s.add(); await s.go(); assert.match(s.why(b), /^held: .*Late/)
})
test('a reading that is not whole holds tasks that may change files', async () => {
  const s = setup(); s.all[0].sources.codex = { fresh: true, data: { items: [], problems: ['one.jsonl: EACCES'] } }; const e = s.add({ mode: 'edit' }), r = s.add(); assert.deepEqual(await s.go(), [r]); assert.match(s.why(e), /^held: Not everything on A could be read.*EACCES/); await assert.rejects(s.q.now({ id: e }), /changing files in that folder/); await s.q.now({ id: e, anyway: 'yes' }); assert.equal(s.asked.length, 2)
  const g = setup({ all: [{ ...computer('a'), room: 5 }] }); g.all[0].sources.git.data.problems = ['/a/pie: broken']; const p = g.add({ mode: 'edit', cwd: '/a/pie' }), k = g.add({ mode: 'edit' }); assert.deepEqual(await g.go(), [k], 'only where it is not known which folders belong together'); assert.match(g.why(p), /^held: .*pie: broken/)
})
test('a queue file that is not in order stops the queue, not the hub', (t) => {
  const file = join(temp(t), 'queue.json'), s = setup({ file }), good = { id: uid(1), at: 1, agent: 'Claude', mode: 'read', prompt: 'x', machine: 'a', cwd: '/a/cake', same: null, project: 'cake', after: null }, with1 = (o) => ({ paused: false, items: [o], begun: [], holds: [] })
  for (const bad of [with1(null), with1({ ...good, prompt: undefined }), with1({ ...good, prompt: 7 }), with1({ ...good, id: 'x' }), with1({ ...good, id: [uid(1)] }), with1({ ...good, task: [uid(1)] }), { ...with1(good), ids: [[uid(1)]] }, with1({ ...good, cwd: null }), with1({ ...good, tried: { machine: 'a' } }), { items: [good, good], begun: [], holds: [] }, { items: [], begun: [null], holds: [] }, { items: [], begun: [], holds: [{}] }, { items: [], begun: [] }, [], null, 5, { ...with1(good), paused: 'true' }, { items: [], begun: [], holds: [{ machine: 'a', agent: 'x', task: 'x', at: 1, used: 'false' }] }, { items: [], begun: [{ id: 'x', task: 'x', machine: 'a', agent: 'x', title: 'x', at: 1, other: 'no' }], holds: [] }]) { writeFileSync(file, JSON.stringify(bad)); const q = s.q = s.open(); assert.match(q.view().error || '', /could not be read/, JSON.stringify(bad)); assert.deepEqual(q.view().items, []); q.tick() }
  writeFileSync(file, JSON.stringify(with1(good))); assert.equal(s.open().view().items.length, 1)
})
test('a computer says whether a task began, and never begins one that was given up', async (t) => {
  const h = temp(t), root = join(h, '.agent-hub', 'tasks'), work = join(h, 'w'); mkdirSync(work); const mine = taskList(h, { agents: { Claude: [process.execPath, '-e', 'setTimeout(()=>{},300)'] }, knows: () => true }), go = (n) => mine.start({ id: uid(n), agent: 'Claude', cwd: work, mode: 'read', prompt: 'x' })
  assert.equal(await mine.forget({ id: uid(1) }), false); await assert.rejects(go(1), /given up/); await go(2); assert.match((await mine.forget({ id: uid(2) })).state, /working|done|failed/); await assert.rejects(go(2), /already started/)
  mkdirSync(join(root, uid(3))); writeFileSync(join(root, uid(3), 'task.json'), '{}'); assert.equal(await mine.forget({ id: uid(3) }), false, 'cut off while it was made'); assert.equal(existsSync(join(root, uid(3))), false); await assert.rejects(mine.forget({ id: '../x' }), /proper id/)
  for (let i = 0; i < 100 && mine.list().items.some((x) => x.state === 'working'); i += 1) await wait(50)
})
test('a project is known by where it is pushed to, which is not given away', () => {
  const x = sameAs('git@github.com:a/B.git'); assert.match(x, /^[0-9a-f]{16}$/); for (const u of ['https://me:secret@github.com/a/b', 'ssh://git@github.com:22/a/b.git/', 'https://github.com/a/b.git']) assert.equal(sameAs(u), x, u); for (const u of ['', null, '/Users/me/x', '../x', 'C:/x', 'file:///x/y']) assert.equal(sameAs(u), null, String(u)); assert.notEqual(sameAs('https://gitlab.com/a/b'), x)
  const own = sameAs('ssh://git@example.com/a/b'); assert.equal(sameAs('git@example.com:/a/b.git'), own); assert.notEqual(sameAs('git@example.com:a/b.git'), own, 'in the home folder of git'); assert.notEqual(sameAs('me@example.com:a/b'), sameAs('you@example.com:a/b'), 'in their own home folders'); assert.equal(sameAs('me@example.com:/srv/a'), sameAs('ssh://you@example.com/srv/a')); assert.equal(sameAs('org-1@github.com:a/b'), x); for (const u of ['ssh://git@example.com:2222/a/b', 'git@example.com:a/B', 'https://example.com:8443/a/b']) assert.notEqual(sameAs(u), own, u)
})
test('the whole way: from the terminal through a real hub, one after the other', async (t) => {
  const h = temp(t), work = join(h, 'code', 'cake'); mkdirSync(work, { recursive: true }); const g = (...a) => execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'ignore' }); g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'x'); g('remote', 'add', 'origin', 'https://example.com/a/cake.git')
  writeFileSync(join(h, 'fake.cjs'), "let p='';process.stdin.on('data',d=>p+=d).on('end',()=>setTimeout(()=>console.log(JSON.stringify({type:'result',is_error:/BAD/.test(p),result:'did '+p})),/SLOW/.test(p)?2500:0))")
  writeFileSync(join(h, 'c.json'), JSON.stringify({ roots: [join(h, 'code')], allowStart: true, agents: { Claude: [process.execPath, join(h, 'fake.cjs')], Codex: ['none'] } })); writeFileSync(join(h, 'm.json'), JSON.stringify({ search: false, alerts: false, machines: [{ id: 'm', name: 'M', type: 'local' }] }))
  const root = fileURLToPath(new URL('..', import.meta.url)), env = { ...process.env, HOME: h, USERPROFILE: h, AGENT_HUB_CONFIG: join(h, 'm.json'), AGENT_HUB_COLLECTOR: join(h, 'c.json') }, up = async () => { const c = spawn(process.execPath, [join(root, 'hub', 'server.mjs')], { env: { ...env, AGENT_HUB_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] }); c.gone = new Promise((r) => c.on('exit', r)); t.after(() => { c.kill(); return c.gone }); env.AGENT_HUB_PORT = String(await new Promise((r) => c.stdout.on('data', (d) => { const m = /localhost:(\d+)/.exec(d); if (m) r(m[1]) }))); return c }
  const c = await up(), hub = (...a) => new Promise((r) => execFile(process.execPath, [join(root, 'bin', 'agent-hub.mjs'), ...a], { env, cwd: work }, (e, out, err) => r({ code: e?.code || 0, text: out + err })))
  const net = async () => (await fetch(`http://127.0.0.1:${env.AGENT_HUB_PORT}/api/network`)).json(), tasks = async () => (await (await fetch(`http://127.0.0.1:${env.AGENT_HUB_PORT}/api/state`)).json())[0].sources.tasks?.data.items || [], until = async (f, what) => { for (let i = 0; i < 400; i += 1) { if (await f()) return; await wait(50) } assert.fail(`${what}: ${JSON.stringify(await net())}`) }
  assert.equal((await hub('queue', 'pause')).code, 0); const one = await hub('run', 'claude', 'SLOW one', '--edit', '--later', '--in', 'cake'); assert.match(one.text, /It is in the queue/); assert.match((await hub('run', 'any', 'claude', 'two', '--after', 'last', '--in', 'cake')).text, /after "SLOW one"/); assert.match((await hub('queue')).text, /paused[\s\S]*1 {2}SLOW one\n.*may change files[\s\S]*2 {2}two\n.*cake on any computer/)
  assert.equal((await tasks()).length, 0); assert.equal((await hub('queue', 'go')).code, 0); await until(async () => (await tasks()).some((x) => x.title === 'SLOW one'), 'the first starts'); assert.equal((await tasks()).length, 1); await until(async () => (await tasks()).filter((x) => x.state === 'done').length === 2, 'the second follows'); const done = await tasks(); assert.ok(done.find((x) => x.title === 'two').started >= done.find((x) => x.title === 'SLOW one').at); assert.equal((await net()).queue.items.length, 0)
  for (const bad of [['queue', 'nonsense'], ['queue', 'drop', '1'], ['run', 'any', 'claude', 'x'], ['run', 'claude', 'x', '--later', '--wait'], ['run', 'any', 'claude', 'x', '--later', '--in', 'pie']]) assert.equal((await hub(...bad)).code, 1, bad.join(' ')); assert.equal(existsSync(join(h, '.agent-hub')), true); void c
})
