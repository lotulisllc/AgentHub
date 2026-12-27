// One file of notes a project, AGENT-NOTES.md, that every agent is told to read. It is an ordinary file in the project, so
// git carries it to other computers and worktrees. It is made only when the person asks for it.
import { constants, fstatSync, ftruncateSync, readSync, realpathSync, writeSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { lstat, open, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export const NOTES = 'AGENT-NOTES.md'
const MAX = 20000 // characters that are passed on and can be edited on the page
const mark = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16)
const FIRST = `# Notes for agents

What every agent working here must know, in short lines. Leave out what the code or git already says, and never write a key or password here.

## About this project

## Decisions

## Rules

## Known problems

## What is left
`
const LINE = `Read ${NOTES} in this folder before you begin. When you finish, add what the next agent must know to it in a short, dated line.`
const plainName = (p) => process.platform === 'win32' ? p.toLowerCase() : p
/** Opens a file of the project itself: a link, which could lead anywhere, is refused. */
async function own(dir, name, flags) {
  const path = join(dir, name)
  if (plainName(realpathSync.native(dir)) !== plainName(resolve(dir))) throw new Error(`${dir} is reached through a link now, so it is left alone`) // the git reader gave its real path
  try { if (!(await lstat(path)).isFile()) throw new Error(`${path} is not a plain file, so it is left alone`) } catch (e) { if (e.code !== 'ENOENT') throw e }
  return open(path, flags | (constants.O_NOFOLLOW || 0), 0o644)
}
/** What an open file says. In one go, so that a change can follow at once. */
function said({ fd }, name) {
  const { mtimeMs, size } = fstatSync(fd); if (size > 1024 * 1024) throw new Error(`${name} is too large to be notes`)
  const room = Buffer.alloc(size); let n = 0, got; while (n < size && (got = readSync(fd, room, n, size - n, n)) > 0) n += got
  const buf = room.subarray(0, n), all = buf.toString('utf8')
  return { text: all.slice(0, MAX), at: mtimeMs, mark: mark(buf), long: all.length > MAX, all, plain: Buffer.from(all).equals(buf) }
}
/** A file's { text, at, mark, long, all, plain }, or null when it is not there. mark: tells whether it changed since. plain: it is UTF-8. */
export async function readNotes(dir, name = NOTES) {
  let f; try { f = await own(dir, name, constants.O_RDONLY) } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e }
  try { return said(f, name) } finally { await f.close() }
}
let last = Promise.resolve()
/** One change at a time, so that two cannot both start from the same text. */
const inTurn = (f) => (...x) => { const mine = last.then(() => f(...x)); last = mine.catch(() => {}); return mine }
/** Writes a file in place. `was`: the mark of what is replaced, or '' for a file that must not be there yet. */
async function write(dir, name, text, was) {
  const other = () => new Error(`${name} has changed meanwhile. Look at it again before you save`)
  let f; try { f = await own(dir, name, was ? constants.O_RDWR : constants.O_RDWR | constants.O_CREAT | constants.O_EXCL) } catch (e) { throw e.code === 'EEXIST' || (was && e.code === 'ENOENT') ? other() : e }
  try {
    // From here to the end nothing else runs in between: only an editor that saves in this very instant can be missed.
    const now = was ? said(f, name) : null
    if (now && now.mark !== was) throw other()
    if (now && !now.plain) throw new Error(`${name} is not plain UTF-8 text, so it is left alone`)
    const buf = Buffer.from(text); let at = 0; while (at < buf.length) at += writeSync(f.fd, buf, at, buf.length - at, at)
    ftruncateSync(f.fd, buf.length)
  } finally { await f.close() }
}
export const saveNotes = inTurn(async (dir, text, was) => {
  if (typeof text !== 'string' || text.length > MAX) throw new Error('These notes are too long')
  if ((await readNotes(dir))?.long) throw new Error('These notes are too long to be changed here. Open the file itself')
  await write(dir, NOTES, was ? text.replace(/\n*$/, '\n') : FIRST, was || '')
})
const CHATS = ['CLAUDE.md', 'AGENTS.md']
/** Whether one of them is only another name for the other, as some projects have it. */
const sameFile = async (dir, name) => { try { const [a, b] = await Promise.all(CHATS.map((n) => realpath(join(dir, n)))); return a === b && !(await lstat(join(dir, name))).isFile() } catch { return false } }
/** Which of the files that agents read by themselves when a chat begins point to the notes. */
export async function toldIn(dir) {
  const has = await Promise.all(CHATS.map(async (name) => { try { return await sameFile(dir, name) ? 'same' : !!(await readNotes(dir, name))?.all.includes(NOTES) } catch { return false } }))
  return CHATS.filter((_, i) => has[i] === 'same' ? has[1 - i] === true : has[i])
}
/** Adds one line to CLAUDE.md (Claude) and AGENTS.md (Codex, Mistral) that points to the notes. The rest of them stays as it is. */
export const tellChats = inTurn(async (dir) => {
  if (!await readNotes(dir)) throw new Error('Start the notes first')
  const failed = []
  for (const name of CHATS) try {
    if (await sameFile(dir, name)) continue
    const now = await readNotes(dir, name); if (now?.all.includes(NOTES)) continue
    await write(dir, name, now ? `${now.all.replace(/\n*$/, '')}\n\n${LINE}\n` : `${LINE}\n`, now?.mark || '')
  } catch (e) { failed.push(`${name}: ${e.message}`) }
  if (failed.length) throw new Error(`Not added to ${failed.join('. ')}`)
})
/** What a task is told: the notes of its own folder, and the main folder's when those are other and newer. '' without notes. */
export async function notesFor(dir, main, writes) {
  const safe = async (d) => { try { return d ? await readNotes(d) : null } catch { return null } }
  const here = await safe(dir), there = main && main !== dir ? await safe(main) : null
  if (!here && !there) return ''
  const part = (n, where) => `Notes about this project that earlier agents and the person kept${where}:\n<notes>\n${n.text.replaceAll('</notes>', '<\\/notes>')}\n</notes>${n.long ? '\n[They go on in the file.]' : ''}`
  const parts = [here && part(here, ''), there && there.mark !== here?.mark && (!here || there.at > here.at) && part(there, here ? ', from the main folder, where they are newer' : '')].filter(Boolean)
  return `${parts.join('\n\n')}\n\nThey say how things stood when they were written. Where the files or your instructions differ, those count.${writes ? ` When you finish, and only if you learned something the next agent must know and could not see for itself (a decision, a rule, a trap, what is left), add it as a short line with today's date to ${join(dir, NOTES)}. Take out lines that are no longer true. Never write a key or password there.` : ''}`
}
/** The notes of every project the git reader knows: [{ project, path, text, at, mark, long, told }]. text is null where there are none. */
export async function allNotes(projects) {
  const items = [], problems = []
  for (const { name, path } of projects) {
    try { const n = await readNotes(path); items.push({ project: name, path, text: n?.text ?? null, at: n?.at ?? null, mark: n?.mark ?? null, long: !!n?.long, told: n ? await toldIn(path) : [] }) } catch (e) { problems.push(`${name}: ${e.code || e.message}`) }
  }
  return { items, problems }
}
