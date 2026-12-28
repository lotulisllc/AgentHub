// Mistral Vibe: how it is found, started without a window, and what its output says.
// Its VS Code extension has no command of its own, so starting tasks needs Vibe's command line (the README says how).
import { short, stepAfter } from '../util.mjs'

const tool = (d) => String(d.detail?.toolName || d.title || 'an action').replace(/^file_system\./, '')
export default {
  name: 'Mistral', command: 'vibe', extension: 'mistralai.mistral-vibe-code-', signedIn: null, install: 'https://docs.mistral.ai/mistral-vibe/introduction/install', // no command says whether it is signed in
  inExtension: () => [],
  takesId: true,
  exitSays: true, // no line says that the turn is over: ending without an error does
  // "ask" refuses whatever would need a person's yes. Naming one tool turns the others off, also what the person's settings always allow.
  args: ({ write, session, resume }) => ['-p', '--output', 'streaming', '--approval-policy', write ? 'accept-edits' : 'ask', ...(write ? [] : ['--enabled-tools', 'read_file']), resume ? '--resume' : '--session-id', session],
  after(run, d, answer) {
    if (d.sessionId && run.session && d.sessionId !== run.session) return run // a helper agent's own work
    if (d.type === 'message' && d.role === 'assistant' && Array.isArray(d.content)) {
      const text = d.content.map((c) => c?.text || '').join('')
      return text.trim() ? { ...run, answer: answer(text), now: null } : run
    }
    if (d.type !== 'effect') return run
    const denied = d.state?.error?.code === 'tool_denied'
    return { ...run, step: stepAfter(run.step, tool(d), d.detail?.input ?? d.detail?.display?.summary), now: short(d.detail?.display?.summary || tool(d), 120), refused: denied ? [...new Set([...(run.refused || []), short(tool(d), 40)])] : run.refused }
  },
  edits: 'It can change files in that folder. Commands and anything outside it are refused, unless your Vibe settings already allow them.',
}
