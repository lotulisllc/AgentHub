// Stuck agents, agents in each other's way, and what the person is told about.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { activityOf, claude } from '../collector/sources/claude.mjs'
import { turnOf } from '../collector/sources/codex.mjs'
import { turnAfter } from '../collector/turns.mjs'
import { newsWatcher, wording } from '../hub/alerts.mjs'
import { cards, checkoutOf, stuck, writersIn } from '../hub/cards.mjs'

const MIN = 60000, now = Date.now(), J = (x) => x.map((o) => JSON.stringify(o))
const src = (items) => ({ data: { items, problems: [] }, fresh: true, checked: now, limit: 1e6, error: null })
const agent = (id, more = {}) => ({ agent: 'Claude', id, title: id, cwd: '/w/app', state: 'working', at: now, ...more })
const git = src([{ repo: '/w/app', id: 'r', name: 'app', branches: [], trees: ['/w/app', '/w/app/trees/b'].map((path) => ({ path, branch: 'x', changed: 0, ahead: 0, at: null })) }])
const pc = (claudes, more = {}) => ({ id: 'm', name: 'M', online: true, quietMs: 15 * MIN, sources: { claude: src(claudes), git, ...more } })
const states = (m, t = now) => cards([m], t).filter((c) => c.type === 'session' && c.col === 'needs').map((c) => c.state)

