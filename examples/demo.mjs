// A made-up computer, to see the board without any agent:  AGENT_HUB_CONFIG=examples/demo.json npm start
if (process.argv[2] === 'network') { // what a look and a scan of the made-up network find: the hub's "networkCommand"
  const pc = { name: 'Office PC', address: '10.0.0.21', services: ['Remote login (SSH)', 'File sharing'], from: ['Scan'] }, mini = { name: 'Mac mini', host: 'mac-mini.local', address: '10.0.0.14', services: ['Remote login (SSH)', 'Screen sharing'], from: ['Bonjour'] }
  const old = { name: 'Old laptop', host: 'old-laptop', address: '10.0.0.30', services: ['File sharing'], from: ['SSH settings'], problem: 'It was reached, but Node 20 or later was not found on it', todo: 'Install it there from nodejs.org, then try again' }
  const rest = [{ name: 'Router', address: '10.0.0.1', services: ['Web page'], from: ['Router'] }, { name: 'Hall printer', address: '10.0.0.40', services: ['Printing'], from: ['Bonjour'] }, { name: 'Meeting room TV', address: '10.0.0.51', services: ['AirPlay'], from: ['Bonjour'] }, { address: '10.0.0.77', services: [], from: ['Seen by this computer'] }]
  console.log(JSON.stringify([mini, old, ...rest, ...(process.argv[3] === 'scan' ? [pc, { address: '10.0.0.62', services: ['iPhone or iPad'], from: ['Scan'] }] : [])])); process.exit()
}
const GB = 2 ** 30, which = process.argv[2] === 'studio' ? 'studio' : 'laptop', say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const ago = (min) => Date.now() - min * 60000, day = 1440
const chat = (agent, id, title, cwd, state, min, more) => ({ agent, id, title, cwd: `/work/${cwd}`, where: 'VS Code', state, at: ago(min), ...more })
const repo = (name, trees, branches = []) => ({ repo: `/work/${name}`, id: name, name, error: null,
  trees: trees.map(([folder, branch, changed, ahead, min]) => ({ path: `/work/${folder}`, branch, changed, ahead, at: ago(min), checked: Date.now() })),
  branches: branches.map(([branch, pushed, min, subject]) => ({ branch, pushed, at: ago(min), subject })) })
const DATA = {
  laptop: () => ({
    claude: [chat('Claude', 'a', 'Add dark mode to the settings page', 'web-shop', 'working', 0, { now: 'Editing settings.css' }),
      chat('Claude', 'b', 'Which date format should the invoice use?', 'invoices', 'needs you', 4, { last: 'Should dates follow the customer\'s country, or always be written as 2026-01-31?' }),
      chat('Claude', 'c', 'Explain how sign-in works', 'web-shop', 'idle', 38, { last: 'Sign-in starts in auth.js. It checks the session cookie first.' })],
    codex: [chat('Codex', 'd', 'Make the search faster', 'recipe-app', 'working', 1, { now: 'Running the search tests' }), chat('Codex', 'e', 'Fix the broken link on the home page', 'web-shop', 'done', 95, { last: 'The link now goes to the help page. All tests pass.' })],
    mistral: [chat('Mistral', 'f', 'Translate the welcome mail', 'invoices', 'idle', 52, { last: 'The French and Spanish versions are in the mails folder.' })],
    git: [repo('web-shop', [['web-shop', 'dark-mode', 6, 0, 130]], [['faster-checkout', false, 3 * day, 'Load the cart in one request']]), repo('recipe-app', [['recipe-app', 'main', 0, 2, 200]]), repo('invoices', [['invoices', 'main', 3, 0, 2 * day]], [['pdf-export', true, 6 * day, 'Export an invoice as PDF']])],
    docs: [{ project: 'web-shop', path: '/work/web-shop', files: [{ name: 'README.md', at: ago(300) }, { name: 'docs/colours.md', at: ago(130) }] }],
    work: { queue: 'demo', problems: [], orders: [{ id: 'SHOP-14', status: 'building', lane: 'a', title: 'Gift cards' }, { id: 'SHOP-15', status: 'pending', lane: null, title: 'Show delivery times' }, { id: 'SHOP-16', status: 'pending', lane: null, title: 'Save a cart for later' }, { id: 'APP-7', status: 'pending', lane: null, title: 'Share a recipe' }],
      lanes: [{ lane: 'a', status: 'on', at: ago(20), open: ['SHOP-14'] }], blocked: [{ what: 'Payment test account has expired', waiters: ['SHOP-15'], at: ago(45) }] } }),
  studio: () => ({
    claude: [chat('Claude', 'g', 'Write tests for the photo importer', 'photo-tools', 'working', 0, { now: 'Running npm test' }), chat('Claude', 'h', 'Clean up old thumbnails', 'photo-tools', 'done', 190, { last: 'Removed 212 unused files, after a list you approved.' })],
    codex: [chat('Codex', 'i', 'Upgrade the build tools', 'photo-tools-build', 'working', 22, { now: 'Running npm install' })], mistral: [],
    git: [repo('photo-tools', [['photo-tools', 'importer-tests', 4, 1, 75], ['photo-tools-build', 'new-build', 11, 0, day]])],
    docs: [{ project: 'photo-tools', path: '/work/photo-tools', files: [{ name: 'README.md', at: ago(75) }] }], work: null }),
}
const HEALTH = {
  laptop: { system: 'macOS 15.5', node: '22.14.0', hub: '', up: ago(4 * day), cores: 10, cpu: 35, memory: { total: 32 * GB, used: 19 * GB }, disk: { total: 994 * GB, free: 412 * GB }, battery: 64 },
  studio: { system: 'Ubuntu 24.04', node: '22.14.0', hub: '', up: ago(31 * day), cores: 24, cpu: 80, memory: { total: 64 * GB, used: 41 * GB }, disk: { total: 1900 * GB, free: 730 * GB }, battery: null },
}
const now = () => { say({ type: 'data', source: 'health', data: HEALTH[which] }); for (const [source, d] of Object.entries({ tasks: [], ...DATA[which]() })) say({ type: 'data', source, data: source === 'work' ? d : { items: d, problems: [] } }) }
say({ type: 'hello', host: which, platform: 'darwin', agents: ['Claude', 'Codex', 'Mistral'], canStart: [], limits: { tasks: 60000, health: 60000, claude: 60000, codex: 60000, mistral: 60000, git: 60000, docs: 60000, work: 60000 } })
now(); setInterval(now, 10000); setInterval(() => say({ type: 'beat' }), 2000); process.stdin.on('end', () => process.exit()).resume()
