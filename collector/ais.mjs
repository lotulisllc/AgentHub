// The agents that a person added to those the hub knows, in ~/.swarm/agents.json on the computer they are on, and the
// models found there. A page can add only a model that was found: which programs may run is decided on the computer itself.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { SERVERS } from './agents/added.mjs'
import { AGENTS, agentOf, can } from './agents/index.mjs'
import { alone } from './util.mjs'
import { dataDir } from './names.mjs'

const file = (home) => join(dataDir(home), 'agents.json'), words = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && !x.includes('\0')), PROMPTS = ['stdin', 'argument', 'file']
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._:+-]{0,39}$/u, MODEL = /^[\w][\w./:@+-]{0,199}$/
const address = (s) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && !u.username && !u.password && !/["'\s\\]/.test(s) } catch { return false } }
/** Why this cannot be an agent, or ''. */
export function wrong(name, how) {
  if (typeof name !== 'string' || !NAME.test(name)) return 'Give it a short name: letters, digits, spaces, and . _ : + -'
  if (/^all$/i.test(name) || Object.keys(AGENTS).some((a) => a.toLowerCase() === name.toLowerCase())) return `"${name}" is already the name of something else`
  if (!how || typeof how !== 'object') return 'Say how it is started'
  if (how.model !== undefined) return typeof how.model !== 'string' || !MODEL.test(how.model) ? 'That is not the name of a model' : Object.hasOwn(SERVERS, how.server) || address(how.server) ? '' : 'Say where the model runs: ollama, lmstudio, or an address like http://127.0.0.1:8080/v1'
  if (!words(how.command) || !how.command[0]) return 'Say which command starts it'
  if (how.prompt !== undefined && !PROMPTS.includes(how.prompt)) return 'The task goes in as: stdin, argument or file'
  if ([how.read, how.edit].some((v) => v !== undefined && !words(v)) || !(how.read || how.edit)) return 'Say what it is given to only read, to change files, or both'
  return ''
}
/** { name: how } of what was added here. What is not right is left out, and named in `problems`. */
export function readAdded(home, problems = []) {
  let o; try { o = JSON.parse(readFileSync(file(home), 'utf8'))?.agents } catch (e) { if (e.code !== 'ENOENT') problems.push(`agents.json: ${e.message}`); return {} }
  return Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([n, how]) => { const w = wrong(n, how); if (w) problems.push(`${n}: ${w}`); return !w }))
}
/** Changes the list while no other program does. */
const save = (home, change) => alone(join(dataDir(home), 'agents.lock'), 'Another program is changing the list of AIs', () => {
  const f = file(home); let o = {}; try { o = JSON.parse(readFileSync(f, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw new Error(`${f} could not be read: ${e.message}`) }
  mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(`${f}.new`, `${JSON.stringify({ ...o, agents: change({ ...o.agents }) }, null, 2)}\n`, { mode: 0o600 }); renameSync(`${f}.new`, f)
})
export async function addAI(home, name, how) {
  const w = wrong(name, how); if (w) throw new Error(w)
  if (how.command && /[\\/]/.test(how.command[0]) && !isAbsolute(how.command[0])) how = { ...how, command: [resolve(how.command[0]), ...how.command.slice(1)] } // from wherever the hub is started
  await save(home, (all) => { if (Object.keys(all).some((n) => n.toLowerCase() === name.toLowerCase())) throw new Error(`"${name}" was already added. Take it out first`); return { ...all, [name]: how } })
}
export const removeAI = (home, name) => save(home, (all) => { if (!Object.hasOwn(all, name)) throw new Error(`"${name}" was not added here`); const { [name]: _, ...rest } = all; return rest })
/** What each agent is started with: the standard ones that were found, and the added ones. `find` gives a program's place by its name. */
export function withAdded(home, found, find) {
  const out = { ...found }
  for (const [name, how] of Object.entries(readAdded(home))) {
    if (how.model) { if (found.Codex) out[name] = found.Codex } else { const at = find(how.command[0]); if (at) out[name] = [at, ...how.command.slice(1)] }
  }
  return out
}
/** Whether what `name` is started with still belongs to how it was added. The commands are looked up now and then, the list is read each time. */
export function sameWay(agents, name, how) {
  const command = agents[name]; if (!how) return true
  if (!how.command) return JSON.stringify(command) === JSON.stringify(agents.Codex) // a model works through Codex
  const bare = (p) => p.split(/[\\/]/).pop().replace(/\.exe$/i, ''), [first, ...rest] = how.command
  return (command[0] === first || (!/[\\/]/.test(first) && bare(command[0]) === bare(first))) && JSON.stringify(command.slice(1)) === JSON.stringify(rest)
}
/** The programs that were added, as [name, command]. */
export const addedPrograms = (home) => Object.entries(readAdded(home)).filter(([, how]) => how.command).map(([name, how]) => [name, how.command])
const FROM = { ollama: () => 'http://127.0.0.1:11434/api/tags', lmstudio: () => 'http://127.0.0.1:1234/v1/models' }
/** The models that Ollama and LM Studio have on this computer: [{ server, model }]. Only this computer is asked. */
export async function modelsHere(get = fetch) {
  const all = await Promise.all(Object.keys(SERVERS).map(async (server) => {
    try {
      const r = await get(FROM[server](), { signal: AbortSignal.timeout(2000), redirect: 'error' }), o = await r.json()
      return (server === 'ollama' ? o.models : o.data).map((m) => String((server === 'ollama' ? m.model || m.name : m.id) || '')).filter((m) => MODEL.test(m) && !/embed|rerank|whisper/i.test(m)).slice(0, 50).map((model) => ({ server, model }))
    } catch { return [] }
  }))
  return all.flat()
}
/** For the page: { items: [{ name, kind, state, reads, writes, edits, detail, install }], models: those that can be added, problems }. */
export function aisNow(home, agents, models) {
  const problems = [], own = readAdded(home, problems)
  const items = [...Object.values(AGENTS).map((a) => ({ name: a.name, kind: 'standard', state: agents[a.name] ? 'ready' : 'missing', ...caps(a), detail: a.command, install: a.install || null })),
    ...Object.entries(own).map(([name, how]) => ({ name, kind: how.model ? 'model' : 'program', state: agents[name] ? 'ready' : 'missing', ...caps(agentOf(name, how)), detail: how.model ? `${how.model}, ${SERVERS[how.server] || how.server}` : how.command[0].split(/[\\/]/).pop(), install: null }))]
  return { items, models: models.filter((m) => !Object.values(own).some((h) => h.model === m.model && h.server === m.server)), problems }
}
const caps = (a) => ({ reads: can(a).read, writes: can(a).edit, edits: a.edits || null })
