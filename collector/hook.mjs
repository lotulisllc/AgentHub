#!/usr/bin/env node
// What Claude and Codex run when a chat starts and when the person sends something, once the person has connected them to the
// Message Board (hooks.mjs):  node hook.mjs Claude|Codex.  It reads files on this computer only, and adds to the chat what the
// board has for it. Whatever goes wrong here, the chat goes on as if there were no board.
import { homedir } from 'node:os'
import { atStart, hear, sinceThen } from './board.mjs'

const agent = process.argv[2] === 'Codex' ? 'Codex' : 'Claude'
setTimeout(() => process.exit(0), 5000).unref() // the person waits for this
let text = ''
process.stdin.setEncoding('utf8').on('error', () => process.exit(0)).on('data', (d) => { text += d }).on('end', () => {
  let more = '', event
  try {
    const o = JSON.parse(text), me = { agent, id: String(o.session_id || '') }; event = o.hook_event_name
    hear(homedir(), agent)
    if (me.id && o.cwd) more = event === 'SessionStart' ? atStart(homedir(), me, o.cwd) : event === 'UserPromptSubmit' ? sinceThen(homedir(), me, o.cwd) : ''
  } catch { /* no board for this chat, this time */ }
  if (more && more.length < 9900) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: more } }))
})
