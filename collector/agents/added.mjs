// Agents that the person adds: a model on their own computer, or any program that takes a task and writes an answer.
import codex from './codex.mjs'

export const SERVERS = { ollama: 'Ollama', lmstudio: 'LM Studio' }
/** A model that runs on this computer, or at an address in the network. Codex does the work around it: files, commands, limits. */
const model = (name, { server, model: id }) => {
  const own = Object.hasOwn(SERVERS, server) ? ['--oss', '--local-provider', server] : ['-c', `model_providers.agent_hub={name="${name}",base_url=${JSON.stringify(server)},wire_api="responses"}`, '-c', 'model_provider="agent_hub"']
  return { ...codex, name, signedIn: null, args: (o) => { const [exec, ...rest] = codex.args(o); return [exec, ...own, '-m', id, ...rest] } }
}
const LONG = 8000, COLOURS = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/g
/** Any other program: what it writes is its answer. It remembers nothing, so a reply gives it what was said before. */
const program = (name, { read, edit, prompt = 'stdin' }) => ({
  name, signedIn: null, edits: 'What it can do is decided by how it was added on that computer. The hub cannot hold it to that folder.', takesId: true, forgets: true, plain: true, exitSays: true, prompt, reads: Array.isArray(read), writes: Array.isArray(edit),
  args: ({ write }) => [...((write ? edit : read) || [])],
  line: (run, l) => { const all = `${run.said || ''}${l.replace(COLOURS, '').replace(/[^\r]*\r(?!$)/g, '').replace(/\r$/, '')}\n`, said = all.slice(-LONG); return { ...run, said, cut: run.cut || all.length > LONG, answer: `${run.cut || all.length > LONG ? '[The beginning is in the task\'s log]\n' : ''}${said.trim()}` } },
})
export const added = (name, how) => how.model ? model(name, how) : program(name, how)