test('a working agent that is silent or repeats one step needs a look; an idle one does not', () => {
  assert.deepEqual(states(pc([agent('a', { at: now - 14 * MIN })])), [])
  assert.deepEqual(states(pc([agent('a', { at: now - 16 * MIN })])), ['quiet'])
  assert.deepEqual(states(pc([agent('a', { at: now - 60 * MIN, state: 'idle' })])), [])
  assert.deepEqual(states(pc([agent('a', { repeats: 5 })])), ['looping']); assert.equal(stuck({}, agent('a', { repeats: 4 })), null)
  assert.deepEqual(states(pc([agent('a', { state: 'out of usage' })])), ['out of usage'])
})
test('agents that may change files in one checkout clash; readers, other checkouts and other computers do not', () => {
  assert.deepEqual(states(pc([agent('a'), agent('b', { cwd: '/w/app/src/' })])), ['same folder'])
  assert.deepEqual(states(pc([agent('a'), agent('b', { reads: true })])), [])
  assert.deepEqual(states(pc([agent('a'), agent('b', { state: 'idle' })])), [])
  assert.deepEqual(states(pc([agent('a'), agent('b', { cwd: '/w/app/trees/b/src' })])), []) // the innermost checkout counts
  assert.deepEqual(states(pc([agent('a'), agent('b', { cwd: '/w/app-two' })])), [])
  assert.deepEqual(cards([pc([agent('a')]), { ...pc([agent('b')]), id: 'n', name: 'N' }]).filter((c) => c.state === 'same folder'), [])
  const task = { id: 't', agent: 'Claude', cwd: '/w/app', mode: 'edit', title: 't', session: 'a', state: 'working', refused: [], turns: [], at: now }
  assert.deepEqual(states(pc([agent('a')], { tasks: src([task]) })), []) // one agent, seen as a task and as a session
  assert.deepEqual(states(pc([agent('a'), agent('b')], { tasks: src([{ ...task, mode: 'read' }]) })), [])
  const m = pc([agent('a')]); assert.equal(checkoutOf(m, '/w/app/trees/b/src'), '/w/app/trees/b'); assert.equal(writersIn(m, '/w/app/lib').length, 1); assert.equal(writersIn({ ...m, online: false }, '/w/app').length, 0)
  const win = pc([agent('a', { cwd: 'C:\\w\\app\\src' })], { git: src([{ repo: 'C:/w/app', id: 'r', name: 'app', branches: [], trees: [{ path: 'C:/w/app' }] }]) }); assert.equal(writersIn(win, 'c:\\W\\App').length, 1)
  assert.deepEqual(states(pc([agent('a'), agent('b')], { tasks: { ...src([task]), fresh: false } })), ['same folder']) // an old task list hides nobody
  const tree = (path) => ({ path }), mac = (...paths) => ({ ...pc([agent('a', { cwd: '/w/App' }), agent('b', { cwd: '/w/app' })], { git: src([{ repo: '/w', id: 'r', name: 'app', branches: [], trees: paths.map(tree) }]) }), platform: 'darwin' })
  const clashes = (m) => cards([m], now).filter((c) => c.state === 'same folder').length; assert.equal(clashes(mac('/w/app')), 1); assert.equal(clashes(mac('/w/app', '/w/App')), 0)
  assert.equal(checkoutOf(mac('/w/App', '/w/App/Sub'), '/w/App/sub/x'), '/w/App/Sub'); assert.equal(checkoutOf({ ...mac('/w/App', '/w/app'), platform: 'linux' }, '/w/APP'), '/w/APP')
  const old = cards([pc([agent('a'), agent('b')], { git: { ...git, fresh: false } })], now).find((c) => c.state === 'same folder'); assert.equal(old.off, true)
})
test('Claude records: repeated steps, a used-up plan, plan mode, and helpers at work', async (t) => {
  const use = (id, command) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }), done = { type: 'user', message: { content: [{ type: 'tool_result' }] } }
  const same = [1, 2, 3].flatMap((n) => [use(`i${n}`, 'npm test'), done])
  assert.equal(activityOf(J(same)).repeats, 3); assert.equal(activityOf(J([use('i', 'x'), use('i', 'x')])).repeats, 1)
  assert.equal(activityOf(J([...same, { type: 'user', message: { content: 'go on' } }, use('z', 'npm test')])).repeats, 1); assert.equal(activityOf(J([...same, use('z', 'ls')])).repeats, 1)
  const limit = { type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', message: { content: [{ type: 'text', text: "You've hit your limit" }] } }
  assert.equal(activityOf(J([limit])).failed, 'out of usage'); assert.equal(activityOf(J([limit, { type: 'user', message: { content: 'again' } }])).failed, null)
  assert.equal(activityOf(J([{ ...limit, error: 'server_error', message: { content: [{ type: 'text', text: 'API Error: 500' }] } }])).failed, 'failed')
  assert.equal(activityOf(J([{ type: 'user', permissionMode: 'plan', message: { content: 'x' } }])).reads, true)
  const home = mkdtempSync(join(tmpdir(), 'agent-hub-')), p = join(home, '.claude/projects/-w'); t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(p, 's/subagents'), { recursive: true }); mkdirSync(join(home, '.claude/sessions'))
  writeFileSync(join(home, `.claude/sessions/${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 's', cwd: '/w', status: 'busy', startedAt: now + 9e6 }))
  writeFileSync(join(p, 's.jsonl'), ''); const old = new Date(now - 40 * MIN); utimesSync(join(p, 's.jsonl'), old, old)
  const at = async () => (await claude(home, { starts: async () => new Map() })).items[0].at
  assert.ok(Math.abs(await at() - old) < 2000); writeFileSync(join(p, 's/subagents/agent-1.jsonl'), ''); assert.ok(now - await at() < MIN)
})
test('Codex records and task output: repeated steps, a used-up plan, a read-only sandbox', () => {
  const ev = (payload, type = 'event_msg') => ({ type, payload }), call = (name, input) => ev({ type: 'custom_tool_call', name, input }, 'response_item')
  const r = turnOf(J([ev({ type: 'task_started' }), ev({ sandbox_policy: { type: 'read-only' } }, 'turn_context'), call('exec', 'ls'), call('exec', 'ls')]))
  assert.equal(r.step.n, 2); assert.equal(r.reads, true); assert.equal(turnOf(J([call('exec', 'ls')]), r).step.n, 3) // read in parts
  assert.equal(turnOf(J([ev({ type: 'task_started' }), call('write_stdin', 'a'), call('write_stdin', 'a')])).step, null) // only waiting
  assert.equal(turnOf(J([ev({ type: 'error', codex_error_info: 'usage_limit_exceeded', message: 'no' }), ev({ type: 'task_complete' })])).failed, 'out of usage')
  const said = ev({ type: 'message', role: 'assistant', content: [{ text: 'fine' }] }, 'response_item'); assert.equal(turnOf(J([ev({ type: 'error', message: 'x' }), said, ev({ type: 'task_complete' })])).failed, null) // it went on by itself
  const line = JSON.stringify({ type: 'item.started', item: { type: 'command_execution', command: 'ls' } })
  assert.equal([line, line, line].reduce((x, l) => turnAfter(x, 'Codex', l), {}).step.n, 3)
  const edit = JSON.stringify({ type: 'item.completed', item: { type: 'file_change' } }); assert.equal([line, edit, line].reduce((x, l) => turnAfter(x, 'Codex', l), {}).step.n, 1)
})
test('news is told once, after two sightings, and not what was there at the start', () => {
  const see = newsWatcher(); let at = now
  const go = (m, step = 5000) => { at += step; return see(cards([m], at), [m], at).map((c) => c.state) }
  const quiet = (id) => agent(id, { at: now - 20 * MIN })
  assert.deepEqual(go(pc([quiet('a')])), []); assert.deepEqual(go(pc([quiet('a')])), [])
  const two = pc([quiet('a'), quiet('b')])
  const stuckTwo = { ...two, sources: { ...two.sources, claude: src([quiet('a'), { ...quiet('b'), cwd: '/other' }]) } }
  assert.deepEqual(go(stuckTwo), []); assert.deepEqual(go(stuckTwo), ['quiet']); assert.deepEqual(go(stuckTwo), [])
  assert.deepEqual(go({ ...stuckTwo, online: false }), []); assert.deepEqual(go(stuckTwo), []) // a lost connection is not news about the agents
  const later = pc([{ ...quiet('b'), cwd: '/other', at: now - 19 * MIN }]); go(later); assert.deepEqual(go(later), ['quiet']) // it went on, and is silent again
  const slept = pc([{ ...quiet('c'), cwd: '/other' }]); assert.deepEqual(go(slept, 3600000), []); assert.deepEqual(go(slept), []); for (let i = 0; i < 11; i += 1) go(slept)
  assert.equal(wording([1, 2, 3, 4].map((n) => ({ title: `T${n}`, state: 'quiet' }))).length, 1)
  const ask = pc([agent('q', { state: 'needs you' })]); go(ask); assert.deepEqual(go(ask), []) // a chat's own question
})
