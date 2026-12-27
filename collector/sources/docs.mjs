// The newest Markdown documents of each project: names and dates only, from its top folder and its docs folder.
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export function docs(projects, most = 15) {
  const items = [], problems = []
  for (const { name, path } of projects) {
    const files = []
    for (const sub of ['', 'docs']) {
      let names; try { names = readdirSync(join(path, sub), { withFileTypes: true }) } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') problems.push(`${join(path, sub)}: ${e.code}`); continue }
      for (const n of names) if (n.isFile() && /\.mdx?$/i.test(n.name)) try { files.push({ name: sub ? `${sub}/${n.name}` : n.name, at: statSync(join(path, sub, n.name)).mtimeMs }) } catch { /* gone */ }
    }
    if (files.length) items.push({ project: name, path, files: files.sort((a, b) => b.at - a.at).slice(0, most) })
  }
  return { items, problems }
}
