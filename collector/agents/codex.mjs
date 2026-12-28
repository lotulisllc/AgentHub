// Codex: how it is found, started without a window, and what its output says.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { short, stepAfter } from '../util.mjs'

export default {
  name: 'Codex', command: 'codex', extension: 'openai.chatgpt-', signedIn: ['login', 'status'], install: 'https://developers.openai.com/codex/cli/',
  inExtension: (d, exe) => { try { return readdirSync(join(d, 'bin')).map((n) => join(d, 'bin', n, `codex${exe}`)) } catch { return [] } },
  args: ({ write, session, resume }) => ['exec', '--json', '--skip-git-repo-check', '--sandbox', write ? 'workspace-write' : 'read-only', '-c', 'approval_policy="never"',
    '-c', 'sandbox_workspace_write.writable_roots=[]', '-c', 'sandbox_workspace_write.network_access=false', // whatever the person's own Codex settings add
    ...(resume ? ['resume', session] : []), '-'],
  after(run, d, answer) {
    if (d.type === 'thread.started' && typeof d.thread_id === 'string') return { ...run, session: d.thread_id }
    if (d.type === 'item.started' && d.item?.type === 'command_execution') return { ...run, step: stepAfter(run.step, 'command', d.item.command), now: short(d.item.command, 120) }
    if (/^item\.(started|completed)$/.test(d.type) && d.item && !/^(command_execution|agent_message|reasoning)$/.test(d.item.type)) return { ...run, step: null } // an edit, for one: the same command after it is a new step
    if (d.type === 'item.completed' && d.item?.type === 'agent_message') return { ...run, answer: answer(d.item.text), now: null }
    if (d.type === 'turn.completed') return { ...run, ended: true, now: null, failed: null }
    if (d.type === 'turn.failed' || d.type === 'error') return { ...run, now: null, failed: short(d.error?.message || d.message || 'the agent reported an error', 300) }
    return run
  },
  edits: 'It can change files and run commands in that folder, and write in the system\'s temporary folders. It has no network access and cannot ask you first.',
}
