// A made-up computer, to see the board without any agent:  SWARM_CONFIG=examples/demo.json npm start
if (process.argv[2] === 'network') { // what a look and a scan of the made-up network find: the hub's "networkCommand"
  const pc = { name: 'Bakery till', address: '10.0.0.21', services: ['Remote login (SSH)', 'File sharing'], from: ['Scan'] }, mini = { name: 'Mac mini', host: 'mac-mini.local', address: '10.0.0.14', services: ['Remote login (SSH)', 'Screen sharing'], from: ['Bonjour'] }
  const old = { name: 'Old laptop', host: 'old-laptop', address: '10.0.0.30', services: ['File sharing'], from: ['SSH settings'], problem: 'It was reached, but Node 20 or later was not found on it', todo: 'Install it there from nodejs.org, then try again' }
  const rest = [{ name: 'Router', address: '10.0.0.1', services: ['Web page'], from: ['Router'] }, { name: 'Hall printer', address: '10.0.0.40', services: ['Printing'], from: ['Bonjour'] }, { name: 'Meeting room TV', address: '10.0.0.51', services: ['AirPlay'], from: ['Bonjour'] }, { address: '10.0.0.77', services: [], from: ['Seen by this computer'] }]
  console.log(JSON.stringify([mini, old, ...rest, ...(process.argv[3] === 'scan' ? [pc, { address: '10.0.0.62', services: ['iPhone or iPad'], from: ['Scan'] }] : [])])); process.exit()
}
const uses = (project, channel, on) => ({ project, path: `/work/${project}`, channel, on })
const GB = 2 ** 30, which = process.argv[2] === 'desktop' ? 'desktop' : 'laptop', say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const ago = (min) => Date.now() - min * 60000, day = 1440
const chat = (agent, id, title, cwd, state, min, more) => ({ agent, id, title, cwd: `/work/${cwd}`, where: 'VS Code', state, at: ago(min), ...more })
const repo = (name, trees, branches = []) => ({ repo: `/work/${name}`, id: name, name, error: null,
  trees: trees.map(([folder, branch, changed, ahead, min]) => ({ path: `/work/${folder}`, branch, changed, ahead, at: ago(min), checked: Date.now() })),
  branches: branches.map(([branch, pushed, min, subject]) => ({ branch, pushed, at: ago(min), subject })) })
const task = (id, agent, title, cwd, state, min, more) => ({ id, agent, title, cwd: `/work/${cwd}`, mode: 'read', session: id, state, error: null, now: null, refused: [], last: '', at: ago(min), started: ago(min + 4), repeats: 0, from: null, verdict: null, turns: [], ...more })
const review = (id, agent, min, verdict, last) => task(id, agent, 'Review of dark-mode in bakery-site', 'bakery-site', 'done', min, { verdict, last, from: { kind: 'review', id: '/work/bakery-site', agent: '', title: 'dark-mode', group: 'g' },
  turns: [{ prompt: 'Review 6 changed files on dark-mode, compared with main (148 lines added, 31 removed)', answer: last }] })
const none = (project) => ({ project, path: `/work/${project}`, text: null, at: null, mark: null, long: false, told: [] })
const notes = (project, min, told, text) => ({ ...none(project), text, at: ago(min), mark: project, told })
const may = (project, m) => ({ project, path: `/work/${project}`, may: m })
const runs = (source, id, kind, name, since, moved) => ({ source, id, kind, name, since: kind && ago(since), moved: kind && ago(moved) })
const ai = (name, state, detail, edits, more = {}) => ({ name, kind: 'standard', state, reads: true, writes: true, edits, detail, install: null, ...more })
const AIS = (missing) => [ai('Claude', 'ready', 'claude', null), ai('Codex', 'ready', 'codex', null), ai('Gemini', missing.includes('Gemini') ? 'missing' : 'ready', 'gemini', null, { install: 'https://geminicli.com/docs/get-started/installation/' }), ai('Grok', missing.includes('Grok') ? 'missing' : 'ready', 'grok', null, { install: 'https://docs.x.ai/build/overview' }),
  ai('Meta', missing.includes('Meta') ? 'missing' : 'ready', 'muse', null, { install: 'https://dev.meta.ai/docs/muse-code' }), ai('Mistral', missing.includes('Mistral') ? 'missing' : 'ready', 'vibe', null, { install: 'https://docs.mistral.ai/mistral-vibe/introduction/install' })]
