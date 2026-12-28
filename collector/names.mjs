// Swarm was called Agent Hub up to version 0.11. What an older copy left on a computer goes on being used.
import { statSync } from 'node:fs'
import { join } from 'node:path'

export const WAS = 'agent-hub'
for (const k of Object.keys(process.env)) if (k.startsWith('AGENT_HUB_')) { process.env[`SWARM_${k.slice(10)}`] ??= process.env[k]; delete process.env[k] }
/** Where Swarm keeps its things in a home folder. One from before the new name stays where it is: tasks may be running in it, and an older copy may use it too. */
export const dataDir = (home) => { const old = join(home, `.${WAS}`); try { if (statSync(old).isDirectory()) return old } catch (e) { if (e.code !== 'ENOENT') throw e } return join(home, '.swarm') }
