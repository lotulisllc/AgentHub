// Grok Build, xAI's coding agent: how it is found, started without a window, and what its output says.
import { join } from 'node:path'
import { messagesAfter } from './claude.mjs'

export default {
  name: 'Grok', command: 'grok', signedIn: null, install: 'https://docs.x.ai/build/overview',
  places: (home) => [join(process.env.GROK_HOME || join(home, '.grok'), 'bin')],
  takesId: true, prompt: 'file', // it does not read what is piped in
  // "dontAsk" refuses what it would ask about and goes on; the other modes give up the whole task there.
  // It writes the same lines as Claude Code. Its sandbox is the system's own, so commands it starts are held to it too.
  args: ({ write, session, resume, file }) => ['--prompt-file', file, '--output-format', 'streaming-messages-json', '--no-auto-update', resume ? '--resume' : '--session-id', session,
    ...(write ? ['--permission-mode', 'dontAsk', '--allow', 'Edit', '--allow', 'Write', '--sandbox', 'workspace'] : ['--permission-mode', 'dontAsk', '--sandbox', 'read-only', '--tools', 'read_file,grep,list_dir', '--deny', 'MCPTool'])],
  after: messagesAfter,
  why: (err) => /not signed in/i.test(err) ? 'Grok is not signed in here. Run: grok login' : null,
  edits: 'It can change files in that folder. Other commands that it would ask about are refused, unless your Grok settings already allow them.',
}
