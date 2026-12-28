// Tasks started from the hub. Each has a folder, <home>/.swarm/tasks/<id>, that only this user can read:
// task.json what was asked for, run.json how it stands, log.jsonl the agent's whole output. A review and a handover are
// tasks too. What an agent is told beyond the person's own words is long, so it has a file of its own, input-<turn>.txt.
import { summed } from './talk.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENTS, agentOf, can } from './agents/index.mjs'
import { readAdded, sameWay, withAdded } from './ais.mjs'
import { handoffBrief, leftOut, reviewBrief, reviewTitle, verdictOf } from './brief.mjs'
import { changesOf, standOf } from './changes.mjs'
import { inDesktop, overSsh } from './desktop.mjs'
import { asksPerson, cardText } from './turns.mjs'
import { alone as locked, outOfUsage, parse, processStarts, short } from './util.mjs'
import { dataDir } from './names.mjs'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, DAY = 86400000, TURNS = 20, SILENT = 60000, win = process.platform === 'win32'
const folder = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p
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
    const found = [...[...paths, ...(a.places?.(home) || [])].map((p) => join(p, a.command + exe)), ...(a.extension ? inside(a.extension, (d) => a.inExtension(d, exe)) : [])].find(runs)
    if (found) out[a.name] = [found]
  }
  return withAdded(home, out, (name) => /[\\/]/.test(name) ? (runs(name) ? name : null) : paths.map((p) => join(p, name + exe)).find(runs))
}
const PER_HOUR = 12 // pieces of work that chats may hand out on one computer, so that agents cannot keep each other going without end
export function taskList(home, { agents = {}, knows = () => false, checkout = (p) => p, limit = 3, chat = () => null, notes = async () => '' } = {}) {
  const root = join(dataDir(home), 'tasks'), cache = new Map()
  const save = (p, o) => { writeFileSync(`${p}.new`, JSON.stringify(o), { mode: 0o600 }); renameSync(`${p}.new`, p) }
  const text = (v) => { if (typeof v !== 'string' || !v.trim()) throw new Error('Write what should be done first'); if (v.length > 50000) throw new Error('That text is too long'); return v }
  /** Runs `f` while no other hub's collector and no chat on this computer changes tasks. */
  const alone = (f) => locked(join(root, 'lock'), 'Another hub is changing tasks on this computer', f)
  /** Ends what a task whose runner went silent may have left running. Only processes proved to be its own are touched. */
  async function endOld(dir) {
    let who; try { who = parse(readFileSync(join(dir, 'who.json'), 'utf8')) } catch (e) { if (e.code === 'ENOENT') return; throw e }
    const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
    for (const p of [who?.runner, who?.agent]) {
      if (!Number.isInteger(p?.pid) || p.pid < 2) continue
      if (alive(p.pid)) {
        const start = (await processStarts([p.pid], true)).get(p.pid)
        if (!start || !p.start) throw new Error(`Its agent may still be running as process ${p.pid}, which cannot be checked here. End it first`)
        if (Math.abs(start - p.start) > 2000) continue // another program has this number now
      }
      if (win) spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f'], { windowsHide: true }); else try { process.kill(-p.pid, 'SIGKILL') } catch { /* the group is gone */ }
      for (let i = 0; i < 40 && alive(p.pid); i += 1) await new Promise((r) => setTimeout(r, 50))
      if (alive(p.pid)) throw new Error(`Its old process ${p.pid} could not be ended`)
    }
  }
  async function launch(dir, turn) {
    for (const n of ['who.json', 'taken']) rmSync(join(dir, n), { force: true })
    writeFileSync(join(dir, 'beat'), String(Date.now()), { mode: 0o600 })
    const args = [join(dirname(fileURLToPath(import.meta.url)), 'runner.mjs'), dir, turn]
    if (overSsh() && await inDesktop(`local.swarm.task.${turn}`, args, { cwd: dir, plist: join(dir, 'job.plist') })) return
    const env = { ...process.env }; delete env.SWARM_CHILD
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
    if (state === 'failed' && outOfUsage(error)) state = 'out of usage'
    const verdict = task.from?.kind === 'review' && state === 'done' ? verdictOf(last.answer) : null
    if (state === 'done' && !verdict && task.from?.kind !== 'asked' && (run.refused?.length || asksPerson(last.answer))) state = 'needs you'
    return { id, agent: task.agent, cwd: task.cwd, mode: task.mode, title: task.title, session: run.session || null, state, error: error || null, now: state === 'working' ? run.now || null : null,
      from: task.from || null, verdict, notes: task.notes === true, started: task.createdAt, refused: run.refused || [], last: cardText(last.answer), repeats: state === 'working' ? run.repeats || 0 : 0, turns: run.turns.slice(-6).map((t) => ({ prompt: short(t.prompt, 2000), answer: t.answer || '' })), at: run.endedAt || Math.max(st.mtimeMs, heard(dir)) }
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
  /** Every task that is still kept, however old: the board leaves out what ended a day ago. */
  const kept = () => { let names; try { names = readdirSync(root).filter((n) => ID.test(n)) } catch (e) { if (e.code === 'ENOENT') return []; throw e } return names.flatMap((id) => { try { return [read(id, Date.now(), true)] } catch { return [] } }) }
  /** Refuses one task too many. An agent whose runner is gone still counts while it runs, unless it is the one to be ended now. */
  async function room(id) {
    let n = 0; for (const t of kept()) if (t.state === 'working' || (t.state === 'stalled' && t.id !== id && await lives(join(root, t.id)))) n += 1
    if (n >= limit) throw new Error(`${limit} tasks are already running on this computer. Wait for one or stop one`)
  }
  const known = (id) => { if (!ID.test(id || '') || !existsSync(join(root, id, 'task.json'))) throw new Error('That task is not on this computer'); return read(id, Date.now(), true) }
  /** Whether anything of a task may still run. When its processes cannot be told from others, it may. */
  async function lives(dir) {
    let who; try { who = parse(readFileSync(join(dir, 'who.json'), 'utf8')) } catch (e) { return e.code !== 'ENOENT' }
    const own = [who?.runner, who?.agent].filter((p) => Number.isInteger(p?.pid) && p.pid > 1), starts = await processStarts(own.filter((p) => { try { process.kill(p.pid, 0); return true } catch (e) { return e.code === 'EPERM' } }).map((p) => p.pid), true)
    return own.some((p) => { try { process.kill(p.pid, 0) } catch (e) { if (e.code !== 'EPERM') return false } const at = starts.get(p.pid); return !at || !p.start || Math.abs(at - p.start) <= 2000 })
  }
  /** Ends a task. The runner does it, unless that is gone: then what it left running is ended here. */
  async function end(id) {
    const { state } = known(id), dir = join(root, id)
    if (state !== 'working' && state !== 'stalled') throw new Error('It is not working now')
    let runner; try { runner = parse(readFileSync(join(dir, 'who.json'), 'utf8'))?.runner?.pid } catch { /* it has only just begun */ }
    const gone = () => { try { process.kill(runner, 0); return false } catch (e) { return e.code === 'ESRCH' } }
    const now = () => parse(readFileSync(join(dir, 'run.json'), 'utf8')), begun = Number.isInteger(runner) && runner > 1
    if (state === 'working' && begun) {
      writeFileSync(join(dir, 'stop'), '', { mode: 0o600 })
      for (let i = 0; i < 60 && !gone(); i += 1) { if (now()?.state !== 'working') { cache.delete(id); return } await new Promise((r) => setTimeout(r, 50)) }
      if (!gone()) return // it is at it: an agent gets five seconds to end by itself
    }
    await endOld(dir)
    // A runner that has not said who it is may still be on its way. It finds that the turn is another one, and leaves.
    const last = now(); if (last?.state === 'working') save(join(dir, 'run.json'), { ...last, state: 'stopped', ...(begun ? {} : { turn: randomUUID() }), endedAt: Date.now() }) // it may have written its end just before it went
    cache.delete(id)
  }
  /** Refuses a second task that may change files in one checkout. Looked at here as well as on the page, one at a time: two that began together did not see each other on the board. */
  async function alonein({ id, mode, cwd, anyway }) {
    if (mode !== 'edit' || anyway === 'yes') return
    const there = kept().filter((t) => t.id !== id && t.mode === 'edit' && checkout(t.cwd) === checkout(cwd))
    for (const t of there) if (t.state === 'stalled' && await lives(join(root, t.id))) throw new Error(`"${t.title}" lost its runner, but its agent may still be changing files in that folder. Stop it first`)
    const other = there.find((t) => t.state === 'working')
    if (other) throw new Error(`"${other.title}" is changing files in that folder now. Look at the board, then start again if you still want to`)
  }
  /** What a task was about, for one that takes it over: also what it was itself told of earlier work. The first and the latest are kept. */
  function story({ task, run }) {
    const all = [...(task.before || []), ...run.turns.flatMap((t, i) => [i === 0 && task.ask ? task.ask : t.prompt, ...(i < run.turns.length - 1 && t.answer ? [`[${task.agent} answered:]\n${t.answer}`] : [])])]
    return all.length > 12 ? [all[0], `[${all.length - 12} between these are left out]`, ...all.slice(-11)] : all
  }
  /** Refuses what may not start here, and gives how it is started: its command, and what was said when it was added. */
  function may({ id, agent, cwd, mode }) {
    if (!ID.test(id || '')) throw new Error('The task has no proper id')
    if (!Object.hasOwn(agents, String(agent))) throw new Error(`${agent} cannot be started on this computer`)
    const how = readAdded(home)[agent], a = agentOf(agent, how); if (!a || !sameWay(agents, agent, how)) throw new Error(`${agent} was added or taken out just now. Try again in a moment`)
    const it = can(a); if (mode === 'read' && !it.read) throw new Error(`${agent} cannot be held to reading only: nothing was given for that when it was added`); if (mode === 'edit' && !it.edit) throw new Error(`${agent} was added for reading only`)
    if (typeof cwd !== 'string' || !knows(cwd)) throw new Error('That folder is not one the hub knows on this computer')
    if (!statSync(cwd).isDirectory()) throw new Error('That is not a folder')
    return { command: agents[agent], how, takesId: a.takesId }
  }
  /** Makes a task and starts its first turn. Only inside `alone`. `input` is what the agent is told when that is more than `prompt`, which the page shows. */
  async function begin({ id, agent, cwd, mode, prompt, anyway, input, title, from, ask, before }) {
    text(prompt); const { command, how, takesId } = may({ id, agent, cwd, mode }) // one look, so that a command never gets another one's words
    if (mode !== 'read' && mode !== 'edit') throw new Error('Choose what the agent may do')
    await alonein({ id, mode, cwd, anyway })
    await room(id)
    const kept = await notes(cwd, mode === 'edit') // the project's notes, for an agent that knows nothing of it yet
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const dir = join(root, id)
    if (existsSync(join(root, 'never', id))) throw new Error('That attempt was given up. Start it again')
    try { mkdirSync(dir, { mode: 0o700 }) } catch (e) { if (e.code === 'EEXIST') throw new Error('That task was already started'); throw e }
    const turn = randomUUID()
    try {
      if (input || kept) writeFileSync(join(dir, `input-${turn}.txt`), [input || prompt, kept].filter(Boolean).join('\n\n'), { mode: 0o600 })
      save(join(dir, 'task.json'), { id, agent, cwd, mode, title: title || short(prompt, 80), from: from || null, ask, before, notes: !!kept, command, how, createdAt: Date.now() })
      save(join(dir, 'run.json'), { state: 'working', turn, session: takesId ? id : null, turns: [{ prompt }], startedAt: Date.now() })
    } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e } // nothing has started: the same task may be tried again
    await launch(dir, turn)
  }
  /** Starts the next turn of a task that stands still. Only inside `alone`. */
  async function goOn({ id, prompt, input, anyway }) {
    text(prompt)
    const t = known(id), dir = join(root, id)
    if (t.state === 'working') throw new Error('It is still working. Stop it first, or wait')
    if (!t.session) throw new Error('This task ended before it began, so it cannot go on. Start a new one')
    await room(id)
    const { run, task } = cache.get(id)
    const how = readAdded(home)[task.agent], here = Object.hasOwn(agents, task.agent)
    if (task.how && ((how && JSON.stringify(how) !== JSON.stringify(task.how)) || (here && !sameWay(agents, task.agent, task.how)))) throw new Error(`${task.agent} was added anew in another way since, so this task cannot go on with it. Start a new one, or hand it over`)
    await alonein({ id, mode: task.mode, cwd: task.cwd, anyway }) // the one that took its work over, for one
    if (t.state === 'stalled') await endOld(dir)
    if (here) save(join(dir, 'task.json'), { ...task, command: agents[task.agent] }) // the extension may have been updated since
    rmSync(join(dir, 'stop'), { force: true })
    const turn = randomUUID()
    const whole = agentOf(task.agent, task.how)?.forgets ? [`This is what was said before in this task:\n\n${[...story({ task, run }), run.turns.at(-1).answer].filter(Boolean).map((x) => x.slice(0, 8000)).join('\n\n')}`, `Now:\n\n${input || prompt}`].join('\n\n') : input
    if (whole) writeFileSync(join(dir, `input-${turn}.txt`), whole, { mode: 0o600 })
    save(join(dir, 'run.json'), { state: 'working', turn, session: run.session, resume: true, turns: [...run.turns, { prompt }].slice(-TURNS), startedAt: Date.now() })
    cache.delete(id); await launch(dir, turn)
  }
  /** Notes that work is handed out, or refuses it when there was much of it lately. Only inside `alone`. */
  function counted(now = Date.now()) {
    const f = join(root, 'handed-out.json'); let at = []
    try { at = JSON.parse(readFileSync(f, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw new Error(`${f} could not be read, so nothing is handed out. Delete it to begin again`) }
    at = (Array.isArray(at) ? at : []).filter((t) => t > now - 3600000 && t <= now)
    if (at.length >= PER_HOUR) throw new Error(`Chats have handed out ${at.length} pieces of work in the last hour, which is the most this computer allows. Ask the person how to go on`)
    return () => save(f, [...at, now])
  }
  const shots = new Map(), taken = new Set() // several reviewers asked together all get the very same changes: group -> { got, ready }; and every group there was
  function captured(cwd, scope, group) {
    if (!ID.test(group || '')) return changesOf(cwd, scope)
    const key = `${group}\n${scope}\n${cwd}`
    if (!shots.has(key)) {
      if (taken.has(key) || list().items.some((t) => t.from?.group === group)) throw new Error('The changes the others looked at are no longer kept. Open the review again')
      for (const [k, s] of shots) if (shots.size >= 8 && s.ready) shots.delete(k)
      if (shots.size >= 8) throw new Error('Too many reviews are being prepared. Try again in a moment')
      const shot = { got: changesOf(cwd, scope), ready: false }; shots.set(key, shot); taken.add(key)
      shot.got.then(() => { shot.ready = true }, () => { shots.delete(key); taken.delete(key) })
    }
    return shots.get(key).got
  }
  return {
    list,
    start: ({ id, agent, cwd, mode, prompt, anyway }) => alone(() => begin({ id, agent, cwd, mode, prompt, anyway })),
    /** Has an agent look at the changes in a checkout. It gets them as text, and may only read. */
    async review({ id, agent, cwd, scope, prompt = '', group }) {
      if (prompt.length > 4000) throw new Error('That text is too long')
      if (scope !== 'uncommitted' && scope !== 'all') throw new Error('Choose what to review')
      may({ id, agent, cwd, mode: 'read' })
      const c = await captured(cwd, scope, group)
      if (!c.files.length) throw new Error(c.left.length ? `Nothing there can be passed on. ${short(leftOut(c), 150)}` : `There is nothing to review: no changes compared with ${c.base}`)
      const shown = [reviewTitle(c), prompt.trim() && `Look most of all at: ${prompt.trim()}`, leftOut(c)].filter(Boolean).join('\n\n')
      await alone(() => begin({ id, agent, cwd, mode: 'read', prompt: shown, input: reviewBrief(c, prompt), title: `Review of ${c.branch} in ${folder(c.top)}`, from: { kind: 'review', id: checkout(cwd), agent: '', title: c.branch, group: ID.test(group || '') ? group : null } }))
    },
    /** Has another agent go on with a task or a chat on this computer. */
    async handoff({ id, agent, mode, prompt, source, from, anyway }) {
      text(prompt)
      const task = source === 'tasks', was = task ? known(from) : await chat(source, from)
      if (!was) throw new Error('That session is no longer on this computer\'s board')
      if (task && was.state === 'working') throw new Error('It is still working. Stop it first, or wait')
      if (!task && was.state === 'working' && mode === 'edit' && anyway !== 'yes') throw new Error(`${was.agent} still counts as working there. Stop it in its own window first, then start again if you still want to`)
      may({ id, agent, cwd: was.cwd, mode })
      const stand = await standOf(was.cwd)
      await alone(async () => {
        if (task) { // it may have changed since: only one that stands still is taken over, and nothing of it stays behind
          const now = known(from), dir = join(root, from)
          if (now.state === 'working') throw new Error('It has begun to work again. Stop it first, or wait')
          Object.assign(was, now, { asked: story(cache.get(from)), last: cache.get(from).run.turns.at(-1).answer, summary: was.agent === 'Claude' && now.session ? summed(home, now.session, now.cwd) : undefined })
          if (now.state === 'stalled') { await room(from); await endOld(dir); save(join(dir, 'run.json'), { ...cache.get(from).run, state: 'stopped', endedAt: Date.now() }); cache.delete(from) }
        }
        const { asked, last, summary } = was, input = handoffBrief(was, stand, prompt)
        await begin({ id, agent, cwd: was.cwd, mode, prompt: `${prompt.trim()}\n\n(It also got what you asked ${was.agent} in "${was.title}", its last answer, and how the project stands.)`, input, title: short(was.title.replace(/^Review of /, 'Fixes after the review of '), 80), from: { kind: 'handoff', source, id: from, agent: was.agent, title: was.title, group: null }, ask: prompt.trim(), before: [...asked, ...(summary ? [`[${was.agent} summed up, when it was compacted:]\n${summary}`] : []), ...(last ? [`[${was.agent} answered:]\n${last}`] : [])].map((x) => x.slice(0, 8000)), anyway })
      })
    },
    reply: ({ id, prompt, anyway }) => alone(() => goOn({ id, prompt, anyway })),
    /** The tasks at work, with the process of each one's agent: [{ source, id, cwd, pid, at }]. */
    running: () => list().items.filter((t) => t.state === 'working').flatMap((t) => { let who; try { who = parse(readFileSync(join(root, t.id, 'who.json'), 'utf8')) } catch { /* it has only just begun */ } return Number.isInteger(who?.agent?.pid) ? [{ source: 'tasks', id: t.id, cwd: t.cwd, pid: who.agent.pid, at: t.at }] : [] }),
    find: (id) => { try { return known(id) } catch { return null } },
    /**
     * Work that a chat hands out. by: { source, agent, id } of that chat. `allowed` gives what the project allows, asked
     * here, where nothing else can change it meanwhile. Work that the hub started hands out none: agents could go on for ever.
     */
    ask: ({ id, again, agent, cwd, mode, prompt, input, by, allowed }) => alone(async () => {
      if (!by.id) throw new Error(`${by.agent} does not say which chat this comes from, so it cannot hand out work`)
      if (existsSync(join(root, by.id)) || kept().some((t) => t.session === by.id)) throw new Error('This work was itself started from Swarm, so it cannot hand out more. Do it yourself, or say in your answer what is left')
      if (by.source === 'codex' && kept().some((t) => t.agent === 'Codex' && t.state === 'working' && !t.session)) throw new Error('A Codex task has only just begun here and has not said yet which chat it is. Try again in a few seconds')
      const may = allowed(); if (!may) throw new Error('Teamwork is off in this project')
      if (mode === 'edit' && may !== 'edit') throw new Error('Work that is handed out in this project may only read. The person can allow more on the Swarm page under Teamwork')
      const note = counted()
      if (again) { const t = known(id); if (t.from?.kind !== 'asked' || t.from.id !== by.id) throw new Error('This chat did not hand out that work'); await goOn({ id, prompt, input }) } else await begin({ id, agent, cwd, mode, prompt, input, from: { kind: 'asked', source: by.source, id: by.id, agent: by.agent, title: '', group: null } })
      note(); return id
    }),
    /** Changes what may be handed out, with no work being handed out at that moment. */
    settle: (f) => alone(async () => f()),
    /** Ends everything that chats handed out, also what lost its runner. `off` forbids more of it first. */
    halt: (off) => alone(async () => {
      off(); const failed = []
      await Promise.all(kept().filter((t) => t.from?.kind === 'asked' && (t.state === 'working' || t.state === 'stalled')).map((t) => end(t.id).catch((e) => failed.push(`"${short(t.title, 40)}": ${e.message}`))))
      if (failed.length) throw new Error(`Nothing more is handed out, but this could not be stopped: ${failed.join('. ')}`)
    }),
    stop: ({ id }) => alone(() => end(id)),
    /** How a task stands that began here, however old. When it did not begin, false, and it never will: a request for it may still be on its way. */
    forget: ({ id }) => alone(() => {
      if (!ID.test(id || '')) throw new Error('The task has no proper id')
      const dir = join(root, id), none = join(root, 'never')
      if (['task.json', 'run.json'].every((f) => existsSync(join(dir, f))) || existsSync(join(dir, 'who.json'))) { const { state, at, error } = read(id, Date.now(), true); return { state, at, error } } // both are there before anything runs
      mkdirSync(none, { recursive: true, mode: 0o700 }); writeFileSync(join(none, id), '', { mode: 0o600 })
      rmSync(dir, { recursive: true, force: true }) // cut off while it was made, so nothing runs in it
      return false
    }),
  }
}