const DATA = {
  laptop: () => ({
    ai: { items: AIS(['Meta']), models: [], problems: [] }, activity: [runs('claude', 'demo-session-0a3f2a', null), runs('codex', 'demo-session-0d91c4', 'tests', 'npm test', 7, 0), runs('tasks', 'w1', null), runs('tasks', 'h1', null)],
    others: [chat('Grok', 'k', 'Grok in recipe-app', 'recipe-app', 'idle', 25, { where: 'terminal', last: 'It keeps no record that can be read here, so whether it works is told by its use of the processor' })],
    tasks: [task('w1', 'Codex', 'Draw the icons for the cake menu', 'bakery-site', 'working', 0, { session: 'demo-session-0e91c4', mode: 'edit', notes: true, now: 'Editing icons.svg', from: { kind: 'asked', source: 'claude', id: 'demo-session-0a3f2a', agent: 'Claude', title: '', group: null } }),
      task('w2', 'Mistral', 'List the pages without a French text', 'bakery-site', 'done', 14, { session: 'demo-session-0c77d0', last: 'Three pages have no French text: opening hours, birthday cakes and contact.', from: { kind: 'asked', source: 'claude', id: 'demo-session-0a3f2a', agent: 'Claude', title: '', group: null } }),
      review('r1', 'Codex', 6, 'changes needed', 'Verdict: changes needed\n\n1. Serious. settings.css, line 42: the price text is dark grey on black, so it cannot be read in dark mode. Use the light text colour there too.\n2. Minor. settings.js, line 18: the choice is lost when the page is loaded again. Save it.'), review('r2', 'Mistral', 8, 'ready', 'Verdict: ready\n\nNo problems were found.'),
      task('h1', 'Claude', 'Sort the cake photos by date', 'photo-album', 'working', 0, { mode: 'edit', notes: true, now: 'Editing sort.js', from: { kind: 'handoff', source: 'codex', id: 'z', agent: 'Codex', title: 'Sort the cake photos by date', group: null } })],
    team: { items: [may('bakery-site', 'edit'), may('recipe-app', 'read'), may('newsletter', null)], links: [{ agent: 'Claude', state: 'on' }, { agent: 'Codex', state: 'off' }], problems: [] },
    board: { items: [uses('bakery-site', 'ba4e000000000001', 'here'), uses('recipe-app', 'ba4e000000000003', null), uses('newsletter', 'ba4e000000000004', null)], links: [{ agent: 'Claude', tools: 'on', hooks: 'on', heard: ago(6) }, { agent: 'Codex', tools: 'on', hooks: 'on', heard: ago(21) }], problems: [] },
    usage: [{ agent: 'Claude', at: ago(12), limits: [{ name: '5 hours', only: null, used: 46, resets: Date.now() + 2.4 * 3600000 }, { name: 'week', only: null, used: 63, resets: Date.now() + 3.2 * 86400000 }], tokens: { in: 2140000, cached: 38200000, out: 312000, sessions: 6, whole: false } },
      { agent: 'Codex', at: ago(3), limits: [{ name: 'week', only: null, used: 92, resets: Date.now() + 1.3 * 86400000 }], tokens: { in: 860000, cached: 9400000, out: 71000, sessions: 4, whole: false } }, { agent: 'Mistral', at: null, limits: [], tokens: { in: 75000, cached: 340000, out: 16000, sessions: 2, whole: true } }],
    claude: [chat('Claude', 'demo-session-0a3f2a', 'Add dark mode to the settings page', 'bakery-site', 'working', 0, { now: 'Editing settings.css' }),
      chat('Claude', 'b', 'Which day should the bakery newsletter go out?', 'newsletter', 'needs you', 4, { last: 'Friday is when most people read it. Saturday is when the bakery is busiest. Which one?' }),
      chat('Claude', 'c', 'Explain how sign-in works', 'bakery-site', 'idle', 38, { compacted: 1, last: 'Sign-in starts in auth.js. It checks the session cookie first.' }),
      chat('Claude', 'l', 'Plan the summer menu page', 'bakery-site', 'idle', 9, { compacted: 5, last: 'The page has three parts now. Shall I add the ice cream list next?' })],
    codex: [chat('Codex', 'demo-session-0d91c4', 'Make the search faster', 'recipe-app', 'working', 1, { now: 'Running the search tests' }), chat('Codex', 'e', 'Fix the broken link on the home page', 'bakery-site', 'done', 95, { last: 'The link now goes to the help page. All tests pass.' })],
    mistral: [chat('Mistral', 'demo-session-0f77d0', 'Translate the welcome mail', 'newsletter', 'idle', 52, { last: 'The French and Spanish versions are in the mails folder.' })],
    git: [repo('bakery-site', [['bakery-site', 'dark-mode', 6, 0, 130]], [['faster-menu', false, 3 * day, 'Load the cake menu in one request']]), repo('recipe-app', [['recipe-app', 'main', 0, 2, 200]]), repo('newsletter', [['newsletter', 'main', 3, 0, 2 * day]], [['pdf-export', true, 6 * day, 'Save a newsletter as PDF']])],
    notes: [notes('bakery-site', 6, ['CLAUDE.md', 'AGENTS.md'], `# Notes for agents

## About this project

- The website of the bakery: cake menu, opening hours, orders.

## Decisions

- 2030-05-02: Colours live in colours.css only. Never write a colour in another file.
- 2030-05-06: Dark mode follows the visitor's system, with a switch in the settings.

## Rules

- Prices always show two digits after the point.

## Known problems

- The cake menu loads slowly on old phones. The branch faster-menu is for that.

## What is left

- 2030-05-07: The price text cannot be read in dark mode yet.
`), notes('recipe-app', 200, [], '# Notes for agents\n\n- 2030-05-01: Search uses the small index, not the full text.\n- Run the search tests before every commit.\n'), none('newsletter')],
    docs: [{ project: 'bakery-site', path: '/work/bakery-site', files: [{ name: 'README.md', at: ago(300) }, { name: 'docs/colours.md', at: ago(130) }] }],
    work: { queue: 'demo', problems: [], orders: [{ id: 'CAKE-1', status: 'building', lane: null, title: 'A page for birthday cakes' }, { id: 'CAKE-2', status: 'pending', lane: null, title: 'Show the opening hours' }, { id: 'CAKE-3', status: 'pending', lane: null, title: 'Photos of the new cupcakes' }, { id: 'BREAD-7', status: 'pending', lane: null, title: 'Share a recipe with a friend' }],
      lanes: [], blocked: [{ what: 'The cupcakes are not photographed yet', waiters: ['CAKE-3'], at: ago(45) }] } }),
  desktop: () => ({
    ai: { items: [...AIS(['Grok', 'Gemini', 'Meta', 'Mistral']), ai('Home model', 'ready', 'qwen3-coder:30b, Ollama', null, { kind: 'model' })], models: [{ server: 'ollama', model: 'gpt-oss:20b' }], problems: [] },
    activity: [runs('claude', 'demo-session-0g5be7', 'tests', 'npm test', 24, 0), runs('codex', 'i', 'build', 'npm install', 22, 19), runs('tasks', 'm1', null)], others: [],
    tasks: [task('m1', 'Home model', 'Name the cake photos after what is on them', 'cake-names', 'working', 0, { mode: 'edit', now: 'Editing names.json' })],
    claude: [chat('Claude', 'demo-session-0g5be7', 'Write tests for the cake photo importer', 'cake-photos', 'working', 23, { compacted: 4, now: 'Running npm test' }), chat('Claude', 'h', 'Clean up old thumbnails', 'cake-photos', 'done', 190, { last: 'Removed 212 unused files, after a list you approved.' })],
    codex: [chat('Codex', 'i', 'Upgrade the build tools', 'cake-photos-build', 'working', 22, { now: 'Running npm install' })], mistral: [],
    git: [repo('cake-photos', [['cake-photos', 'importer-tests', 4, 1, 75], ['cake-photos-build', 'new-build', 11, 0, day]])],
    board: { items: [uses('cake-photos', 'ba4e000000000002', 'here')], links: [{ agent: 'Claude', tools: 'on', hooks: 'on', heard: ago(12) }, { agent: 'Codex', tools: 'off', hooks: 'off', heard: null }], problems: [] },
    notes: [none('cake-photos')], team: { items: [may('cake-photos', null)], links: [{ agent: 'Claude', state: 'off' }, { agent: 'Codex', state: 'off' }], problems: [] },
    docs: [{ project: 'cake-photos', path: '/work/cake-photos', files: [{ name: 'README.md', at: ago(75) }] }], work: null }),
}
const HEALTH = {
  laptop: { system: 'macOS 15.5', node: '22.14.0', hub: '', up: ago(4 * day), cores: 10, cpu: 35, memory: { total: 32 * GB, used: 19 * GB }, disk: { total: 994 * GB, free: 412 * GB }, battery: 64 },
  desktop: { system: 'Ubuntu 24.04', node: '22.14.0', hub: '', up: ago(31 * day), cores: 24, cpu: 80, memory: { total: 64 * GB, used: 41 * GB }, disk: { total: 1900 * GB, free: 730 * GB }, battery: null },
}
const CAN = { laptop: ['Claude', 'Codex', 'Gemini', 'Grok', 'Mistral'], desktop: ['Claude', 'Codex', 'Home model'] }
const now = () => { say({ type: 'data', source: 'health', data: HEALTH[which] }); for (const [source, d] of Object.entries({ tasks: [], usage: [], ...DATA[which]() })) say({ type: 'data', source, data: ['work', 'team', 'board', 'ai'].includes(source) ? d : { items: d, problems: [] } }) }
say({ type: 'hello', room: 3, board: true, host: which, platform: 'darwin', agents: CAN[which], canStart: CAN[which], limits: { ai: 60000, activity: 60000, others: 60000, usage: 60000, tasks: 60000, health: 60000, claude: 60000, codex: 60000, mistral: 60000, git: 60000, docs: 60000, notes: 60000, team: 60000, board: 60000, work: 60000 } })
now(); setInterval(now, 10000); setInterval(() => say({ type: 'beat' }), 2000); let asked = ''; process.stdin.setEncoding('utf8').on('end', () => process.exit()).on('data', (d) => { asked += d; const l = asked.split('\n'); asked = l.pop(); for (const x of l) say({ type: 'reply', req: JSON.parse(x).req, error: null }) }) // the hub sends the message board
