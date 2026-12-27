// The changes in one checkout as text, for another agent to look at. Only reads: the same care as sources/git.mjs.
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { baseOf, filtersOff, git } from './sources/git.mjs'

const MAX = 240000, FILE = 100000, FILES = 400 // characters in all, characters in one file, files
/** Names that usually hold keys or passwords. These are never passed on, only named. */
export const holdsSecrets = (path) => { const n = path.split('/').pop(); return !/\.(example|sample|template)$/i.test(n) && /^(\.env(\..*)?|.*\.env|.*\.(pem|key|p12|pfx|p8|keystore|jks|kdbx|ovpn)|id_(rsa|dsa|ecdsa|ed25519)(\..*)?|\.netrc|_netrc|\.npmrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|(aws_?|gcp_?)?credentials?(\..*)?|.*service[-_]?account.*\.json|secrets?(\.[a-z]+)?|auth\.json|.*token\.(json|pickle|txt))$/i.test(n) }
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--ignore-submodules=all']
const must = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.err}`); return r.out }

/** A file's bytes, or why it is not passed on. What was checked is what is read, also when someone changes the file meanwhile. */
async function plainFile(top, name) {
  const path = join(top, name); if (!(await lstat(path)).isFile() || await realpath(dirname(path)) !== dirname(path)) return 'not a plain file'
  let f; try { f = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)) } catch (e) { if (e.code === 'ELOOP') return 'not a plain file'; throw e }
  try {
    // The path is looked at again now that the file is open: only when it leads, without any link, to this same file is it one of the checkout's.
    const s = await f.stat(), now = await realpath(path) === path ? await lstat(path) : null
    if (!s.isFile() || now?.ino !== s.ino || now.dev !== s.dev) return 'not a plain file'
    const buf = Buffer.alloc(FILE + 1); let n = 0
    for (let r; n < buf.length && (r = (await f.read(buf, n, buf.length - n, n)).bytesRead);) n += r
    return n > FILE ? 'too long' : buf.subarray(0, n)
  } finally { await f.close() }
}
/** What a checkout holds that is not in its base: { top, branch, base, files: [{ name, added, removed }], left: [{ name, why }], commits, text }.
 * scope: 'uncommitted' for only that, else everything that is not merged. */
export async function changesOf(cwd, scope) {
  const found = await git(cwd, ['rev-parse', '--show-toplevel'])
  if (!found.ok) throw new Error('That folder is not in a git project')
  const top = found.out.replace(/\r?\n$/, ''), off = await filtersOff(top)
  if (off.error) throw new Error(off.error)
  const head = await git(top, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']), branch = (await git(top, ['symbolic-ref', '--short', '-q', 'HEAD'])).out.trim() || '(detached)'
  let from = head.ok ? head.out.trim() : (await git(top, ['hash-object', '-t', 'tree', '--stdin'])).out.trim(), base = head.ok ? 'the last commit' : 'nothing', commits = []
  if (scope !== 'uncommitted' && head.ok) {
    const ref = await baseOf(top), fork = ref ? await git(top, ['merge-base', ref, 'HEAD']) : null
    if (fork?.ok && fork.out.trim()) { from = fork.out.trim(); base = ref.replace(/^refs\/(remotes|heads)\//, ''); commits = (await git(top, ['log', '--format=%s', '-30', `${from}..HEAD`])).out.split('\n').filter(Boolean) }
  }
  const files = [], left = [], wanted = []
  const parts = must(await git(top, [...DIFF, '--numstat', '-z', from, '--'], off.args), 'Its changes could not be read').split('\0').filter(Boolean)
  for (const p of parts) {
    const [added, removed, ...rest] = p.split('\t'), name = rest.join('\t')
    if (holdsSecrets(name)) left.push({ name, why: 'may hold keys or passwords' }); else if (added === '-') left.push({ name, why: 'not text' }); else wanted.push({ name, added: Number(added), removed: Number(removed) })
  }
  const pieces = []; let room = MAX
  const put = (f, text) => { if (text.length > FILE) left.push({ name: f.name, why: 'too long' }); else if (text.length > room) left.push({ name: f.name, why: 'no room left' }); else { room -= text.length; pieces.push(text); files.push(f) } }
  // Small changes first, so that one long file does not push out the rest.
  wanted.sort((a, b) => a.added + a.removed - b.added - b.removed)
  for (const f of wanted.splice(FILES)) left.push({ name: f.name, why: 'no room left' })
  for (let i = 0; i < wanted.length; i += 40) {
    if (room < 100) { for (const f of wanted.slice(i)) left.push({ name: f.name, why: 'no room left' }); break }
    const some = wanted.slice(i, i + 40).filter((f) => f.added + f.removed <= 5000 || !left.push({ name: f.name, why: 'too long' }))
    if (!some.length) continue
    const out = must(await git(top, [...DIFF, '--src-prefix=a/', '--dst-prefix=b/', from, '--', ...some.map((f) => `:(top,literal)${f.name}`)], off.args), 'Its changes could not be read')
    const each = out.split(/^(?=diff --git )/m).filter(Boolean) // one a file, in git's own order: by name
    const byName = [...some].sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))
    if (each.length === some.length) each.forEach((text, n) => put(byName[n], text)); else for (const f of some) put(f, must(await git(top, [...DIFF, '--src-prefix=a/', '--dst-prefix=b/', from, '--', `:(top,literal)${f.name}`], off.args), 'Its changes could not be read'))
  }
  let looked = 0, tries = 0 // not much more is read than could be passed on, however many new files there are
  const real = await realpath(top)
  for (const name of must(await git(top, ['ls-files', '--others', '--exclude-standard', '-z'], off.args), 'Its new files could not be read').split('\0').filter((n) => n && !n.endsWith('/'))) {
    if (holdsSecrets(name)) { left.push({ name, why: 'may hold keys or passwords' }); continue }
    if (files.length >= FILES || room < 100 || looked > 8 * MAX || tries >= 2 * FILES) { left.push({ name, why: 'no room left' }); continue }
    tries += 1; let text
    try { text = await plainFile(real, name); if (typeof text === 'string') { left.push({ name, why: text }); continue } looked += text.length } catch (e) { if (e.code !== 'ENOENT') left.push({ name, why: e.code }); continue }
    if (text.includes(0)) { left.push({ name, why: 'not text' }); continue }
    const lines = text.toString('utf8').replace(/\n$/, '').split('\n')
    put({ name, added: text.length ? lines.length : 0, removed: 0 }, `new file, not yet in git: ${name}\n${lines.map((l) => `+${l}`).join('\n')}\n`)
  }
  return { top, branch, base, files, left, commits, text: pieces.join('') }
}
/** The same in a few lines, without the changes themselves: { branch, changed: [names], commits }, or null outside git. */
export async function standOf(cwd) {
  const found = await git(cwd, ['rev-parse', '--show-toplevel']); if (!found.ok) return null
  const top = found.out.replace(/\r?\n$/, ''), off = await filtersOff(top); if (off.error) return null
  const s = await git(top, ['status', '--porcelain=v1', '-z', '--no-renames', '--ignore-submodules=all'], off.args); if (!s.ok) return null
  const ref = await baseOf(top), log = ref ? await git(top, ['log', '--format=%s', '-15', `${ref}..HEAD`]) : null
  return { branch: (await git(top, ['symbolic-ref', '--short', '-q', 'HEAD'])).out.trim() || '(detached)', changed: s.out.split('\0').filter(Boolean).map((l) => l.slice(3)), commits: log?.ok ? log.out.split('\n').filter(Boolean) : [] }
}
