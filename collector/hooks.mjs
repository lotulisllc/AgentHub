// Puts the Message Board's hook (hook.mjs) into the person's own Claude and Codex settings, and takes it out again. Only when
// the person presses the button. Everything else in those files stays as it is.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inTurn } from './board.mjs'
import { node } from './team.mjs'
import { claudeDir, codexDir } from './util.mjs'

const hook = join(dirname(fileURLToPath(import.meta.url)), 'hook.mjs'), EVENTS = ['SessionStart', 'UserPromptSubmit']
const FILES = { Claude: (home) => join(claudeDir(home), 'settings.json'), Codex: (home) => join(codexDir(home), 'hooks.json') }
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v), text = (path) => { try { return readFileSync(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw e } }
/** The settings, or an error that says to leave them alone. */
function parsed(raw, path) {
  let o; try { o = raw === null || !raw.trim() ? {} : JSON.parse(raw.replace(/^\ufeff/, '')) } catch { throw new Error(`${path} is not plain JSON, so it is left alone`) }
  if (!isMap(o) || !(o.hooks === undefined || (isMap(o.hooks) && EVENTS.every((e) => o.hooks[e] === undefined || Array.isArray(o.hooks[e]))))) throw new Error(`${path} is not in the expected form, so it is left alone`)
  return o
}
/** The hook file a handler starts, when it is this one or that of another copy of Swarm: only a handler of exactly the form that `handler` makes. */
function fileOf(h) {
  const is = (f) => typeof f === 'string' && /[\\/]collector[\\/]hook\.mjs$/.test(f), one = String.raw`'((?:[^']|'\\'')+)'`, c = typeof h?.command === 'string' ? h.command : ''
  const runs = (p) => p === node() || /(^|[\\/])node(js)?(\.exe)?$/i.test(p || ''); if (h?.type !== 'command') return undefined
  if (Array.isArray(h.args)) return h.args.length === 2 && runs(c) && is(h.args[0]) && /^(Claude|Codex)$/.test(h.args[1]) ? h.args[0] : undefined
  const [, exe, file] = new RegExp(`^${one} ${one} (?:Claude|Codex)$`).exec(c)?.map((x) => x.replaceAll("'\\''", "'")) || []
  return runs(exe) && is(file) ? file : undefined
}
function handler(agent, at) {
  const single = (s) => `'${s.replaceAll("'", "'\\''")}'`, plain = [single(node()), single(at), agent].join(' '), o = { type: 'command', command: plain, timeout: 10 }
  if (process.platform !== 'win32') return o
  return agent === 'Claude' ? { ...o, command: node(), args: [at, agent] } : { ...o, commandWindows: `"${node()}" "${at}" ${agent}` } // there is no one shell there
}
/** 'on', 'old' (another copy of Swarm, or only a part of it), 'barred' (the person has switched all hooks off) or 'off'. */
export function hooksOf(home, agent, at = hook) {
  const path = FILES[agent](home), o = parsed(text(path), path), own = EVENTS.map((e) => (o.hooks?.[e] || []).flatMap((g) => Array.isArray(g?.hooks) ? g.hooks : []).map(fileOf).filter(Boolean))
  if (!own.flat().length) return 'off'
  return !own.every((l) => l.length === 1 && resolve(l[0]) === resolve(at)) || !existsSync(at) ? 'old' : o.disableAllHooks === true ? 'barred' : 'on'
}
/** Codex knows a hook it was allowed to run by its place in the file. So a group before others is emptied, not taken out. */
function without(groups, agent) {
  const out = groups.map((g) => Array.isArray(g?.hooks) && g.hooks.some(fileOf) ? { ...g, hooks: g.hooks.filter((h) => !fileOf(h)), ours: true } : g)
  while (out.at(-1)?.ours && !out.at(-1).hooks.length) out.pop()
  return out.filter((g) => agent === 'Codex' || !g?.ours || g.hooks.length).map((g) => { if (!g?.ours) return g; const { ours, ...rest } = g; return rest })
}
export async function setHooks(home, agent, on, at = hook) {
  if (!Object.hasOwn(FILES, agent)) throw new Error(`${agent} has no hooks that Swarm knows`)
  return inTurn(home, () => change(home, agent, on, at))
}
function change(home, agent, on, at) {
  let path = FILES[agent](home); try { path = realpathSync(path) } catch { /* not there yet */ } // a link stays a link
  const raw = text(path), o = parsed(raw, path), hooks = { ...o.hooks }
  if (on && hooksOf(home, agent, at) === 'on') return // as it is: Codex would ask again about a changed one
  for (const e of EVENTS) { const left = [...without(hooks[e] || [], agent), ...(on ? [{ hooks: [handler(agent, at)] }] : [])]; if (left.length) hooks[e] = left; else delete hooks[e] }
  const next = { ...o, hooks }; if (!Object.keys(hooks).length) delete next.hooks
  const same = () => { if (text(path) !== raw) throw new Error(`${path} has just been changed by another program. Try again`) }
  if (!on && !Object.keys(next).length && agent === 'Codex') { if (raw !== null) { same(); rmSync(path) } return }
  const space = /^([ \t]+)"/m.exec(raw || '')?.[1] || '  ', body = `${JSON.stringify(next, null, space)}\n`; if (raw === null) { if (!on) return; mkdirSync(dirname(path), { recursive: true, mode: 0o700 }) }
  const file = `${path}.${randomUUID()}.swarm-new`; writeFileSync(file, body, { mode: raw === null ? 0o600 : statSync(path).mode & 0o777 })
  try { same(); renameSync(file, path) } catch (e) { rmSync(file, { force: true }); throw e }
}
