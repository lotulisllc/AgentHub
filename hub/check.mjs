// What a collector may say. Anything else becomes a visible error, so a bad message can neither stop the hub nor blank the page.
const text = (v) => typeof v === 'string', time = (v) => v == null || typeof v === 'number' || (text(v) && !Number.isNaN(Date.parse(v)))
const maybe = (f) => (v) => v == null || f(v), num = (v) => typeof v === 'number', flag = (v) => typeof v === 'boolean'
const listOf = (f) => (v) => Array.isArray(v) && v.every(f)
/** An object with these fields. Any other field is taken out, so what was not checked reaches no page. */
const shape = (s) => (v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  for (const k of Object.keys(v)) if (!Object.hasOwn(s, k)) delete v[k]
  return Object.entries(s).every(([k, f]) => f(v[k]))
}

const session = shape({ agent: text, id: text, title: text, cwd: text, state: text, where: maybe(text), now: maybe(text), last: maybe(text), at: time, repeats: maybe(num), reads: maybe(flag), compacted: maybe(num) })
const tree = (v) => (v?.error ? shape({ path: text, checked: maybe(num), error: text }) : shape({ path: text, checked: maybe(num), error: maybe(text), branch: text, upstream: maybe(flag), changed: num, ahead: num, at: time }))(v)
const repo = shape({ repo: text, id: text, same: maybe(text), name: text, error: maybe(text), trees: listOf(tree), branches: listOf(shape({ branch: text, pushed: flag, at: time, subject: maybe(text) })) })
const problems = maybe(listOf(text)), sessions = shape({ items: listOf(session), problems })
const task = shape({ id: text, agent: text, cwd: text, mode: text, title: text, session: maybe(text), state: text, error: maybe(text), now: maybe(text), refused: listOf(text), last: maybe(text), at: time, repeats: maybe(num), verdict: maybe(text), notes: maybe(flag), started: maybe(num), from: maybe(shape({ kind: text, source: maybe(text), id: text, agent: text, title: text, group: maybe(text) })), turns: listOf(shape({ prompt: text, answer: maybe(text) })) })
const DATA = {
  tasks: shape({ items: listOf(task), problems }), docs: shape({ items: listOf(shape({ project: text, path: text, files: listOf(shape({ name: text, at: time })) })), problems }),
  health: shape({ system: text, hub: text, node: text, up: time, cores: num, cpu: maybe(num), memory: maybe(shape({ total: num, used: num })), disk: maybe(shape({ total: num, free: num })), battery: maybe(num) }),
  usage: shape({ problems, items: listOf(shape({ agent: text, at: maybe(num), limits: listOf(shape({ at: maybe(num), name: text, only: maybe(text), used: num, resets: maybe(num) })), tokens: maybe(shape({ in: num, cached: num, out: num, sessions: num, whole: flag })) })) }),
  notes: shape({ problems, items: listOf(shape({ project: text, path: text, text: maybe(text), at: maybe(num), mark: maybe(text), long: flag, told: listOf(text) })) }),
  team: shape({ problems, items: listOf(shape({ project: text, path: text, may: maybe(text) })), links: listOf(shape({ agent: text, state: text })) }),
  board: shape({ problems, items: listOf(shape({ project: text, path: text, channel: maybe(text), on: maybe(text) })), links: listOf(shape({ agent: text, tools: text, hooks: text, heard: maybe(num) })) }),
  ai: shape({ problems, items: listOf(shape({ name: text, kind: text, state: text, reads: flag, writes: flag, edits: maybe(text), detail: maybe(text), install: maybe((v) => text(v) && /^https:\/\/[\w.-]+\//.test(v)) })), models: listOf(shape({ server: text, model: text })) }),
  activity: shape({ problems, items: listOf(shape({ source: text, id: text, kind: maybe(text), name: maybe(text), since: maybe(num), moved: maybe(num) })) }),
  claude: sessions, codex: sessions, mistral: sessions, others: sessions, git: shape({ items: listOf(repo), problems }),
  work: maybe(shape({ queue: maybe(text), problems,
    orders: maybe(listOf(shape({ id: text, status: text, lane: maybe(text), title: maybe(text) }))),
    lanes: maybe(listOf(shape({ lane: text, status: text, at: time, open: maybe(listOf(text)) }))),
    blocked: maybe(listOf(shape({ what: text, waiters: listOf(text), at: time }))) })),
}
export const SOURCES = Object.keys(DATA)
const known = (s) => SOURCES.includes(s)
/** The message, or null when it is none. Wrong `data` is returned as that source's error. */
export function checked(m) {
  if (!m || typeof m !== 'object') return null
  if (m.type === 'beat') return { type: 'beat' }
  if (m.type === 'hello') return shape({ host: text, agents: listOf(text), canStart: maybe(listOf(text)), room: maybe(num), board: maybe(flag), platform: maybe(text), limits: maybe((l) => typeof l === 'object' && Object.values(l).every(Number.isFinite)) })(m) ? { type: 'hello', host: m.host, platform: m.platform || '', agents: m.agents, canStart: m.canStart ?? null, room: m.room ?? null, board: m.board ?? null, limits: { ...m.limits } } : null
  if (m.type === 'reply') return text(m.req) ? { type: 'reply', req: m.req, error: text(m.error) ? m.error.slice(0, 300) : null, ...(m.found === false ? { found: false } : shape({ state: text, at: num, error: maybe(text) })(m.found) ? { found: { state: m.found.state, at: m.found.at, error: m.found.error?.slice(0, 300) || null } } : {}), ...(text(m.brief) ? { brief: m.brief.slice(0, 1000) } : {}) } : null
  if (m.type === 'board') return text(m.id) && m.what && typeof m.what === 'object' ? { type: 'board', id: m.id, what: m.what } : null // hub/board.mjs looks at each part of it
  if (m.type === 'check') return known(m.source) ? { type: 'check', source: m.source } : null
  if (m.type !== 'data' || !known(m.source)) return null
  if (text(m.error)) return { type: 'data', source: m.source, error: m.error.slice(0, 300) }
  return DATA[m.source](m.data) ? { type: 'data', source: m.source, data: m.data ?? null } : { type: 'data', source: m.source, error: `The answer from "${m.source}" was not in the expected form` }
}
