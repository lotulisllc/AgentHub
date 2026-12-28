#!/usr/bin/env node
// The tools a chat gets once the person connects it (team.mjs): see who works in this project, hand out work, get the answer,
// and the project's notes. Claude and Codex start this themselves, one for each chat, and speak MCP with it over stdin and
// stdout. It needs no hub: tasks are folders on this computer, and every hub that watches it shows them.
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse as parts, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { NOTES, addNote, notesFor, readNotes } from './notes.mjs'
import { claude } from './sources/claude.mjs'
import { codexReader } from './sources/codex.mjs'
import { git, inside, parseWorktrees } from './sources/git.mjs'
import { mistralReader } from './sources/mistral.mjs'
import { mayIn } from './team.mjs'
import { findAgents, taskList } from './tasks.mjs'
import { agentOf, can } from './agents/index.mjs'
import { addedPrograms, readAdded } from './ais.mjs'
import { processes, terminalReader } from './sources/activity.mjs'
import { short, stopAll } from './util.mjs'

const top = join(dirname(fileURLToPath(import.meta.url)), '..'), KNOWN = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']
const folder = { type: 'string', description: 'The full path of the folder you work in now' }, id = { type: 'string', description: 'The id that hand_out_work gave' }
const tool = (name, title, description, properties, required, annotations) => ({ name, title, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, annotations: { title, openWorldHint: false, ...annotations } })
export const TOOLS = [
  tool('who_is_working', 'See who is working', 'Lists the coding agents at work in this project on this computer, what each is doing, and which agents you can hand work to. Look here before you hand out work or change files that another agent may be changing.', { folder }, ['folder'], { readOnlyHint: true }),
  tool('hand_out_work', 'Hand work to another agent', 'Starts another coding agent on a piece of work in this project, at once, and gives its id. It knows nothing of this chat, so say everything it needs: the goal, the files, what is decided, what done means. Then call get_answer. Use it when the person asks for another agent, or has agreed to it. To ask the same agent something more, give the id of its earlier work as "go_on_with".', {
    folder: { type: 'string', description: 'The full path of the project folder the work is in. Another worktree of the same project is possible' }, work: { type: 'string', description: 'The whole instruction' }, agent: { type: 'string', description: 'Who does it, by a name that who_is_working gives. Without this, another agent than you when there is one' },
    may_change_files: { type: 'boolean', description: 'true: it may change files. Without this it can only read. The project must allow it' }, go_on_with: id }, ['folder', 'work'], { readOnlyHint: false, destructiveHint: true }),
  tool('get_answer', 'Get the answer', 'Waits for work that was handed out and gives its answer. When it says that the work goes on, call it again, or do something else first.', { folder, id }, ['folder', 'id'], { readOnlyHint: true }),
  tool('stop_work', 'Stop handed-out work', 'Stops work that this chat handed out.', { folder, id }, ['folder', 'id'], { readOnlyHint: false, destructiveHint: true }),
  tool('read_notes', 'Read the project\'s notes', `Gives ${NOTES}: what every agent in this project should know. Read it before you begin.`, { folder }, ['folder'], { readOnlyHint: true }),
  tool('add_note', 'Add to the project\'s notes', 'Adds one short line for the next agent, with today\'s date: a decision, a rule, a known problem or what is left. Only what it could not see for itself. Never a key or password.', { folder, text: { type: 'string', description: 'One line' }, about: { type: 'string', enum: ['decision', 'rule', 'problem', 'left'], description: 'What kind of note it is' } }, ['folder', 'text', 'about'], { readOnlyHint: false, destructiveHint: false }),
]
const GUIDE = 'Agent Hub lets you work together with the other coding agents on this computer. The person sees all of it on the Agent Hub page. Hand out work only when the person asked for it or agreed. Check what comes back before you rely on it: another agent can be wrong.'
/** The checkout of a project that a folder is in. */
const treeOf = (p, x) => p.trees.filter((t) => inside(x, t)).sort((a, b) => b.length - a.length)[0]
/** What another agent is told. */
const brief = (by, work, edit) => `${by}, another coding agent, hands you this work from a chat that the person has open in this project:\n\n${work}\n\nNobody can answer questions while you work, so make sensible choices and say which. ${edit ? 'You may change files in this folder. Keep to what was asked.' : 'You can only read: do not try to change anything.'} End with a short report for ${by}: what you ${edit ? 'did, which files you changed, what you checked' : 'found, and where'}, and what is left or unsure.`

