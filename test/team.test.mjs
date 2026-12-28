// Chats that hand out work: the real tool server, spoken to as Claude and Codex do, with made-up agents.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { TOOLS, chatOf, team, terminals } from '../collector/mcp.mjs'
import { addNote, saveNotes } from '../collector/notes.mjs'
import { claude } from '../collector/sources/claude.mjs'
import { codexReader } from '../collector/sources/codex.mjs'
import { taskList } from '../collector/tasks.mjs'
import { link, linkOf, mayIn, nothingAllowed, setTeam, teamNow } from '../collector/team.mjs'
import { cards, writers } from '../hub/cards.mjs'
import { checked } from '../hub/check.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms)), win = process.platform === 'win32', path = (n) => fileURLToPath(new URL(n, import.meta.url)), ME = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222'
process.env.HOME = process.env.USERPROFILE = realpathSync.native(mkdtempSync(join(tmpdir(), 'agent-hub-home-'))); test.after(() => rmSync(homedir(), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })) // the lock for notes is in the home folder
delete process.env.CODEX_HOME; delete process.env.CLAUDE_CONFIG_DIR
const FAKE = `let p='';process.stdin.on('data',d=>p+=d).on('end',()=>{const say=o=>console.log(JSON.stringify(o)),codex=process.argv.includes('exec'),slow=/SLOW/.test(p),out='told '+(process.env.CLAUDE_PROJECT_DIR||'nothing')+': '+p+' Shall I go on?';
if(codex)say({type:'thread.started',thread_id:'thread-of-'+process.pid});if(slow&&!codex)say({type:'assistant',message:{content:[{type:'text',text:'begun'}]}});
if(slow){setInterval(()=>{},1000);return}
if(codex){say({type:'item.completed',item:{type:'agent_message',text:out}});say({type:'turn.completed'})}else say({type:'result',is_error:false,result:out})})`
/** A home with one project and a second worktree of it, and `chat(client, env)`: a chat that has the tools. */
function setup(t, more = {}) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'agent-hub-'))), repo = join(home, 'cake'), tree = join(home, 'cake-new'), fake = join(home, 'fake.cjs'), cfg = join(home, 'c.json'); mkdirSync(repo)
  const g = (...x) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...x], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); g('init', '-q', '-b', 'main'); writeFileSync(join(repo, 'a'), '1'); g('add', '.'); g('commit', '-q', '-m', 'x'); g('worktree', 'add', '-q', '-b', 'new', tree)
  const main = /^worktree (.+)$/m.exec(g('worktree', 'list', '--porcelain'))[1], agents = { Claude: [process.execPath, fake], Codex: [process.execPath, fake] } // as git writes it
  writeFileSync(fake, FAKE); const settings = (o = {}) => writeFileSync(cfg, JSON.stringify({ allowStart: true, agents, ...more, ...o })); settings()
  const list = taskList(home, { agents, knows: () => true }), open = []
  t.after(async () => { for (const c of open) { c.stdin.end(); await c.gone } await list.halt(() => {}); for (let i = 0; i < 200 && list.list().items.some((x) => x.state === 'working'); i += 1) await wait(50); await wait(win ? 1000 : 150); rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
  async function chat(client, { id = ME, meta, at = repo } = {}) {
    const env = { ...process.env, HOME: home, USERPROFILE: home, AGENT_HUB_COLLECTOR: cfg, CLAUDE_PROJECT_DIR: at, VIBE_HOME: join(home, 'vibe') }; delete env.CLAUDE_CODE_SESSION_ID; if (client === 'claude-code' && id) env.CLAUDE_CODE_SESSION_ID = id
    const c = spawn(process.execPath, [path('../collector/mcp.mjs')], { cwd: at, env, stdio: ['pipe', 'pipe', 'inherit'] }), waits = new Map(); let n = 0; c.gone = new Promise((r) => c.on('exit', r)); open.push(c)
    createInterface({ input: c.stdout }).on('line', (l) => { const m = JSON.parse(l); assert.equal(m.jsonrpc, '2.0'); waits.get(m.id)?.(m) })
    const ask = (method, params) => new Promise((r) => { n += 1; waits.set(n, r); c.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`) })
    assert.equal((await ask('server/discover', {})).error.code, -32601); const hello = (await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: client } })).result; assert.equal(hello.protocolVersion, '2025-06-18'); c.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\nnonsense\n')
    const use = async (name, args, m = meta ?? (client.startsWith('codex') ? { ...(id ? { threadId: id } : {}), 'x-codex-turn-metadata': { workspaces: { [at]: {} } } } : undefined)) => { const { result } = await ask('tools/call', { name, arguments: args, ...(m ? { _meta: m } : {}) }); return { bad: !!result.isError, text: result.content[0].text } }
    return Object.assign(use, { ask, child: c })
  }
  return { home, repo, tree, main, chat, list, settings, allow: (may) => setTeam(home, main, may) }
}
const idIn = (r) => { assert.equal(r.bad, false, r.text); return /Its id is ([\w-]{36})/.exec(r.text)[1] }
test('nothing is handed out, seen or noted where the person did not allow it', async (t) => {
  const s = setup(t), c = await s.chat('claude-code'); assert.deepEqual((await c.ask('tools/list')).result.tools.map((x) => x.name), TOOLS.map((x) => x.name)); await saveNotes(s.repo, '', '')
  for (const [n, a] of [['who_is_working', {}], ['hand_out_work', { work: 'x' }], ['read_notes', {}], ['add_note', { text: 'x', about: 'rule' }]]) { const r = await c(n, { folder: s.repo, ...a }); assert.equal(r.bad, true); assert.match(r.text, /Teamwork is off/) }
  for (const [folder, why] of [[s.home, /not in a git project/], ['cake', /full path/], [join(s.home, 'gone'), /not there/], [undefined, /full path/]]) assert.match((await c('who_is_working', { folder })).text, why)
  s.allow('edit'); s.settings({ allowStart: false }); assert.match((await c('hand_out_work', { folder: s.repo, work: 'x' })).text, /Starting tasks is off/); assert.equal(s.list.list().items.length, 0); assert.match((await c('nonsense', {})).text, /no such tool/)
})
test('a chat hands out work, gets the answer, asks for more, and the board shows all of it', async (t) => {
  const s = setup(t); s.allow('read'); const c = await s.chat('claude-code'), id = idIn(await c('hand_out_work', { folder: join(s.repo), work: 'count the cakes' }))
  const a = await c('get_answer', { folder: s.tree, id }); assert.equal(a.bad, false); assert.match(a.text, /^Codex: done\n\ntold nothing: Claude, another coding agent[\s\S]*count the cakes[\s\S]*can only read/, 'another agent, told who asks, and not a part of the chat')
  const x = s.list.list().items[0]; assert.deepEqual([x.state, x.mode, x.title, x.turns[0].prompt, x.from], ['done', 'read', 'count the cakes', 'count the cakes', { kind: 'asked', source: 'claude', id: ME, agent: 'Claude', title: '', group: null }], 'a question at its end is for the chat, not for the person')
  assert.match((await c('hand_out_work', { folder: s.repo, work: 'y', may_change_files: true })).text, /may only read/); assert.equal(idIn(await c('hand_out_work', { folder: s.repo, work: 'and the pies', go_on_with: id })), id); assert.match((await c('get_answer', { folder: s.repo, id })).text, /and the pies/); assert.equal(s.list.list().items[0].turns.length, 2)
  s.allow('edit'); const e = idIn(await c('hand_out_work', { folder: s.tree, work: 'bake', agent: 'Claude', may_change_files: true })); assert.match((await c('get_answer', { folder: s.repo, id: e })).text, /^Claude: done[\s\S]*may change files/)
  const tasks = checked({ type: 'data', source: 'tasks', data: structuredClone(s.list.list()) }).data; assert.ok(tasks); const mine = { id: ME, agent: 'Claude', title: 'my chat', cwd: s.repo, state: 'idle', at: Date.now() }
  const all = cards([{ id: 'm', name: 'M', online: true, reads: [], sources: { tasks: { fresh: true, data: tasks }, claude: { fresh: true, data: { items: [mine] } } } }]); assert.match(all.find((k) => k.task?.id === id).subs[0], /handed out by Claude/); assert.equal(all.find((k) => k.task?.id === id).away, null); assert.match(all.find((k) => k.title === 'my chat').subs.join(), /Handed to Codex: done/)
})
test('work that was handed out or started here hands out none, and a caller that does not say who it is neither', async (t) => {
  const s = setup(t); s.allow('edit'); const c = await s.chat('claude-code'), id = idIn(await c('hand_out_work', { folder: s.repo, work: 'x', agent: 'Claude' })), cx = idIn(await c('hand_out_work', { folder: s.repo, work: 'x', agent: 'Codex' })); await c('get_answer', { folder: s.repo, id }); await c('get_answer', { folder: s.repo, id: cx })
  const inside = await s.chat('claude-code', { id }), thread = s.list.find(cx).session, codex = await s.chat('codex-mcp-client', { id: thread }); assert.match(thread, /^thread-of/)
  for (const who of [inside, codex]) assert.match((await who('hand_out_work', { folder: s.repo, work: 'more' })).text, /itself started from Agent Hub/)
  for (const [n, o] of [['claude-code', { id: null }], ['codex-mcp-client', { id: null }], ['something-else', {}]]) assert.match((await (await s.chat(n, o))('hand_out_work', { folder: s.repo, work: 'more' })).text, /does not say which chat/)
  const reader = await s.chat('codex-mcp-client', { meta: { threadId: OTHER, 'x-codex-turn-metadata': { sandbox_mode: 'read-only', workspaces: { [s.repo]: {} } } } }); assert.match((await reader('hand_out_work', { folder: s.repo, work: 'x', may_change_files: true })).text, /This chat can only read/); assert.match((await reader('add_note', { folder: s.repo, text: 'x', about: 'rule' })).text, /can only read/)
  assert.match((await reader('hand_out_work', { folder: s.repo, work: 'x', go_on_with: id })).text, /can only read|did not hand out/); assert.match((await reader('stop_work', { folder: s.repo, id })).text, /did not hand out/); assert.equal(s.list.list().items.length, 2)
})
test('an AI in a terminal counts: chats see it, and no work that changes files starts beside it', { skip: win }, async (t) => {
  const s = setup(t); s.allow('edit'); let cpu = 5; const none = async () => ({ items: [] }), seen = terminals(s.home, { wait: 5, ps: async () => [{ pid: 70, parent: 1, age: 500, cpu: cpu += 2, line: '/b/grok' }], look: async () => new Map([[70, { cwd: s.repo, files: [] }]]) })
  const here = team(s.home, { allowStart: true }, { agents: { Claude: ['none'] }, readers: [none, none, none, seen] }), chat = { source: 'claude', agent: 'Claude', id: OTHER, reads: false, at: [s.repo] }; assert.match(await here('who_is_working', { folder: s.repo }, chat), /- Grok, working: Grok in /); await assert.rejects(here('hand_out_work', { folder: s.repo, work: 'x', agent: 'Claude', may_change_files: true }, chat), /^Error: Grok .* may change files there/)
})
test('waiting ends in time, work can be stopped by its own chat, and all at once by the person', async (t) => {
  const s = setup(t); s.allow('edit'); const c = await s.chat('claude-code'), id = idIn(await c('hand_out_work', { folder: s.repo, work: 'SLOW one', may_change_files: true }))
  assert.match((await c('hand_out_work', { folder: s.repo, work: 'x', may_change_files: true })).text, /is changing files in that folder now/); const two = idIn(await c('hand_out_work', { folder: s.tree, work: 'SLOW two', may_change_files: true }))
  const here = team(s.home, { allowStart: true }, { agents: {}, readers: [], waits: 100 }), chat = { source: 'codex', agent: 'Codex', id: OTHER, reads: false, at: [s.repo] }; assert.match(await here('get_answer', { folder: s.repo, id }, chat), /still working[\s\S]*again/); const who = await here('who_is_working', { folder: s.repo }, chat); assert.match(who, /SLOW one[\s\S]*may change files, id /); assert.match(who, /SLOW two|SLOW one/)
  assert.match((await c('stop_work', { folder: s.repo, id })).text, /being stopped/); assert.match((await c('get_answer', { folder: s.repo, id })).text, /^Codex: stopped/)
  await s.list.halt(() => nothingAllowed(s.home)); assert.equal(mayIn(s.home, s.main), null); assert.match((await c('hand_out_work', { folder: s.repo, work: 'x' })).text, /Teamwork is off/); for (let i = 0; i < 200 && s.list.find(two).state === 'working'; i += 1) await wait(50); assert.equal(s.list.find(two).state, 'stopped')
})
test('a chat works only in the project it is open in, and a project inside it keeps its own permission', async (t) => {
  const s = setup(t), inner = join(s.repo, 'inner'), g = (...x) => execFileSync('git', ['-C', inner, ...x], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); mkdirSync(inner); g('init', '-q'); const innerMain = /^worktree (.+)$/m.exec(g('worktree', 'list', '--porcelain'))[1]; s.allow('read'); setTeam(s.home, innerMain, 'read')
  const other = join(s.home, 'other'); mkdirSync(other); for (const n of ['claude-code', 'codex-mcp-client', 'something-else']) for (const tool of ['hand_out_work', 'read_notes', 'who_is_working']) assert.match((await (await s.chat(n, { at: other }))(tool, { folder: s.repo, work: 'x' })).text, /not in that project/)
  for (const at of [s.home, s.tree]) assert.equal((await (await s.chat('claude-code', { at }))('who_is_working', { folder: s.repo })).bad, false, 'a folder that holds it, or a worktree of it')
  const c = await s.chat('claude-code'), id = idIn(await c('hand_out_work', { folder: inner, work: 'the inner one' })); await c('get_answer', { folder: inner, id }); setTeam(s.home, innerMain, 'off')
  assert.match((await c('hand_out_work', { folder: s.repo, work: 'more', go_on_with: id })).text, /no such work in this project/); assert.match((await c('get_answer', { folder: s.repo, id })).text, /no such work/); assert.doesNotMatch((await c('who_is_working', { folder: s.repo })).text, /inner one/)
  assert.deepEqual(chatOf('codex', { 'x-codex-turn-metadata': { workspaces: { relative: {} } } }).at, []); assert.deepEqual(chatOf('claude-code', null, {}, win ? 'C:\\' : '/').at, [])
})
test('what lost its runner is stopped too, and work of last week still hands out none', async (t) => {
  const s = setup(t); s.allow('read'); const c = await s.chat('claude-code'), id = idIn(await c('hand_out_work', { folder: s.repo, work: 'SLOW' })), dir = join(s.home, '.agent-hub', 'tasks', id), who = () => { try { return JSON.parse(readFileSync(join(dir, 'who.json'), 'utf8')) } catch { return {} } }, lives = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
  for (let i = 0; i < 200 && !who().agent?.pid; i += 1) await wait(50); await wait(700); const { runner, agent } = who(); process.kill(runner.pid, 'SIGKILL'); for (let i = 0; i < 100 && lives(runner.pid); i += 1) await wait(50);
  utimesSync(join(dir, 'beat'), 1, 1); assert.equal(s.list.find(id).state, 'stalled')
  if (win) { for (let i = 0; i < 100 && lives(agent.pid); i += 1) await wait(50); assert.equal(lives(agent.pid), false, 'Windows ends an agent together with its runner') } else { assert.equal(lives(agent.pid), true); const one = taskList(s.home, { agents: { Claude: [process.execPath, '-e', ''] }, knows: () => true, limit: 1 }); await assert.rejects(one.start({ id: OTHER, agent: 'Claude', cwd: s.main, mode: 'read', prompt: 'x' }), /1 tasks are already running/) }
  await s.list.halt(() => nothingAllowed(s.home)); assert.equal(s.list.find(id).state, 'stopped'); assert.equal(lives(agent.pid), false)
  s.allow('read'); const cx = idIn(await c('hand_out_work', { folder: s.repo, work: 'x', agent: 'Codex' })); await c('get_answer', { folder: s.repo, id: cx }); const f = join(s.home, '.agent-hub', 'tasks', cx, 'run.json'), old = JSON.parse(readFileSync(f, 'utf8')); writeFileSync(f, JSON.stringify({ ...old, endedAt: Date.now() - 9 * 86400000 })); utimesSync(f, 1, 1); assert.equal(s.list.list().items.some((x) => x.id === cx), false)
  assert.match((await (await s.chat('codex-mcp-client', { id: old.session }))('hand_out_work', { folder: s.repo, work: 'x' })).text, /itself started from Agent Hub/)
})
test('a stop right after the start ends it for good, and a Codex chat waits until a new Codex task has said who it is', async (t) => {
  const s = setup(t); s.allow('read'); const c = await s.chat('claude-code'), id = idIn(await c('hand_out_work', { folder: s.repo, work: 'SLOW', agent: 'Claude' })), dir = join(s.home, '.agent-hub', 'tasks', id); await s.list.stop({ id }); await wait(1500); assert.equal(s.list.find(id).state, 'stopped')
  if (existsSync(join(dir, 'who.json'))) for (const p of Object.values(JSON.parse(readFileSync(join(dir, 'who.json'), 'utf8')))) assert.throws(() => process.kill(p.pid, 0))
  const f = join(dir, 'run.json'), was = JSON.parse(readFileSync(f, 'utf8')); writeFileSync(join(dir, 'task.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')), agent: 'Codex' })); writeFileSync(f, JSON.stringify({ ...was, state: 'working', session: null, endedAt: undefined })); utimesSync(join(dir, 'beat'), new Date(), new Date())
  assert.match((await (await s.chat('codex-mcp-client'))('hand_out_work', { folder: s.repo, work: 'x' })).text, /only just begun/); writeFileSync(f, JSON.stringify(was))
})
test('two chats that add notes at once lose none', async (t) => {
  const s = setup(t); s.allow('read'); await saveNotes(s.repo, '', ''); const all = await Promise.all([1, 2, 3].map(() => s.chat('claude-code'))); await Promise.all(all.flatMap((c, i) => [1, 2, 3, 4].map((n) => c('add_note', { folder: s.repo, text: `note ${i}-${n}`, about: 'rule' }))))
  assert.equal(readFileSync(join(s.repo, 'AGENT-NOTES.md'), 'utf8').match(/note \d-\d/g).length, 12)
})
test('an hour has its limit, and a file that cannot be read allows none', async (t) => {
  const s = setup(t); s.allow('read'); const f = join(s.home, '.agent-hub', 'tasks', 'handed-out.json'), c = await s.chat('claude-code'), now = Date.now(); mkdirSync(join(s.home, '.agent-hub', 'tasks'), { recursive: true })
  writeFileSync(f, JSON.stringify([now - 4000000, ...Array(12).fill(now - 1000)])); assert.match((await c('hand_out_work', { folder: s.repo, work: 'x' })).text, /12 pieces of work in the last hour/); writeFileSync(f, '{'); assert.match((await c('hand_out_work', { folder: s.repo, work: 'x' })).text, /could not be read/)
  writeFileSync(f, JSON.stringify([now - 4000000, now - 1000])); const id = idIn(await c('hand_out_work', { folder: s.repo, work: 'x' })); assert.equal(JSON.parse(readFileSync(f, 'utf8')).length, 2); await c('get_answer', { folder: s.repo, id })
})
test('notes: read by any chat there, and lines go under their heading', async (t) => {
  const s = setup(t); s.allow('read'); const c = await s.chat('codex-mcp-client'); assert.match((await c('read_notes', { folder: s.repo })).text, /no notes yet/); assert.match((await c('add_note', { folder: s.repo, text: 'x', about: 'rule' })).text, /no notes here yet/); assert.equal(existsSync(join(s.repo, 'AGENT-NOTES.md')), false)
  await saveNotes(s.repo, '', ''); assert.equal((await c('add_note', { folder: s.repo, text: 'Butter\n is  off', about: 'decision' })).bad, false); await c('add_note', { folder: s.repo, text: 'Sugar too', about: 'decision' }); await c('add_note', { folder: s.repo, text: 'the pies', about: 'left' })
  const now = readFileSync(join(s.repo, 'AGENT-NOTES.md'), 'utf8'); assert.match(now, /## Decisions\n\n- \d{4}-\d\d-\d\d: Butter is off \(Codex\)\n- \d{4}-\d\d-\d\d: Sugar too \(Codex\)\n\n## Rules\n/); assert.match(now, /## What is left\n\n- .*the pies \(Codex\)\n$/); assert.match((await c('read_notes', { folder: s.tree })).text, /Butter is off/)
  await assert.rejects(addNote(s.repo, 'x'.repeat(501), 'rule', 'A'), /one short line/); await assert.rejects(addNote(s.repo, 'x', 'toString', 'A'), /what kind/); await Promise.all([1, 2, 3].map((n) => addNote(s.repo, `n${n}`, 'rule', 'A'))); assert.match(readFileSync(join(s.repo, 'AGENT-NOTES.md'), 'utf8'), /n1 \(A\)\n.*n2 \(A\)\n.*n3 \(A\)\n\n## Known/)
  writeFileSync(join(s.repo, 'AGENT-NOTES.md'), 'one\r\ntwo\r\n'); await addNote(s.repo, 'three', 'rule', 'A'); assert.match(readFileSync(join(s.repo, 'AGENT-NOTES.md'), 'utf8'), /^one\r\ntwo\r\n- .*three \(A\)\r\n$/)
})
test('the tools go into each agent\'s settings by its own command, and out again', async (t) => {
  const s = setup(t), said = [], tell = async (cmd, args) => { said.push(args.join(' ')); return { ok: true, err: '' } }, mcp = path('../collector/mcp.mjs'); assert.equal(linkOf(s.home, 'Claude'), 'off'); assert.equal(linkOf(s.home, 'Codex'), 'off')
  await link(s.home, 'Claude', true, ['claude'], tell); await link(s.home, 'Codex', true, ['codex'], tell); assert.match(said[0], /^mcp add --scope user agent-hub .*-- \S.*mcp\.mjs$/); assert.match(said[1], /^mcp add agent-hub .*mcp\.mjs$/); assert.equal(said.length, 2)
  writeFileSync(join(s.home, '.claude.json'), JSON.stringify({ mcpServers: { 'agent-hub': { command: 'node', args: [mcp] } } })); mkdirSync(join(s.home, '.codex')); const toml = (p) => writeFileSync(join(s.home, '.codex', 'config.toml'), `model = "x"\n[mcp_servers.other]\ncommand = "a"\n\n[mcp_servers.agent-hub]\ncommand = "node"\nargs = [${JSON.stringify(p)}]\n\n[tools]\nx = 1\n`)
  toml(mcp); assert.deepEqual(teamNow(s.home, [{ name: 'cake', path: s.main }], { Claude: ['x'], Codex: ['x'] }), { items: [{ project: 'cake', path: s.main, may: null }], links: [{ agent: 'Claude', state: 'on' }, { agent: 'Codex', state: 'on' }], problems: [] }); toml('/old/place/mcp.mjs'); assert.equal(linkOf(s.home, 'Codex'), 'old')
  process.env.CODEX_HOME = process.env.CLAUDE_CONFIG_DIR = join(s.home, 'elsewhere'); try { for (const a of ['Claude', 'Codex']) assert.equal(linkOf(s.home, a), 'off'); await link(s.home, 'Codex', true, ['codex'], tell); assert.match(said.at(-1), /--env CLAUDE_CONFIG_DIR=.*elsewhere --env CODEX_HOME=.*elsewhere --/); assert.deepEqual((await claude(s.home)).items, []); mkdirSync(join(s.home, 'elsewhere', 'sessions', '2030', '01', '01'), { recursive: true }); writeFileSync(join(s.home, 'elsewhere', 'sessions', '2030', '01', '01', 'a.jsonl'), `${JSON.stringify({ type: 'session_meta', payload: { id: 'there', cwd: s.repo } })}\n`); assert.equal(codexReader(s.home)().items[0].id, 'there') } finally { delete process.env.CODEX_HOME; delete process.env.CLAUDE_CONFIG_DIR }
  await link(s.home, 'Claude', false, ['claude'], tell); assert.equal(said.at(-1), 'mcp remove --scope user agent-hub'); await assert.rejects(link(s.home, 'Mistral', true, ['x'], tell), /cannot be connected/); await assert.rejects(link(s.home, 'Codex', true, undefined, tell), /not found/); await assert.rejects(link(s.home, 'Codex', true, ['x'], async () => ({ ok: false, err: 'no' })), /did not take/)
  s.allow('edit'); if (!win) assert.equal(statSync(join(s.home, '.agent-hub', 'team.json')).mode & 0o77, 0); assert.ok(checked({ type: 'data', source: 'team', data: teamNow(s.home, [{ name: 'cake', path: s.main }], {}) }).data); assert.throws(() => s.allow('all'), /Choose/); s.allow('off'); assert.equal(mayIn(s.home, s.main), null); writeFileSync(join(s.home, '.agent-hub', 'team.json'), '{'); assert.match(teamNow(s.home, [], {}).problems[0], /team\.json/); assert.throws(() => mayIn(s.home, s.main))
  assert.deepEqual(chatOf('claude-code', null, { CLAUDE_CODE_SESSION_ID: '../../x' }).id, null)
})
test('a chat that waits for work in its own folder is no collision, another one is', () => {
  const job = { id: 't', agent: 'Codex', title: 'T', cwd: '/w', mode: 'edit', session: 'z', state: 'working', refused: [], turns: [], from: { kind: 'asked', id: 'c', agent: 'Claude', title: '' } }, chat = (id) => ({ id, agent: 'Claude', title: id, cwd: '/w', state: 'working', at: Date.now() })
  const m = (...chats) => ({ id: 'm', name: 'M', online: true, reads: [], sources: { tasks: { fresh: true, data: { items: [job] } }, claude: { fresh: true, data: { items: chats } } } }); assert.equal(writers(m(chat('c'))).get('/w').list.length, 1); assert.equal(writers(m(chat('c'), chat('d'))).get('/w').list.length, 2)
})
