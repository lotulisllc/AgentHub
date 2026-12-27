// Teamwork: chats that hand out work to other agents. What a project allows is kept in ~/.agent-hub/team.json on the
// computer it is on; a project that is not in it allows nothing. The tools that chats use for it are in mcp.mjs.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeFile, codexDir, run } from './util.mjs'

export const MAY = ['read', 'edit'] // what handed-out work may do: only read, or change files too
const file = (home) => join(home, '.agent-hub', 'team.json')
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
const NAME = 'agent-hub', server = join(dirname(fileURLToPath(import.meta.url)), 'mcp.mjs')
export const LINKED = ['Claude', 'Codex'] // the ones that say which chat a request comes from
/** Node by a name that stays when Node is updated. */
function node() {
  const now = realpathSync(process.execPath)
  return ['/usr/local/bin/node', '/opt/homebrew/bin/node', '/usr/bin/node'].find((p) => { try { return realpathSync(p) === now } catch { return false } }) || process.execPath
}
const settingsOf = { Claude: claudeFile, Codex: (home) => join(codexDir(home), 'config.toml') }
/** 'on', 'old' (another copy of Agent Hub, or one that has moved) or 'off'. */
export function linkOf(home, agent, at = server) {
  let text; try { text = readFileSync(settingsOf[agent](home), 'utf8') } catch (e) { if (e.code === 'ENOENT') return 'off'; throw e }
  let mine
  if (agent === 'Claude') { const s = JSON.parse(text)?.mcpServers?.[NAME]; if (!s) return 'off'; mine = [s.command, ...(Array.isArray(s.args) ? s.args : [])] } else {
    const block = /^\[mcp_servers\.(?:agent-hub|"agent-hub")\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(text)?.[1]; if (block === undefined) return 'off'
    mine = [...block.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => { if (m[2] !== undefined) return m[2]; try { return JSON.parse(`"${m[1]}"`) } catch { return '' } })
  }
  return mine.some((x) => typeof x === 'string' && x && resolve(x) === resolve(at)) && existsSync(at) ? 'on' : 'old'
}
/** Adds the tools to an agent's settings, or takes them out, with that agent's own command. */
export async function link(home, agent, on, command, tell = run) {
  if (!LINKED.includes(agent)) throw new Error(`${agent} cannot be connected`)
  if (!command) throw new Error(`${agent}'s command was not found on this computer`)
  const scope = agent === 'Claude' ? ['--scope', 'user'] : [], go = (...args) => tell(command[0], [...command.slice(1), 'mcp', ...args], { cwd: home, timeout: 12000 })
  if (linkOf(home, agent) !== 'off') { const r = await go('remove', ...scope, NAME); if (!r.ok) throw new Error(`${agent} did not take the tools out: ${r.err}`) }
  if (!on) return
  const own = ['AGENT_HUB_COLLECTOR', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'].flatMap((k) => process.env[k] ? ['--env', `${k}=${resolve(process.env[k])}`] : []) // Codex passes on little of what is set
  const r = await go('add', ...scope, NAME, ...own, '--', node(), server); if (!r.ok) throw new Error(`${agent} did not take the tools: ${r.err}`)
}
/** For the page: { items: what each project allows, links: whether each agent's chats have the tools, problems }. */
export function teamNow(home, projects, agents) {
  const problems = [], links = []; let team = {}
  try { team = readTeam(home) } catch (e) { problems.push(`team.json: ${e.message}`) }
  for (const agent of LINKED) if (Object.hasOwn(agents, agent)) try { links.push({ agent, state: linkOf(home, agent) }) } catch (e) { problems.push(`${agent}'s settings: ${e.code || e.message}`) }
  return { items: projects.map(({ name, path }) => ({ project: name, path, may: Object.hasOwn(team, path) ? team[path] : null })), links, problems }
}
