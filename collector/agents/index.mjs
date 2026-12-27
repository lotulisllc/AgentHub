// Every agent the hub can start. To add one: a file like these, and its session reader in ../sources (see the README).
import claude from './claude.mjs'
import codex from './codex.mjs'
import mistral from './mistral.mjs'

export const AGENTS = Object.fromEntries([claude, codex, mistral].map((a) => [a.name, a]))
