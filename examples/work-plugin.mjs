// A work plug-in prints one JSON object. Replace the sample with a read of your own queue, issue tracker or build system.
console.log(JSON.stringify({
  queue: 'sample', // computers that name the same queue share it, and its orders are shown once
  orders: [{ id: 'TASK-1', status: 'building', lane: 'a', title: 'A sample order' }, { id: 'TASK-2', status: 'pending', lane: null, title: 'Another one' }],
  lanes: [{ lane: 'a', status: 'on', at: new Date().toISOString(), open: ['TASK-1'] }],
  blocked: [{ what: 'tests failing on main', waiters: ['TASK-2'], at: null }],
  problems: [], // anything that could not be read, as text
}))
