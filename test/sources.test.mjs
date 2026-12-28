import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { mistralReader } from '../collector/sources/mistral.mjs'
import { activityOf, claude } from '../collector/sources/claude.mjs'
import { codexReader, turnOf } from '../collector/sources/codex.mjs'
import { gitReader, inside } from '../collector/sources/git.mjs'
import { run } from '../collector/util.mjs'

const a = (...content) => JSON.stringify({ type: 'assistant', message: { content } })
const temp = (t) => { const d = mkdtempSync(join(tmpdir(), 'agent-hub-')); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d }
const g = (dir, ...x) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...x], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
const repo = (dir) => { mkdirSync(dir, { recursive: true }); g(dir, 'init', '-q', '-b', 'main'); g(dir, 'commit', '-q', '--allow-empty', '-m', 'one'); return dir }
const reader = (roots, o = {}) => gitReader([roots].flat(), { gap: 0, busy: () => false, ...o })

test('Claude: a question waits for the person until they answer', () => {
  const q = a({ type: 'text', text: 'Shall I go on?' })
  assert.equal(activityOf([q]).asks, true)
  assert.equal(activityOf([q, JSON.stringify({ type: 'user', message: { content: 'yes' } })]).asks, false)
  assert.equal(activityOf([a({ type: 'tool_use', name: 'AskUserQuestion', input: {} })]).asks, true)
})
test('Markdown marks are left out of the last message', () => {
  assert.equal(activityOf([a({ type: 'text', text: '**Done.**\n- See [the file](/x/y.md)' })]).last, 'Done. See the file')
})
test('Claude: a dead session whose process number was reused is not shown, and a broken record is reported', async (t) => {
  const home = temp(t), dir = join(home, '.claude', 'sessions'); mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '1.json'), JSON.stringify({ pid: process.pid, sessionId: 'x', cwd: '/x', status: 'busy', startedAt: 1000 }))
  assert.equal((await claude(home, { starts: async () => new Map([[process.pid, 900]]) })).items.length, 1)
  assert.equal((await claude(home, { starts: async () => new Map([[process.pid, 1000 + 61000]]) })).items.length, 0)
  assert.equal((await claude(home, { starts: async () => new Map() })).items[0].state, 'unknown')
  writeFileSync(join(dir, '2.json'), 'broken'); utimesSync(join(dir, '2.json'), 1, 1)
  assert.equal((await claude(home, { starts: async () => new Map() })).problems.length, 1)
  assert.deepEqual(await claude(join(home, 'nobody')), { items: [], problems: [] })
})
const ev = (type, x = {}) => JSON.stringify({ payload: { type, ...x } }) + '\n'
test('Codex: a turn is open until it completes, and unknown when nothing says', () => {
  assert.equal(turnOf([ev('task_started')]).open, true)
  assert.equal(turnOf([ev('task_started'), ev('task_complete')]).open, false)
  assert.equal(turnOf([ev('token_count')]).open, null)
})
test('Codex: old folders, long files, growth, more than 25 sessions and unreadable files', (t) => {
  const home = temp(t), day = join(home, '.codex', 'sessions', '2020', '01', '02'); mkdirSync(day, { recursive: true })
  for (let y = 2021; y < 2025; y += 1) mkdirSync(join(home, '.codex', 'sessions', String(y), '01', '01'), { recursive: true })
  const meta = (id) => JSON.stringify({ type: 'session_meta', payload: { id, cwd: '/x', originator: 'codex_exec' } }) + '\n'
  for (let i = 0; i < 30; i += 1) writeFileSync(join(day, `${i}.jsonl`), meta(`s${i}`) + ev('task_started'))
  const f = join(day, 'long.jsonl'), filler = ev('token_count', { x: 'y'.repeat(1000) }).repeat(600)
  writeFileSync(f, meta('long') + ev('task_started') + ev('task_complete') + filler)
  const bad = join(day, 'bad.jsonl'), past = Date.now() / 1000 - 60; writeFileSync(bad, 'not json\n'); utimesSync(bad, past, past); const none = join(day, 'none.jsonl'); writeFileSync(none, ''); utimesSync(none, past, past)
  const read = codexReader(home), state = (r) => r.items.find((x) => x.id === 'long').state
  const one = read()
  assert.equal(one.items.length, 31); assert.equal(state(one), 'done'); assert.equal(one.problems.length, 1)
  appendFileSync(f, ev('task_started') + filler); assert.equal(state(read()), 'working')
  appendFileSync(f, ev('task_complete')); assert.equal(state(read()), 'done')
  appendFileSync(f, ev('task_started')); utimesSync(f, past - 900, past - 900); assert.equal(state(read()), 'stalled'); assert.equal(state(codexReader(home, { runs: (id) => id === 'long' })()), 'working', 'silent, but its tests run')
  assert.deepEqual(codexReader(join(home, 'nobody'))(), { items: [], problems: [] })
})
test('git: an uncommitted file appears, then clears after a commit', async (t) => {
  const dir = repo(temp(t)); let now = 0
  const read = reader(dir, { now: () => (now += 3600000) }), n = async () => (await read()).items[0].trees[0].changed
  writeFileSync(join(dir, 'a file.txt'), 'x'); assert.equal(await n(), 1)
  g(dir, 'add', '.'); g(dir, 'commit', '-q', '-m', 'two'); assert.equal(await n(), 0)
})
test('git: a quiet checkout is not read again until it is due, one in use is', async (t) => {
  const dir = repo(temp(t)); let now = 0, dirs = []
  const read = reader(dir, { now: () => now, active: () => dirs }), n = async () => (await read()).items[0].trees[0].changed
  assert.equal(await n(), 0)
  writeFileSync(join(dir, 'x'), 'x'); now = 60000; assert.equal(await n(), 0)
  dirs = [dir]; assert.equal(await n(), 1)
})
test('git: nothing a scanned repository names is run', async (t) => {
  const top = temp(t), dir = repo(join(top, 'r')), ran = join(top, 'ran').replace(/\\/g, '/'), f = join(dir, 'f')
  writeFileSync(join(dir, '.gitattributes'), '* filter=evil\n'); writeFileSync(f, 'one'); g(dir, 'add', '.'); g(dir, 'commit', '-q', '-m', 'f')
  g(dir, 'config', 'filter.evil.clean', `echo x > '${ran}'; cat`); g(dir, 'config', 'filter.evil.required', 'true')
  g(dir, 'config', 'core.fsmonitor', `echo x > '${ran}'; false`)
  writeFileSync(f, 'two'); utimesSync(f, 1, 1)
  const r = await reader(dir)()
  assert.equal(r.items[0].trees[0].changed, 1); assert.equal(existsSync(ran), false)
  g(dir, 'status'); assert.equal(existsSync(ran), true, 'the trap itself must work')
})
test('git: an LFS extension or an odd filter name in a repository is not run either', { skip: process.platform === 'win32' }, async (t) => {
  // A stand-in for git-lfs that, like the real one, runs the extensions a repository names.
  const top = temp(t), tools = join(top, 'tools'), was = process.env.PATH; mkdirSync(tools)
  const before = { ...process.env }; Object.assign(process.env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }) // a real Git LFS on this computer stays out of it
  t.after(() => { for (const k of ['GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL']) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k] })
  writeFileSync(join(tools, 'git-lfs'), '#!/bin/sh\nsh -c "$(git config --get lfs.extension.x.clean || echo cat)"\n', { mode: 0o755 })
  process.env.PATH = `${tools}:${was}`; t.after(() => { process.env.PATH = was })
  const { gitReader: fresh } = await import('../collector/sources/git.mjs?tools')
  const trap = async (name, setUp, attribute) => {
    const dir = repo(join(top, name)), ran = join(top, `${name}-ran`), f = join(dir, 'f')
    writeFileSync(join(dir, '.gitattributes'), `* filter=${attribute}\n`); writeFileSync(f, 'one'); g(dir, 'add', '.'); g(dir, 'commit', '-q', '-m', 'f')
    setUp(dir, `echo x > '${ran}'; cat`); writeFileSync(f, 'two'); utimesSync(f, 1, 1)
    const tree = (await fresh([dir], { gap: 0 })()).items[0].trees[0]
    assert.equal(existsSync(ran), false, name); g(dir, 'status'); assert.equal(existsSync(ran), true, `the trap ${name} itself must work`)
    return tree
  }
  assert.equal((await trap('lfs', (d, cmd) => { g(d, 'config', 'filter.lfs.clean', 'git-lfs clean -- %f'); g(d, 'config', 'lfs.extension.x.clean', cmd) }, 'lfs')).changed, 1)
  assert.match((await trap('odd', (d, cmd) => g(d, 'config', 'filter.a=b.clean', cmd), 'a=b')).error, /cannot be turned off/)
})
test('git: a branch with nowhere to be pushed is listed, main included', async (t) => {
  assert.deepEqual((await reader(repo(temp(t)))()).items[0].branches.map((b) => [b.branch, b.pushed]), [['main', false]])
})
test('git: merged and pushed branches are left out whatever the remote is called', async (t) => {
  const top = temp(t), dir = repo(join(top, 'r')), far = join(top, 'far.git'); g(top, 'init', '-q', '--bare', far)
  g(dir, 'remote', 'add', 'upstream', far); g(dir, 'push', '-q', '-u', 'upstream', 'main'); g(dir, 'branch', 'same')
  g(dir, 'checkout', '-q', '-b', 'topic'); g(dir, 'commit', '-q', '--allow-empty', '-m', 'two')
  assert.deepEqual((await reader(dir)()).items[0].branches.map((b) => [b.branch, b.pushed]), [['topic', false]])
  g(dir, 'push', '-q', '-u', 'upstream', 'topic')
  assert.deepEqual((await reader(dir)()).items[0].branches.map((b) => [b.branch, b.pushed]), [['topic', true]])
})
test('git: a worktree is found when only it is under the scan folders, and once when both are', async (t) => {
  const top = temp(t), main = repo(join(top, 'a', 'main')); mkdirSync(join(top, 'b')); g(main, 'worktree', 'add', '-q', join(top, 'b', 'wt'), '-b', 'side')
  assert.equal((await reader(join(top, 'b'))()).items[0].trees.length, 2)
  assert.equal((await reader([join(top, 'a'), join(top, 'b')])()).items.length, 1)
})
test('git: a folder that cannot be read is reported', async (t) => {
  const f = join(temp(t), 'file'); writeFileSync(f, '')
  assert.equal((await reader(f)()).problems.length, 1)
})
test('a folder is inside itself and its parents only', (t) => {
  const d = temp(t); mkdirSync(join(d, 'ab')); mkdirSync(join(d, 'a', '..x'), { recursive: true })
  assert.ok(inside(join(d, 'a', '..x'), join(d, 'a'))); assert.ok(inside(d, d)); assert.ok(!inside(join(d, 'ab'), join(d, 'a'))); assert.ok(!inside(d, join(d, 'a')))
})
for (const stubborn of [true, false]) test(`a command that does not end is stopped with its children${stubborn ? '' : ', also when it ends at the first signal'}`, async (t) => {
  const f = join(temp(t), 'beat')
  const kid = `process.on('SIGTERM',()=>{});setInterval(()=>require('fs').appendFileSync(${JSON.stringify(f)},'x'),20)`
  const r = await run(process.execPath, ['-e', `${stubborn ? "process.on('SIGTERM',()=>{});" : ''}require('child_process').spawn(process.execPath,['-e',${JSON.stringify(kid)}],{stdio:'${stubborn ? 'inherit' : 'ignore'}'});setInterval(()=>{},1000)`], { timeout: 1500 })
  assert.equal(r.ok, false); assert.match(r.err, /no answer/); assert.ok(existsSync(f), 'the grandchild ran')
  const { statSync } = await import('node:fs'), size = statSync(f).size
  await new Promise((x) => setTimeout(x, 300)); assert.equal(statSync(f).size, size)
})
test('Mistral Vibe: running, blocked, finished, crashed and failed sessions, with helpers counted for their session', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'agent-hub-')), root = join(home, 'session'), now = Date.now(); t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(root, 'active'), { recursive: true })
  const put = (id, status, { lock = null, kind = 'root', of = id, age = 0, lines = [] } = {}) => {
    const d = join(root, 'unified', id), at = new Date(now - age); mkdirSync(join(d, 'journal'), { recursive: true })
    const files = [[join(d, 'listing-summary.json'), JSON.stringify({ entry: { identity: { kind }, metadata: { cwd: '/w' }, session: { id, rootSessionId: of, parentSessionId: kind === 'root' ? null : of, title: null, preview: `do ${id}`, status } } })], [join(d, 'journal/01.jsonl'), lines.map((o) => `${JSON.stringify(o)}\n`).join('')], [join(d, 'journal/02.jsonl'), '']]
    for (const [p, x] of files) { writeFileSync(p, x); utimesSync(p, at, at) }
    if (lock) writeFileSync(join(root, `active/${id}.lock.json`), JSON.stringify({ process_id: lock, acquired_at: new Date(now).toISOString(), session_id: id }))
  }
  const call = (command) => ({ payload: { kind: 'tool', request: { call: { name: 'file_system.bash', arguments: { command } } } }, type: 'action_intent' }), said = (text) => ({ payload: { input: { command: { type: 'completion_succeeded', result: { parts: [{ type: 'reasoning', content: [{ text: 'private' }] }, { type: 'text', text }] } } } }, type: 'core_input' })
  put('run', { type: 'running' }, { lock: process.pid, age: 3600000, lines: [said('I will test'), call('npm test'), call('npm test')] }); put('child-1', { type: 'running' }, { kind: 'subagent', of: 'run' })
  put('ask', { type: 'blocked' }, { lock: process.pid }); put('end', { type: 'idle' }, { lines: [call('ls'), said('All **done**')] }); put('gone', { type: 'running' }, { lock: 2 ** 30, age: 60000 }); put('reused', { type: 'running' }, { lock: process.pid + 0, age: 60000 })
  put('bad', { type: 'failed', message: 'usage limit reached' }); put('old', { type: 'idle' }, { age: 90000000 }); put('away', { type: 'archived' })
  const read = mistralReader(home, { root, starts: async () => new Map() }), r = await read(), get = (id) => r.items.find((x) => x.id === id)
  assert.deepEqual(Object.fromEntries(r.items.map((x) => [x.id, x.state])), { run: 'working', ask: 'needs you', end: 'done', gone: 'stalled', reused: 'working', bad: 'out of usage' })
  assert.deepEqual([get('run').now, get('run').repeats, get('run').last, get('run').title], ['npm test', 2, 'I will test', 'do run']); assert.ok(now - get('run').at < 5000) // its helper is at work
  assert.equal(get('end').last, 'All done'); assert.deepEqual(r.problems, [])
  appendFileSync(join(root, 'unified/run/journal/01.jsonl'), `${JSON.stringify(call('npm test'))}\n`); assert.equal((await read()).items.find((x) => x.id === 'run').repeats, 3)
  appendFileSync(join(root, 'unified/run/journal/01.jsonl'), `${JSON.stringify(said('Nearly there'))}\n`); writeFileSync(join(root, 'unified/run/journal/02.jsonl'), `${JSON.stringify(call('ls'))}\n`) // the end of one journal and the start of the next
  const both = (await read()).items.find((x) => x.id === 'run'); assert.deepEqual([both.last, both.now, both.repeats], ['Nearly there', 'ls', 1])
  put('long', { type: 'running' }, { lock: process.pid, age: 90000000 }); put('child-2', { type: 'running' }, { kind: 'subagent', of: 'long' }); assert.equal((await read()).items.find((x) => x.id === 'long').state, 'working')
  const later = mistralReader(home, { root, starts: async (p) => new Map(p.map((x) => [x, now + 9e5])) }); assert.equal((await later()).items.find((x) => x.id === 'reused').state, 'stalled') // the number belongs to another program now
})
