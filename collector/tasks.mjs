// Tasks started from the hub. Each has a folder, <home>/.agent-hub/tasks/<id>, that only this user can read:
// task.json what was asked for, run.json how it stands, log.jsonl the agent's whole output.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENTS } from './agents/index.mjs'
import { inDesktop, overSsh } from './desktop.mjs'
import { asksPerson, cardText } from './turns.mjs'
import { parse, processStarts, short } from './util.mjs'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, DAY = 86400000, TURNS = 20, SILENT = 60000, win = process.platform === 'win32'
const runs = (p) => { try { accessSync(p, constants.X_OK); return statSync(p).isFile() } catch { return false } }

/** Where each agent's command is: the settings' own, the PATH's, or the one inside the VS Code extension. */
export function findAgents(home, own = {}) {
  const paths = [...(process.env.PATH || process.env.Path || '').split(delimiter), ...(win ? [] : ['/usr/local/bin', '/opt/homebrew/bin', join(home, '.local', 'bin')])].filter(Boolean)
  const ext = join(home, '.vscode', 'extensions'), exe = win ? '.exe' : ''
  const inside = (start, sub) => {
    let names = []; try { names = readdirSync(ext).filter((n) => n.startsWith(start)) } catch { /* no VS Code */ }
    return names.map((n) => join(ext, n)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).flatMap(sub)
  }
  const out = {}
  for (const a of Object.values(AGENTS)) {
    if (own[a.name]) { out[a.name] = [own[a.name]].flat().map(String); continue }
    const found = [...paths.map((p) => join(p, a.command + exe)), ...inside(a.extension, (d) => a.inExtension(d, exe))].find(runs)
    if (found) out[a.name] = [found]
  }
  return out
}
export function taskList(home, { agents = {}, knows = () => false, checkout = (p) => p, limit = 3 } = {}) {
  const root = join(home, '.agent-hub', 'tasks'), cache = new Map()
  const save = (p, o) => { writeFileSync(`${p}.new`, JSON.stringify(o), { mode: 0o600 }); renameSync(`${p}.new`, p) }
  const text = (v) => { if (typeof v !== 'string' || !v.trim()) throw new Error('Write what should be done first'); if (v.length > 50000) throw new Error('That text is too long'); return v }
  /**
   * Runs `f` while no other hub's collector on this computer changes tasks. A lock is never taken from another: breaking
   * one safely cannot be done with files alone, and one is left behind only by a crash or a power cut within these moments.
   */
  async function alone(f) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const lock = join(root, 'lock')
    for (const until = Date.now() + 10000; ;) {
      try { mkdirSync(lock); break } catch (e) { if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e }
      if (Date.now() > until) throw new Error(`Another hub is changing tasks on this computer. Try again. If this stays, delete ${lock}`)
      await new Promise((r) => setTimeout(r, 50))
    }
    const free = () => rmSync(lock, { recursive: true, force: true })
    process.once('exit', free) // the collector may be told to end meanwhile
    try { return await f() } finally { process.removeListener('exit', free); free() }
  }
  /** Ends what a task whose runner went silent may have left running. Only processes proved to be its own are touched. */
  async function endOld(dir) {
    let who; try { who = parse(readFileSync(join(dir, 'who.json'), 'utf8')) } catch (e) { if (e.code === 'ENOENT') return; throw e }
    const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
    for (const p of [who?.runner, who?.agent]) {
      if (!Number.isInteger(p?.pid) || p.pid < 2) continue
      if (alive(p.pid)) {
        const start = (await processStarts([p.pid])).get(p.pid)
        if (!start || !p.start) throw new Error(`Its agent may still be running as process ${p.pid}, which cannot be checked here. End it first`)
        if (Math.abs(start - p.start) > 2000) continue // another program has this number now
      }
      if (!win) try { process.kill(-p.pid, 'SIGKILL') } catch { /* the group is gone */ }
      for (let i = 0; i < 40 && alive(p.pid); i += 1) await new Promise((r) => setTimeout(r, 50))
      if (alive(p.pid)) throw new Error(`Its old process ${p.pid} could not be ended`)
    }
  }
  async function launch(dir, turn) {
    for (const n of ['who.json', 'taken']) rmSync(join(dir, n), { force: true })
    writeFileSync(join(dir, 'beat'), String(Date.now()), { mode: 0o600 })
    const args = [join(dirname(fileURLToPath(import.meta.url)), 'runner.mjs'), dir, turn]
    if (overSsh() && await inDesktop(`local.agent-hub.task.${turn}`, args, { cwd: dir, plist: join(dir, 'job.plist') })) return
    const env = { ...process.env }; delete env.AGENT_HUB_CHILD
    spawn(process.execPath, args, { cwd: dir, env, detached: true, windowsHide: true, stdio: 'ignore' }).on('error', () => {}).unref()
  }
  /** When a task's agent last said anything at all. */
  const heard = (dir) => { try { return Math.floor(statSync(join(dir, 'log.jsonl')).mtimeMs / 10000) * 10000 } catch { return 0 } }
  function read(id, now, always = false) {
    const dir = join(root, id), st = statSync(join(dir, 'run.json')), key = `${st.mtimeMs}:${st.size}`
    if (!always && now - st.mtimeMs > 7 * DAY) { cache.delete(id); return null }
    if (cache.get(id)?.key !== key) {
      const task = parse(readFileSync(join(dir, 'task.json'), 'utf8')), run = parse(readFileSync(join(dir, 'run.json'), 'utf8'))
      if (!task || !Array.isArray(run?.turns)) throw new Error('could not be understood')
      cache.set(id, { key, task, run })
    }
    const { task, run } = cache.get(id), last = run.turns.at(-1)
    let { state, error } = run
    if (state === 'working') { let b = 0; try { b = statSync(join(dir, 'beat')).mtimeMs } catch { /* none */ } if (now - b > SILENT) { state = 'stalled'; error = 'Its runner stopped, for one when the computer restarted. A reply continues it.' } }
    if (state === 'done' && (run.refused?.length || asksPerson(last.answer))) state = 'needs you'
    return { id, agent: task.agent, cwd: task.cwd, mode: task.mode, title: task.title, session: run.session || null, state, error: error || null, now: state === 'working' ? run.now || null : null,
      refused: run.refused || [], last: cardText(last.answer), repeats: state === 'working' ? run.repeats || 0 : 0, turns: run.turns.slice(-6).map((t) => ({ prompt: short(t.prompt, 2000), answer: t.answer || '' })), at: run.endedAt || Math.max(st.mtimeMs, heard(dir)) }
  }
  function list(now = Date.now()) {
    const items = [], problems = []
    let names; try { names = readdirSync(root) } catch (e) { if (e.code === 'ENOENT') return { items, problems }; throw e }
    for (const id of names) {
      if (!ID.test(id)) continue
      try { const t = read(id, now); if (t && now - t.at < (t.state === 'done' || t.state === 'stopped' ? DAY : 7 * DAY)) items.push(t) } catch (e) { problems.push(`Task ${id}: ${e.code || e.message}`) }
    }
    for (const id of cache.keys()) if (!names.includes(id)) cache.delete(id)
    return { items: items.sort((a, b) => b.at - a.at), problems }
  }
  const room = () => { if (list().items.filter((t) => t.state === 'working').length >= limit) throw new Error(`${limit} tasks are already running on this computer. Wait for one or stop one`) }
  const known = (id) => { if (!ID.test(id || '') || !existsSync(join(root, id, 'task.json'))) throw new Error('That task is not on this computer'); return read(id, Date.now(), true) }
  return {
    list,
    start: ({ id, agent, cwd, mode, prompt, anyway }) => alone(async () => {
      text(prompt)
      if (!ID.test(id || '')) throw new Error('The task has no proper id')
      if (!Object.hasOwn(agents, String(agent))) throw new Error(`${agent} cannot be started on this computer`)
      if (mode !== 'read' && mode !== 'edit') throw new Error('Choose what the agent may do')
      if (typeof cwd !== 'string' || !knows(cwd)) throw new Error('That folder is not one the hub knows on this computer')
      if (!statSync(cwd).isDirectory()) throw new Error('That is not a folder')
      // Looked at here as well, one start at a time: two that began together did not see each other on the board.
      const other = mode === 'edit' && anyway !== 'yes' && list().items.find((t) => t.state === 'working' && t.mode === 'edit' && checkout(t.cwd) === checkout(cwd))
      if (other) throw new Error(`"${other.title}" is changing files in that folder now. Look at the board, then start again if you still want to`)
      room()
      mkdirSync(root, { recursive: true, mode: 0o700 })
      const dir = join(root, id)
      try { mkdirSync(dir, { mode: 0o700 }) } catch (e) { if (e.code === 'EEXIST') throw new Error('That task was already started'); throw e }
      save(join(dir, 'task.json'), { id, agent, cwd, mode, title: short(prompt, 80), command: agents[agent], createdAt: Date.now() })
      const turn = randomUUID()
      save(join(dir, 'run.json'), { state: 'working', turn, session: AGENTS[agent].takesId ? id : null, turns: [{ prompt }], startedAt: Date.now() })
      await launch(dir, turn)
    }),
    reply: ({ id, prompt }) => alone(async () => {
      text(prompt)
      const t = known(id), dir = join(root, id)
      if (t.state === 'working') throw new Error('It is still working. Stop it first, or wait')
      if (!t.session) throw new Error('This task ended before it began, so it cannot go on. Start a new one')
      room()
      const { run, task } = cache.get(id)
      if (t.state === 'stalled') await endOld(dir)
      if (Object.hasOwn(agents, task.agent)) save(join(dir, 'task.json'), { ...task, command: agents[task.agent] }) // the extension may have been updated since
      rmSync(join(dir, 'stop'), { force: true })
      const turn = randomUUID()
      save(join(dir, 'run.json'), { state: 'working', turn, session: run.session, resume: true, turns: [...run.turns, { prompt }].slice(-TURNS), startedAt: Date.now() })
      cache.delete(id); await launch(dir, turn)
    }),
    stop: ({ id }) => alone(async () => {
      const { state } = known(id), dir = join(root, id)
      if (state === 'working') { writeFileSync(join(dir, 'stop'), '', { mode: 0o600 }); return }
      if (state !== 'stalled') throw new Error('It is not working now')
      await endOld(dir); save(join(dir, 'run.json'), { ...cache.get(id).run, state: 'stopped', endedAt: Date.now() })
    }),
  }
}
