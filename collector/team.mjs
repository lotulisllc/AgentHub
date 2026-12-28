// Teamwork: chats that hand out work to other agents. What a project allows is kept in ~/.swarm/team.json on the
// computer it is on; a project that is not in it allows nothing. The tools that chats use for it are in mcp.mjs.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WAS, dataDir } from './names.mjs'
import { claudeFile, codexDir, run } from './util.mjs'

export const MAY = ['read', 'edit'] // what handed-out work may do: only read, or change files too
const file = (home) => join(dataDir(home), 'team.json')
const readTeam = (home) => {
  let text; try { text = readFileSync(file(home), 'utf8') } catch (e) { if (e.code === 'ENOENT') return {}; throw e }
  const p = JSON.parse(text)?.projects
  return p && typeof p === 'object' ? Object.fromEntries(Object.entries(p).filter(([, v]) => MAY.includes(v))) : {}
}
const writeTeam = (home, projects) => { const f = file(home); mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(`${f}.new`, `${JSON.stringify({ projects }, null, 2)}\n`, { mode: 0o600 }); renameSync(`${f}.new`, f) }
/** 'read', 'edit' or null for a project, by the path of its main folder. */
export const mayIn = (home, path) => { const t = readTeam(home); return Object.hasOwn(t, path) ? t[path] : null }
export function setTeam(home, path, may) {
  if (may !== 'off' && !MAY.includes(may)) throw new Error('Choose what may be handed out')
  const { [path]: was, ...rest } = readTeam(home); writeTeam(home, may === 'off' ? rest : { ...rest, [path]: may })
}
export const nothingAllowed = (home) => writeTeam(home, {})

// How the tools get into Claude's and Codex's own chats: each has a command that adds a tool server to its settings.
const NAME = 'swarm', server = join(dirname(fileURLToPath(import.meta.url)), 'mcp.mjs')
export const LINKED = ['Claude', 'Codex'] // the ones that say which chat a request comes from
/** Node by a name that stays when Node is updated. */
export function node() {
  const now = realpathSync(process.execPath)
  return ['/usr/local/bin/node', '/opt/homebrew/bin/node', '/usr/bin/node'].find((p) => { try { return realpathSync(p) === now } catch { return false } }) || process.execPath
}
const settingsOf = { Claude: claudeFile, Codex: (home) => join(codexDir(home), 'config.toml') }
/** 'on', 'old' (another copy of Swarm, one that has moved, or one from before its new name) or 'off'. */
export const linkOf = (home, agent, at = server) => { const now = named(home, agent, NAME, at); return now === 'on' || now === 'old' ? now : ['on', 'old'].includes(named(home, agent, WAS, at)) ? 'old' : 'off' }
function named(home, agent, name, at) {
  let text; try { text = readFileSync(settingsOf[agent](home), 'utf8') } catch (e) { if (e.code === 'ENOENT') return 'off'; throw e }
  let mine
  if (agent === 'Claude') { const s = JSON.parse(text)?.mcpServers?.[name]; if (!s) return 'off'; mine = [s.command, ...(Array.isArray(s.args) ? s.args : [])] } else {
    const key = `(?:${name}|"${name}"|'${name}')`, block = new RegExp(`^[ \\t]*\\[\\s*mcp_servers\\s*\\.\\s*${key}\\s*\\][ \\t]*(?:#.*)?$([\\s\\S]*?)(?=^\\s*\\[|(?![\\s\\S]))`, 'm').exec(text)?.[1]
    if (block === undefined) return new RegExp(`^[ \\t]*(?:mcp_servers\\s*\\.\\s*)?${key}\\s*(?:=\\s*\\{|\\.\\s*\\w+\\s*=)|^[ \\t]*mcp_servers\\s*=.*\\b${name}\\b`, 'm').test(text) ? 'other' : 'off' // written in a way that Codex's own command does not write it
    mine = [...block.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|#[^\n]*/g)].filter((m) => m[0][0] !== '#').map((m) => { if (m[2] !== undefined) return m[2]; try { return JSON.parse(`"${m[1]}"`) } catch { return '' } })
  }
  const path = mine.find((x) => typeof x === 'string' && /[\\/]collector[\\/]mcp\.mjs$/.test(x)); if (!path) return 'other' // tools of somebody else, under the same name
  return resolve(path) === resolve(at) && existsSync(at) ? 'on' : 'old'
}
/** Adds the tools to an agent's settings, or takes them out, with that agent's own command. */
export async function link(home, agent, on, command, tell = run) {
  if (!LINKED.includes(agent)) throw new Error(`${agent} cannot be connected`)
  if (!command) throw new Error(`${agent}'s command was not found on this computer`)
  const scope = agent === 'Claude' ? ['--scope', 'user'] : [], go = (...args) => tell(command[0], [...command.slice(1), 'mcp', ...args], { cwd: home, timeout: 12000 })
  const now = named(home, agent, NAME, server); if (on && (now === 'other' || (now === 'off' && agent === 'Codex' && (await go('get', NAME)).ok))) throw new Error(`${agent} has other tools called "${NAME}", which are not from here. Give those another name first`)
  for (const name of [NAME, WAS]) if (['on', 'old'].includes(named(home, agent, name, server))) { const r = await go('remove', ...scope, name); if (!r.ok) throw new Error(`${agent} did not take the tools out: ${r.err}`) }
  if (!on) return
  const own = ['SWARM_COLLECTOR', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'].flatMap((k) => process.env[k] ? ['--env', `${k}=${resolve(process.env[k])}`] : []) // Codex passes on little of what is set
  const r = await go('add', ...scope, NAME, ...own, '--', node(), server); if (!r.ok) throw new Error(`${agent} did not take the tools: ${r.err}`)
}
/** For the page: { items: what each project allows, links: whether each agent's chats have the tools, problems }. */
export function teamNow(home, projects, agents) {
  const problems = [], links = []; let team = {}
  try { team = readTeam(home) } catch (e) { problems.push(`team.json: ${e.message}`) }
  for (const agent of LINKED) if (Object.hasOwn(agents, agent)) try { links.push({ agent, state: linkOf(home, agent) }) } catch (e) { problems.push(`${agent}'s settings: ${e.code || e.message}`) }
  return { items: projects.map(({ name, path }) => ({ project: name, path, may: Object.hasOwn(team, path) ? team[path] : null })), links, problems }
}
