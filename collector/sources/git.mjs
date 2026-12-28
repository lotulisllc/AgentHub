// Uncommitted, unpushed and unmerged work in every repository under the scan folders. Nothing is fetched or written, and
// nothing a repository's own settings name is run: a downloaded folder must not get to run a command by being looked at.
import { createHash } from 'node:crypto'
import { readdirSync, realpathSync, statSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { run } from '../util.mjs'

const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' }
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k]
const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false']
export const git = (cwd, args, extra = []) => run('git', ['-C', cwd, ...SAFE, ...extra, ...args], { env })
const SKIP = new Set(['node_modules', 'Library', '.Trash', '.next', 'dist', 'build'])
const LFS = /^git-lfs (clean -- %f|smudge -- %f|filter-process)$/

/** Overrides for the filter commands a repository names in its own settings, as git status can run those: { args } or { error }.
 * Git LFS stays, unless the repository names LFS extensions: those are commands too, so then every filter is off. */
export async function filtersOff(cwd) {
  const r = await git(cwd, ['config', '--list', '--show-scope', '--includes', '-z'])
  if (!r.ok) return { error: `Its settings could not be read: ${r.err}` } // not read, so not known to be safe
  const parts = r.out.split('\0'), all = [], args = []
  for (let i = 0; i + 1 < parts.length; i += 2) { const [key, ...value] = parts[i + 1].split('\n'); all.push({ own: /^(local|worktree)$/.test(parts[i]), key, value: value.join('\n') }) }
  const extended = all.some((x) => x.own && /^lfs\.extension\./i.test(x.key))
  for (const { own, key, value } of all) {
    if (!/^filter\..*\.(clean|smudge|process)$/s.test(key) || !(extended || (own && !LFS.test(value)))) continue
    if (key.includes('=')) return { error: 'Not read: its settings name a filter that cannot be turned off' } // -c ends the name at the first =
    args.push('-c', `${key}=`, '-c', `${key.replace(/\.[^.]+$/, '')}.required=false`)
  }
  return { args }
}
/** The branch that work is merged into, as this computer last saw it: a full ref, or ''. */
export async function baseOf(repo) {
  const remotes = (await git(repo, ['remote'])).out.split('\n').filter(Boolean).sort((a, b) => (b === 'origin') - (a === 'origin'))
  for (const b of [...remotes.flatMap((r) => ['HEAD', 'main', 'master'].map((n) => `refs/remotes/${r}/${n}`)), 'refs/heads/main', 'refs/heads/master']) if ((await git(repo, ['rev-parse', '--verify', '-q', `${b}^{commit}`])).ok) return b
  return ''
}
/** Checkouts at most `depth` folders down: a .git folder, or the .git file of a worktree or submodule. */
export function findCheckouts(roots, depth = 2) {
  const found = new Set(), problems = []
  const walk = (d, left) => {
    try { statSync(join(d, '.git')); found.add(d); return } catch { /* not a checkout */ }
    if (left <= 0) return
    let names
    try { names = readdirSync(d, { withFileTypes: true }) } catch (e) { if (e.code !== 'ENOENT') problems.push(`${d}: ${e.code}`); return }
    for (const n of names) if (n.isDirectory() && !SKIP.has(n.name) && !n.name.startsWith('.')) walk(join(d, n.name), left - 1)
  }
  for (const r of roots) walk(r, depth)
  return { found: [...found], problems }
}
export function parseStatus(text) {
  let branch = '(detached)', upstream = false, ahead = 0, changed = 0
  for (const l of text.split('\n')) {
    if (l.startsWith('# branch.head ')) branch = l.slice(14)
    else if (l.startsWith('# branch.upstream ')) upstream = true
    else if (l.startsWith('# branch.ab ')) ahead = Number(/\+(\d+)/.exec(l)?.[1] || 0)
    else if (l && !l.startsWith('#')) changed += 1
  }
  return { branch, upstream, ahead, changed }
}
export function parseWorktrees(text) {
  return text.split('\n\n').map((b) => ({ path: /^worktree (.+)$/m.exec(b)?.[1], gone: /^prunable/m.test(b), bare: /^bare$/m.test(b) })).filter((w) => w.path && !w.gone && !w.bare)
}
const ACTIVE = 25000, QUIET = 10 * 60000 // how often a checkout is read again: with a working agent in it, and without
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const overloaded = () => loadavg()[0] > cpus().length * 1.5
// .native: Windows has a short name for some folders (RUNNER~1), and only this gives the name git uses.
const real = (p) => { try { return realpathSync.native(p) } catch { return resolve(p) } }
/** Whether folder `dir` is `tree` or in it, however the system spells the two paths. */
export function inside(dir, tree) { if (!dir) return false; const r = relative(real(tree), real(dir)); return r === '' || (!/^\.\.([\\/]|$)/.test(r) && !isAbsolute(r)) }