/** The tools over a home folder. `chat`: { source, agent, id, at } of the chat that asks: id null when it did not say, at: the folders it is open in. */
/** The AIs in a terminal, from two looks: whether one works is told by the processor time it used between them. */
export function terminals(home, { wait = 3000, ...how } = {}) {
  const tasks = taskList(home), read = terminalReader({ own: () => tasks.running().map((t) => t.pid), more: () => addedPrograms(home), ps: processes, ...how }) // each look is a new one
  return async () => { const one = await read(); if (!one.items.length) return one; await new Promise((r) => setTimeout(r, wait)); return read() }
}
export function team(home, cfg, { agents = findAgents(home, cfg.agents), readers = [() => claude(home), codexReader(home), mistralReader(home), terminals(home)], waits = 50000 } = {}) {
  /** Where a chat is open. Codex names only git projects, so for another folder its own record of the chat is read. */
  const openIn = async (chat) => { if (chat.at?.length || chat.source !== 'codex' || !chat.id) return chat.at || []; try { return (await readers[1]()).items.filter((s) => s.id === chat.id && s.cwd).map((s) => s.cwd) } catch { return [] } }
  /** The project a folder is in, and what the person allows there: { main, trees, at, may }. Only for a chat that is open in it, or in a folder that holds it. */
  async function project(path, chat) {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Give the full path of the folder')
    try { if (!statSync(path).isDirectory()) throw new Error() } catch { throw new Error('That folder is not there') }
    if (cfg.allowStart !== true) throw new Error('Starting tasks is off on this computer. The person can turn it on: "allowStart": true in collector.json in the Agent Hub folder')
    const r = await git(path, ['worktree', 'list', '--porcelain']); if (!r.ok) throw new Error('That folder is not in a git project')
    const trees = parseWorktrees(r.out).map((w) => w.path), at = treeOf({ trees }, path); if (!at) throw new Error('That folder is not in a git project')
    const may = mayIn(home, trees[0]); if (!may) throw new Error('Teamwork is off in this project. Only the person can turn it on, on the Agent Hub page under Teamwork')
    const from = await openIn(chat); if (!from.some((d) => trees.some((t) => inside(d, t) || inside(t, d)))) throw new Error(`This chat is open in ${from.join(' and ') || 'a folder it does not name'}, not in that project. Only a chat that is open in the project, or in a folder that holds it, can use Agent Hub there`)
    return { main: trees[0], trees, at, may }
  }
  /** The agents that can do this: an added one may be only for reading, or not hold to it. */
  const able = (mode) => { const more = readAdded(home); return Object.keys(agents).filter((a) => { const it = agentOf(a, more[a]); return it && can(it)[mode] }) }
  const tasks = (p) => taskList(home, { agents, knows: (x) => p.trees.includes(x), checkout: (x) => treeOf(p, x) || x, limit: Number(cfg.maxTasks) || 3, notes: (cwd, writes) => notesFor(cwd, p.main, writes) })
  /** Those in this project itself. A folder in it can be a git project of its own, which has its own permission. */
  async function within(p, items) {
    const own = new Map(p.trees.map((t) => [t, true]))
    for (const { cwd } of items) if (cwd && !own.has(cwd)) { let is = false; if (p.trees.some((t) => inside(cwd, t))) { const r = await git(cwd, ['worktree', 'list', '--porcelain']); is = !r.ok || parseWorktrees(r.out)[0]?.path === p.main } own.set(cwd, is) }
    return items.filter((s) => own.get(s.cwd))
  }
  const chats = async (p) => (await Promise.all(readers.map(async (read, i) => { try { return (await within(p, (await read()).items)).map((s) => ({ ...s, source: ['claude', 'codex', 'mistral', 'others'][i] })) } catch { return [] } }))).flat()
  const mine = (p, id) => { const t = tasks(p).find(id); if (!t || !p.trees.includes(t.cwd)) throw new Error('There is no such work in this project'); return t } // handed-out work is always in a checkout itself
  const DO = {
    async who_is_working({ folder: path }, chat) {
      const p = await project(path, chat), jobs = await within(p, tasks(p).list().items), own = new Set(jobs.map((t) => t.session)), busy = (await chats(p)).filter((s) => s.id !== chat.id && !own.has(s.id) && (s.state === 'working' || s.state === 'needs you'))
      const line = (s, more) => `- ${s.agent}, ${s.state}: ${short(s.title, 100)} (in ${s.cwd}${more ? `, ${more}` : ''})${s.now ? `. Now: ${short(s.now, 120)}` : ''}`
      const list = [...jobs.filter((t) => t.state === 'working' || (t.from?.kind === 'asked' && t.from.id === chat.id)).map((t) => line(t, `${t.mode === 'edit' ? 'may change files' : 'only reads'}${t.from?.kind === 'asked' ? `, id ${t.id}` : ''}`)), ...busy.map((s) => line(s, 'a chat'))]
      return `${list.length ? `Others in this project:\n${list.join('\n')}` : 'Nobody else is at work in this project.'}\n\nYou can hand work to: ${Object.keys(agents).join(', ') || 'nobody, no agent was found'}. It may ${p.may === 'edit' ? 'change files when you ask for that' : 'only read here'}.`
    },
    async hand_out_work({ folder: path, work, agent, may_change_files: edit = false, go_on_with: earlier }, chat) {
      if (typeof work !== 'string' || !work.trim()) throw new Error('Say what should be done')
      if (work.length > 40000) throw new Error('That text is too long')
      const p = await project(path, chat), list = tasks(p), old = earlier ? mine(p, earlier) : null
      const mode = old ? old.mode : edit === true ? 'edit' : 'read', who = old ? old.agent : Object.keys(agents).find((a) => a.toLowerCase() === String(agent || '').toLowerCase()) || agent || able(mode).find((a) => a !== chat.agent) || able(mode)[0], cwd = old ? old.cwd : p.at
      if (mode === 'edit' && chat.reads) throw new Error('This chat can only read, so it cannot hand out work that changes files')
      if (mode === 'edit') { const other = (await chats(p)).find((s) => s.id !== chat.id && s.state === 'working' && !s.reads && treeOf(p, s.cwd) === treeOf(p, cwd) && !list.list().items.some((t) => t.session === s.id)); if (other) throw new Error(`${other.agent} ("${short(other.title, 80)}") is at work in ${cwd} and may change files there. Wait, or use another worktree`) }
      const task = await list.ask({ id: old ? old.id : randomUUID(), again: !!old, agent: who, cwd, mode, prompt: work.trim(), input: brief(chat.agent, work.trim(), mode === 'edit'), by: chat, allowed: () => cfg.allowStart === true ? mayIn(home, p.main) : null })
      return `${who} has started. Its id is ${task}. It works in ${cwd} and ${mode === 'edit' ? 'may change files there, so leave the files in that folder alone until it has finished' : 'can only read'}. Call get_answer with this id.`
    },
    async get_answer({ folder: path, id: which }, chat, gone = () => false) {
      const until = Date.now() + (chat.source === 'claude' ? waits * 3 : waits), p = await project(path, chat) // finding the project counts too: the chat waits no longer than its own limit
      for (;;) {
        const t = mine(p, which)
        if (t.state !== 'working') return [`${t.agent}: ${t.state}${t.error ? `. ${t.error}` : ''}`, t.refused.length ? `It was not allowed to use: ${t.refused.join(', ')}` : '', t.turns.at(-1)?.answer || 'It gave no answer'].filter(Boolean).join('\n\n')
        if (Date.now() >= until || gone()) return `${t.agent} is still working${t.now ? `. Now: ${short(t.now, 120)}` : ''}. Call get_answer again to go on waiting.`
        await new Promise((r) => setTimeout(r, Math.min(1000, waits)))
      }
    },
    async stop_work({ folder: path, id: which }, chat) {
      const p = await project(path, chat), t = mine(p, which); if (t.from?.kind !== 'asked' || !chat.id || t.from.id !== chat.id) throw new Error('This chat did not hand out that work, so only the person can stop it')
      await tasks(p).stop({ id: t.id }); return 'It is being stopped.'
    },
    async read_notes({ folder: path }, chat) {
      const p = await project(path, chat), here = await readNotes(p.at), main = p.at === p.main ? null : await readNotes(p.main)
      return here || main ? notesFor(p.at, p.main, false) : 'This project has no notes yet. The person can start them on the Agent Hub page under Notes.'
    },
    async add_note({ folder: path, text, about }, chat) {
      const p = await project(path, chat); if (chat.reads) throw new Error('This chat can only read')
      return `Added to ${join(p.at, NOTES)}: ${await addNote(p.at, text, about, chat.agent)}`
    },
  }
  return (name, args, chat, gone) => { if (!Object.hasOwn(DO, name)) throw new Error('There is no such tool'); return DO[name](args && typeof args === 'object' ? args : {}, chat, gone) }
}
/** Which chat a request comes from, and where it is open. Claude says it in the environment, Codex with every request. */
export function chatOf(client, meta, env = process.env, cwd = process.cwd()) {
  const id = (v) => typeof v === 'string' && /^[\w-]{8,80}$/.test(v) ? v : null
  const turn = meta?.['x-codex-turn-metadata'], here = parts(cwd).root === cwd ? [] : [cwd] // a program that was started nowhere in particular
  if (/^claude/i.test(client)) return { source: 'claude', agent: 'Claude', id: id(env.CLAUDE_CODE_SESSION_ID), reads: false, at: isAbsolute(env.CLAUDE_PROJECT_DIR || '') ? [env.CLAUDE_PROJECT_DIR] : here }
  if (/^codex/i.test(client)) return { source: 'codex', agent: 'Codex', id: id(meta?.threadId) || id(turn?.thread_id), reads: turn?.sandbox_mode === 'read-only', at: Object.keys(turn?.workspaces && typeof turn.workspaces === 'object' ? turn.workspaces : {}).filter(isAbsolute) }
  return { source: '', agent: short(client, 40) || 'Another agent', id: null, reads: false, at: here }
}
async function serve() {
  const path = process.env.AGENT_HUB_COLLECTOR || join(top, 'collector.json'), version = JSON.parse(readFileSync(join(top, 'package.json'), 'utf8')).version
  // Read for each request: what the person turns off is off at once, also in chats that are open.
  const settings = () => { try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {} } catch { return {} } }
  const readers = [() => claude(homedir()), codexReader(homedir()), mistralReader(homedir()), terminals(homedir())], doing = new Map(); let client = '', closing = false
  const say = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
  async function take(m) {
    if (m.method === 'notifications/cancelled') { const d = doing.get(m.params?.requestId); if (d) d.gone = true; return }
    if (m.id === undefined || typeof m.method !== 'string') return
    if (m.method === 'initialize') { client = String(m.params?.clientInfo?.name || ''); const v = m.params?.protocolVersion; say({ id: m.id, result: { protocolVersion: KNOWN.includes(v) ? v : KNOWN[2], capabilities: { tools: {} }, serverInfo: { name: 'agent-hub', title: 'Agent Hub', version }, instructions: GUIDE } }); return }
    if (m.method === 'ping') { say({ id: m.id, result: {} }); return }
    if (m.method === 'tools/list') { say({ id: m.id, result: { tools: TOOLS } }); return }
    if (m.method !== 'tools/call') { say({ id: m.id, error: { code: -32601, message: 'Unknown method' } }); return }
    const d = { gone: false }; doing.set(m.id, d)
    let result
    try { result = { content: [{ type: 'text', text: await team(homedir(), settings(), { readers })(m.params?.name, m.params?.arguments, chatOf(client, m.params?._meta), () => d.gone || closing) }] } } catch (e) { result = { isError: true, content: [{ type: 'text', text: short(e.message || e, 600) }] } }
    doing.delete(m.id); if (!d.gone) say({ id: m.id, result })
  }
  const end = async () => { if (closing) return; closing = true; for (const until = Date.now() + 15000; doing.size && Date.now() < until;) await new Promise((r) => setTimeout(r, 50)); await stopAll(); process.exit(0) } // a start that is under way is finished
  process.stdout.on('error', () => process.exit(0)); process.on('SIGTERM', end).on('SIGINT', end).on('SIGHUP', end)
  createInterface({ input: process.stdin }).on('line', (l) => { let m; try { m = JSON.parse(l) } catch { return } if (m && typeof m === 'object') take(m).catch(() => {}) }).on('close', end)
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) serve()
