// Claude Code: how it is found, started without a window, and what its output says.
import { join } from 'node:path'
import { short, stepAfter } from '../util.mjs'

const READ = 'Read,Grep,Glob'
/** `run` after one line in the form that Claude Code writes. Grok can write it too. */
export function messagesAfter(run, d, answer) {
  if (d.parent_tool_use_id) return run // a helper agent's own work
  if (d.type === 'assistant' && Array.isArray(d.message?.content)) {
    let r = run
    for (const c of d.message.content) {
      if (c?.type === 'text' && c.text?.trim()) r = { ...r, answer: answer(c.text), now: null }
      if (c?.type === 'tool_use') r = { ...r, step: stepAfter(r.step, c.name, c.input), now: short(c.input?.description || c.input?.file_path || c.name, 120) }
    }
    return r
  }
  if (d.type !== 'result') return run
  const refused = [...new Set((Array.isArray(d.permission_denials) ? d.permission_denials : []).map((x) => short(x?.tool_name || 'an action', 40)))]
  return { ...run, ended: true, now: null, failed: d.is_error ? short(d.result || (Array.isArray(d.errors) && d.errors.join(' ')) || d.subtype || 'the agent reported an error', 300) : null, refused, answer: d.result && !d.is_error ? answer(d.result) : run.answer }
}
export default {
  name: 'Claude', command: 'claude', extension: 'anthropic.claude-code-', signedIn: ['auth', 'status'], install: 'https://code.claude.com/docs/en/setup',
  inExtension: (d, exe) => [join(d, 'resources', 'native-binary', `claude${exe}`)],
  takesId: true, // a new session gets the id the hub gives it
  args: ({ write, session, resume }) => ['-p', '--output-format', 'stream-json', '--verbose', resume ? '--resume' : '--session-id', session,
    ...(write ? ['--permission-mode', 'acceptEdits'] : ['--permission-mode', 'default', '--tools', READ, '--strict-mcp-config'])],
  after: messagesAfter,
  edits: 'It can change files without asking. Anything else it would ask about is refused, unless your Claude settings already allow it.',
}
