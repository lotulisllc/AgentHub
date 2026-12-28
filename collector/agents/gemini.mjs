// Gemini CLI: how it is found, started without a window, and what its output says.
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { short, stepAfter } from '../util.mjs'

const rules = (n) => join(dirname(fileURLToPath(import.meta.url)), n)
export default {
  name: 'Gemini', command: 'gemini', signedIn: null, install: 'https://geminicli.com/docs/get-started/installation/',
  takesId: true,
  // Never its "plan" mode: leaving that without a window means doing everything unasked, so the rules files close it off.
  // Without a window it refuses what it would ask about. For reading, the rules refuse it even where the person's settings allow it.
  args: ({ write, session, resume }) => ['--output-format', 'stream-json', '--approval-mode', write ? 'auto_edit' : 'default', '--admin-policy', rules(write ? 'gemini-edit.toml' : 'gemini-read.toml'), resume ? '--resume' : '--session-id', session],
  after(run, d, answer) {
    if (d.type === 'message' && d.role === 'assistant' && typeof d.content === 'string') {
      const text = d.delta && run.saying ? run.said + d.content : d.content
      return { ...run, saying: true, said: text, answer: answer(text), now: null }
    }
    if (d.type === 'tool_use') return { ...run, saying: false, step: stepAfter(run.step, d.tool_name, d.parameters), now: short(d.parameters?.command || d.parameters?.file_path || d.tool_name, 120), tools: { ...run.tools, [d.tool_id]: d.tool_name } }
    if (d.type === 'tool_result' && d.status === 'error' && /denied|not allowed|policy/i.test(`${d.error?.type} ${d.error?.message} ${d.output}`)) return { ...run, saying: false, refused: [...new Set([...(run.refused || []), short(run.tools?.[d.tool_id] || 'an action', 40)])] }
    if (d.type === 'result') return { ...run, ended: true, now: null, failed: d.status === 'error' ? short(d.error?.message || 'the agent reported an error', 300) : null }
    return run
  },
  why: (err) => /not running in a trusted directory/.test(err) ? 'Gemini does not trust this folder yet. Open Gemini in it once and choose to trust it, then try again' : /Auth method|GEMINI_API_KEY/i.test(err) ? 'Gemini is not signed in here. Open Gemini once and sign in' : null,
  edits: 'It can change files in that folder. Commands are refused, unless your Gemini settings already allow them.',
}
