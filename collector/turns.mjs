// One turn of an agent: how it is started and how it stands after each line of output. Pure, so the tests can run it.
import { AGENTS } from './agents/index.mjs'
import { parse, plain } from './util.mjs'

/** The arguments for one turn; the prompt itself always goes in on stdin, never as an argument. */
export const argsFor = ({ agent, mode, session, resume }) => AGENTS[agent].args({ write: mode === 'edit', session, resume })
const LONG = 8000
const answer = (s) => { const t = String(s || '').trim(); return t.length > LONG ? `${t.slice(0, LONG)}\n[cut: the whole answer is in the task's log]` : t }
/** `run` after one line of an agent's output. run: { session, answer, now, step, ended, failed, refused } */
export function turnAfter(run, agent, line) {
  const d = parse(line)
  return d && typeof d === 'object' ? AGENTS[agent].after(run, d, answer) : run
}
export const asksPerson = (text) => /\?["')*\s]*$/.test(String(text || '').trim())
export const cardText = (text) => plain(text, 220)
