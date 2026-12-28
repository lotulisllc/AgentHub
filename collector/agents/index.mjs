// Every agent the hub can start. To add a standard one: a file like these, and its session reader in ../sources (see the
// README). People add their own without any code: added.mjs.
import { added } from './added.mjs'
import claude from './claude.mjs'
import codex from './codex.mjs'
import gemini from './gemini.mjs'
import grok from './grok.mjs'
import meta from './meta.mjs'
import mistral from './mistral.mjs'

export const AGENTS = Object.fromEntries([claude, codex, gemini, grok, meta, mistral].map((a) => [a.name, a]))
/** An agent by its name. `how`: what the person wrote down for one they added (../ais.mjs). */
export const agentOf = (name, how) => how ? added(name, how) : AGENTS[name]
/** Whether it can be held to reading only, and whether it may change files at all. */
export const can = (a) => ({ read: a?.reads !== false, edit: a?.writes !== false })