const ANYCASE = /^(github\.com|gitlab\.com|bitbucket\.org)\//, USUAL = { ssh: '22', https: '443', http: '80', git: '9418' }
/** A name for a project that is the same on every computer: made from where it is pushed to, without giving that away. Null without one. */
export function sameAs(url) {
  const u = String(url || '').trim(), m = /^(?:git\+)?(ssh|https?|git):\/\/(?:[^/@]*@)?([^/:]+)(?::(\d+))?\/+(.+)$/i.exec(u), short = m ? null : /^(?:[^/@:]+@)([^/:]+):(.+)$/.exec(u) // me@server:path
  if (!m && !short) return null
  const host = (m ? m[2] : short[1]).toLowerCase(), port = m?.[3] && m[3] !== USUAL[m[1].toLowerCase()] ? `:${m[3]}` : '', raw = m ? m[4] : short[2], path = raw.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  const who = (m ? /^ssh:\/\/([^/@:]+)[^/@]*@/i.exec(u.replace(/^git\+/, '')) : /^([^/@:]+)@/.exec(u))?.[1], home = who && (m ? raw.startsWith('~') : !raw.startsWith('/')) // a path from that person's own home folder
  const plain = `${host}${port}/${path}`, at = home && !ANYCASE.test(plain) ? `${who}@${plain}` : plain; return createHash('sha256').update(ANYCASE.test(at) ? at.toLowerCase() : at).digest('hex').slice(0, 16)
}
/** A reader that remembers each checkout. `git status` is costly on a big repository, so quiet ones are read rarely. */
export function gitReader(roots, { active = () => [], gap = 300, now = Date.now, busy = overloaded } = {}) {
  const seen = new Map(), homes = new Map()
  async function tree(path, isActive) {
    const old = seen.get(path), age = old ? now() - old.checked : Infinity
    if (old && (age < (isActive ? ACTIVE : QUIET) || (busy() && age < QUIET * 3))) return { ...old.value, checked: old.checked }
    const off = await filtersOff(path)
    const s = off.error ? { ok: false, err: off.error } : await git(path, ['status', '--porcelain=v2', '--branch', '--ignore-submodules=dirty'], off.args)
    let value = { path, error: s.err }
    if (s.ok) {
      const when = await git(path, ['log', '-1', '--format=%ct'])
      value = { path, ...parseStatus(s.out), at: Number(when.out.trim()) * 1000 || null }
    }
    const checked = now()
    seen.set(path, { checked, value })
    if (gap) await pause(gap)
    return { ...value, checked }
  }
  async function repoOf(start, common, dirs) {
    const list = await git(start, ['worktree', 'list', '--porcelain'])
    const paths = list.ok ? parseWorktrees(list.out).map((w) => w.path) : [], repo = paths[0] || start
    const pushed = (await git(repo, ['remote', 'get-url', '--push', '--all', 'origin'])).out.split('\n').filter(Boolean) // two places are not one project
    const out = { repo, id: common, same: sameAs(pushed.length === 1 ? pushed[0] : null), name: repo.split(/[\\/]/).pop(), base: '', trees: [], branches: [] }
    if (!list.ok) return { ...out, error: list.err }
    const base = await baseOf(repo)
    out.base = base.replace(/^refs\/(remotes|heads)\//, '')
    for (const p of paths) out.trees.push(await tree(p, dirs.some((d) => inside(d, p))))
    const merged = base ? await git(repo, ['for-each-ref', 'refs/heads', `--merged=${base}`, '--format=%(refname:short)']) : { ok: true, out: '' }
    if (!merged.ok) return { ...out, error: `Branches could not be read: ${merged.err}` }
    const isMerged = new Set(merged.out.split('\n').filter(Boolean)), onRemote = base.startsWith('refs/remotes/')
    const r = await git(repo, ['for-each-ref', 'refs/heads', '--sort=committerdate', '--format=%(refname:short)%09%(upstream)%09%(upstream:track)%09%(committerdate:unix)%09%(subject)'])
    if (!r.ok) return { ...out, error: `Branches could not be read: ${r.err}` }
    for (const l of r.out.split('\n').filter(Boolean)) {
      const [branch, up, track, ct, ...subject] = l.split('\t')
      const pushed = up.startsWith('refs/remotes/') && !/ahead|gone/.test(track)
      if (isMerged.has(branch) && (onRemote || pushed)) continue // merged into a branch on this computer only is not published
      out.branches.push({ branch, pushed, at: Number(ct) * 1000, subject: subject.join(' ') })
    }
    return out
  }
  return async () => {
    const { found, problems } = findCheckouts(roots), items = [], dirs = active(), repos = new Map()
    for (const d of found) {
      if (!homes.has(d)) {
        const r = await git(d, ['rev-parse', '--git-common-dir'])
        if (!r.ok) { problems.push(`${d}: ${r.err}`); continue }
        homes.set(d, real(resolve(d, r.out.trim())))
      }
      if (!repos.has(homes.get(d))) repos.set(homes.get(d), d)
    }
    for (const [common, d] of repos) { items.push(await repoOf(d, common, dirs)) } // one at a time: this computer has other work
    const kept = new Set(items.flatMap((r) => r.trees.map((t) => t.path)))
    for (const p of seen.keys()) if (!kept.has(p)) seen.delete(p)
    for (const p of homes.keys()) if (!found.includes(p)) homes.delete(p)
    return { items, problems }
  }
}
