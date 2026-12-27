// What the hub and the agent-hub command both need to know: the settings, and how a computer is reached.
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const top = join(dirname(fileURLToPath(import.meta.url)), '..')
export const VERSION = JSON.parse(readFileSync(join(top, 'package.json'), 'utf8')).version
export const SERVICE = 'local.agent-hub' // the name it has when macOS starts it at login (bin/service.mjs)
const given = resolve(process.env.AGENT_HUB_CONFIG || join(top, 'machines.json'))
const path = existsSync(given) ? realpathSync(given) : given // a link stays a link, and one file has one name

export function settings() {
  let cfg = { machines: [{ id: 'local', name: 'This computer', type: 'local' }] }
  if (existsSync(path)) try { cfg = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { throw new Error(`${path} cannot be read: ${e.message}`) }
  if (!Array.isArray(cfg?.machines) || cfg.machines.some((m) => !m || typeof m.id !== 'string')) throw new Error(`${path} needs a list "machines", each with an "id"`)
  return { cfg, path, port: Number(process.env.AGENT_HUB_PORT || cfg.port || 4780) }
}
/** Changes the settings file: `f` gets what is in it now. The new file is also the lock, so two changes cannot undo each other. */
export function changeSettings(f) {
  const next = `${path}.new`
  try { writeFileSync(next, '', { mode: 0o600, flag: 'wx' }) } catch (e) { throw e.code === 'EEXIST' ? new Error(`Something else is changing ${path}. Try again. If this stays, delete ${next}`) : e }
  try { writeFileSync(next, `${JSON.stringify(f(settings().cfg), null, 2)}\n`); renameSync(next, path) } catch (e) { rmSync(next, { force: true }); throw e }
}
export const sshArgs = (host, command) => ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3', '--', host, command]
/** The command that starts a computer's collector, as [command, arguments]. */
export function collector(m, ...more) {
  if (m.type === 'ssh') return ['ssh', sshArgs(m.host, [m.command, ...more].join(' '))]
  if (m.type === 'command') return [m.command[0], [...m.command.slice(1), ...more]]
  return [process.execPath, [join(top, 'collector', 'collect.mjs'), ...more]]
}
