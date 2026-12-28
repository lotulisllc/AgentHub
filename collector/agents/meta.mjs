// Muse Code, Meta's coding agent: how it is found, started without a window, and what its output says.
import { short, stepAfter } from '../util.mjs'

const OWN = /^(model|reminder|context)\./ // its own work, not a step of the task
export default {
  name: 'Meta', command: 'muse', signedIn: null, install: 'https://dev.meta.ai/docs/muse-code',
  takesId: true, prompt: 'file',
  // Asking is off, its sandbox stays on: commands can write in that folder only. It keeps a session going by its id alone.
  args: ({ write, session, file }) => ['exec', '--json', '--prompt-file', file, '--session-id', session, ...(write ? ['--approval-mode', 'never'] : ['--approval-mode', 'never', '--disable-write', '--disable-shell'])],
  after(run, d, answer) {
    const p = d.payload; if (!p || typeof p !== 'object') return run
    if (d.payload_type === 'run.output.delta' && typeof p.text === 'string') { const said = (run.saying ? run.said : '') + p.text; return { ...run, saying: true, said, answer: answer(said), now: null } }
    if (d.payload_type === 'task.lifecycle.proposed' && typeof p.event?.task_kind === 'string' && !OWN.test(p.event.task_kind)) return { ...run, saying: false, now: short(p.event.task_kind.replace(/^tool\./, ''), 120), step: stepAfter(run.step, p.event.task_kind, p.event.task_id) }
    if (!/^run\.terminal\./.test(d.payload_type)) return run
    const done = p.terminal === 'completed'
    return { ...run, ended: true, now: null, answer: p.text?.trim() ? answer(p.text) : run.answer, failed: done ? null : short(p.reason?.message || (typeof p.reason === 'string' && p.reason) || `the agent ended: ${p.terminal}`, 300) }
  },
  edits: 'It can change files and run commands in that folder. It cannot ask you first.',
}
