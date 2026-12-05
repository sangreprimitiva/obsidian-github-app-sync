const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');
const { webcrypto } = require('node:crypto');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
// Desktop and mobile expose browser timers on window; mocks remain in memory.
globalThis.window = globalThis;

const originalLoad = Module._load;
let requestUrlImpl = async () => { throw new Error('Network disabled in test'); };
class MockFile { constructor(path) { this.path = path; this.extension = path.split('.').pop(); } }
Module._load = function (name, parent, isMain) {
  if (name === 'obsidian') return {
    Plugin: class {}, PluginSettingTab: class {}, Setting: class {}, Modal: class {}, Notice: class {}, TFile: MockFile,
    requestUrl: options => requestUrlImpl(options),
    arrayBufferToBase64: b => Buffer.from(b).toString('base64'),
    base64ToArrayBuffer: s => Uint8Array.from(Buffer.from(s, 'base64')).buffer
  };
  return originalLoad.call(this, name, parent, isMain);
};
const helpers = require('../.test-build/plugin.cjs');
const Plugin = helpers.Plugin;
Module._load = originalLoad;
const { parseRepo, included, planSync, blobSha } = helpers;

test('a cached GitHub ref cannot delete a note immediately after publication', async () => {
  const notePath = '2026-12-05-16-02-03.md';
  const note = Buffer.from('# Una idea nueva\n');
  const noteSha = await blobSha(note);
  const local = new Map([[notePath, note]]);
  const cache = new Map(), requests = [], deleted = [];
  let remoteHead = 'before-publication';
  const previousTransport = requestUrlImpl;
  requestUrlImpl = async options => {
    assert.equal(options.method, 'GET', 'A published, unchanged note requires no remote writes');
    requests.push(options);
    // Model Electron's URL cache: a mutable ref response remains fresh even
    // after a different URL publishes a newer commit. A distinct GET URL is
    // required, including on transports that ignore Cache-Control.
    if (cache.has(options.url)) return { status: 200, json: cache.get(options.url) };
    const url = new URL(options.url);
    let json;
    if (url.pathname === '/repos/owner/repo') json = { private: true };
    else if (url.pathname.endsWith('/git/ref/heads/main')) json = { object: { sha: remoteHead } };
    else if (url.pathname.includes('/git/commits/')) json = { tree: { sha: url.pathname.split('/').pop() } };
    else if (url.pathname.includes('/git/trees/')) json = { truncated: false, tree:
      url.pathname.endsWith('/after-publication') ? [{ path: notePath, sha: noteSha, type: 'blob', mode: '100644', size: note.length }] : [] };
    else throw new Error(`Unexpected request: ${url.pathname}`);
    cache.set(options.url, json);
    return { status: 200, json };
  };
  try {
    const plugin = Object.create(Plugin.prototype);
    plugin.settings = { repoUrl: 'owner/repo' };
    plugin.state = { repoKey: 'owner/repo', files: { [notePath]: noteSha }, conflicts: [] };
    plugin.accessToken = async () => 'fake-test-token';
    plugin.persist = async () => {};
    plugin.localSnapshot = async () => ({
      files: Object.fromEntries(await Promise.all([...local].map(async ([path, bytes]) => [path, await blobSha(bytes)]))),
      bytes: Object.fromEntries(local)
    });
    plugin.deleteLocal = async path => { deleted.push(path); local.delete(path); return true; };
    const repo = { owner: 'owner', repo: 'repo' };
    assert.equal(Object.keys((await plugin.remoteSnapshot(repo)).files).length, 0);
    // Publication succeeded and the sync base now knows the new note. A stale
    // cached ref would falsely classify the preceding snapshot as its deletion.
    remoteHead = 'after-publication';
    await plugin.syncOnce();
    assert.deepEqual(deleted, [], 'The note must survive a sync immediately after publication');
    assert.equal(local.get(notePath), note);
    assert.equal(plugin.state.files[notePath], noteSha);
    const refs = requests.filter(request => new URL(request.url).pathname.endsWith('/git/ref/heads/main'));
    assert.equal(refs.length, 2);
    assert.notEqual(refs[0].url, refs[1].url, 'Mutable ref reads must use distinct URLs');
    assert.ok(refs.every(request => new URL(request.url).searchParams.has('_github_app_sync')));
    assert.ok(requests.every(request => request.headers['Cache-Control'] === 'no-cache'));
    assert.ok(requests.filter(request => new URL(request.url).pathname.includes('/git/trees/'))
      .every(request => new URL(request.url).searchParams.get('recursive') === '1'), 'Existing query parameters must remain intact');
  } finally { requestUrlImpl = previousTransport; }
});

test('cache protection preserves GitHub write URLs and payloads', async () => {
  const previousTransport = requestUrlImpl;
  const requests = [];
  requestUrlImpl = async options => { requests.push(options); return { status: 200, json: { ok: true } }; };
  try {
    const plugin = Object.create(Plugin.prototype);
    plugin.accessToken = async () => 'fake-test-token';
    for (const method of ['POST', 'PATCH']) {
      const path = `/repos/owner/repo/git/${method === 'POST' ? 'commits' : 'refs/heads/main'}`;
      const body = { sha: 'published-commit', force: false };
      assert.deepEqual(await plugin.api(method, path, body), { ok: true });
      const request = requests.at(-1);
      assert.equal(request.url, `https://api.github.com${path}`);
      assert.equal(request.method, method);
      assert.deepEqual(JSON.parse(request.body), body);
      assert.equal(request.headers['Cache-Control'], undefined);
    }
  } finally { requestUrlImpl = previousTransport; }
});

test('repo URL and scope validation', () => {
  assert.deepEqual(parseRepo('https://github.com/ExampleAccount/Vault.git'), { owner: 'ExampleAccount', repo: 'Vault', key: 'exampleaccount/vault' });
  assert.throws(() => parseRepo('https://github.com/other/repo/tree/main'));
  assert.equal(included('04 Pedidos/Encargo.md'), true);
  assert.equal(included('.obsidian/plugins/github-app-sync/main.js'), true);
  assert.equal(included('.obsidian/plugins/github-app-sync/data.json'), false);
  assert.equal(included('.obsidian/workspace.json'), false);
  assert.equal(included('Entrega/Vault.zip'), false);
  assert.equal(included('../secret'), false);
});

test('Git blob hash matches known SHA-1', async () => {
  const bytes = new TextEncoder().encode('test content\n');
  assert.equal(await blobSha(bytes.buffer), 'd670460b4b4aece5915caf5c68d12f560a9fe3e4');
});

test('first sync merges disjoint local and remote files', () => {
  const plan = planSync({}, { 'LEEME.md': 'a' }, { 'README.md': 'b' });
  assert.deepEqual(plan.upload, ['LEEME.md']);
  assert.deepEqual(plan.download, ['README.md']);
  assert.deepEqual(plan.conflicts, []);
});

test('subsequent sync propagates each one-sided change and deletion', () => {
  const base = { 'local.md': 'a', 'remote.md': 'b', 'gone-here.md': 'c', 'gone-there.md': 'd' };
  const local = { 'local.md': 'a2', 'remote.md': 'b', 'gone-there.md': 'd' };
  const remote = { 'local.md': 'a', 'remote.md': 'b2', 'gone-here.md': 'c' };
  const plan = planSync(base, local, remote);
  assert.deepEqual(plan.upload, ['local.md']);
  assert.deepEqual(plan.download, ['remote.md']);
  assert.deepEqual(plan.removeRemote, ['gone-here.md']);
  assert.deepEqual(plan.removeLocal, ['gone-there.md']);
  assert.deepEqual(plan.conflicts, []);
});

test('simultaneous changes are not overwritten', () => {
  const plan = planSync({ 'pedido.md': 'old' }, { 'pedido.md': 'pc' }, { 'pedido.md': 'phone' });
  assert.deepEqual(plan.conflicts, [{ path: 'pedido.md', base: 'old', local: 'pc', remote: 'phone' }]);
  assert.equal(plan.upload.length + plan.download.length + plan.removeLocal.length + plan.removeRemote.length, 0);
});

test('conflict decision can use either side, including deletions', () => {
  assert.deepEqual(planSync({ 'x.md': 'remote' }, { 'x.md': 'local' }, { 'x.md': 'remote' }).upload, ['x.md']);
  assert.deepEqual(planSync({ 'x.md': 'local' }, { 'x.md': 'local' }, { 'x.md': 'remote' }).download, ['x.md']);
  assert.deepEqual(planSync({ 'x.md': 'remote' }, {}, { 'x.md': 'remote' }).removeRemote, ['x.md']);
  assert.deepEqual(planSync({ 'x.md': 'local' }, { 'x.md': 'local' }, {}).removeLocal, ['x.md']);
});

test('first REST sync handles GitHub folder entries and downloads README', async () => {
  const bytes = new Map([['LEEME.md', Buffer.from('Vault local\n')], ['04 Pedidos/Encargo.md', Buffer.from('Pedido local\n')]]);
  const remoteBlobs = new Map();
  const readme = Buffer.from('# Repo\n');
  const readmeSha = await blobSha(readme);
  remoteBlobs.set(readmeSha, readme);
  const trees = new Map([['t0', { 'README.md': readmeSha }]]);
  const commits = new Map([['h0', 't0']]);
  let head = 'h0', next = 1, rejectedFastForward = false;
  const adapter = {
    async list(path) {
      const files = [...bytes.keys()].filter(p => !path ? !p.includes('/') : p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'));
      const folders = [...new Set([...bytes.keys()].filter(p => !path ? p.includes('/') : p.startsWith(`${path}/`) && p.slice(path.length + 1).includes('/')).map(p => !path ? p.split('/')[0] : `${path}/${p.slice(path.length + 1).split('/')[0]}`))];
      return { files, folders };
    },
    async readBinary(path) { return Uint8Array.from(bytes.get(path)).buffer; },
    async exists(path) { return bytes.has(path) || [...bytes.keys()].some(p => p.startsWith(`${path}/`)); },
    async mkdir() {},
    async writeBinary(path, buffer) { bytes.set(path, Buffer.from(buffer)); },
    async remove(path) { bytes.delete(path); }
  };
  const plugin = Object.create(Plugin.prototype);
  plugin.settings = { repoUrl: 'owner/repo', clientId: 'test', autoSync: false };
  plugin.state = { repoKey: '', files: {}, conflicts: [], lastSync: '', lastError: '' };
  plugin.app = { vault: { adapter, getAbstractFileByPath: () => null, create: async (p, s) => bytes.set(p, Buffer.from(s)), createBinary: async (p, b) => bytes.set(p, Buffer.from(b)) } };
  plugin.hasToken = () => true;
  plugin.persist = async () => {};
  plugin.api = async (method, path, body) => {
    if (method === 'GET' && path === '/repos/owner/repo') return { private: true };
    if (method === 'GET' && path.endsWith('/git/ref/heads/main')) return { object: { sha: head } };
    if (method === 'GET' && path.includes('/git/commits/')) return { tree: { sha: commits.get(path.split('/').pop()) } };
    if (method === 'GET' && path.includes('/git/trees/')) {
      const tree = trees.get(path.split('/').pop().split('?')[0]);
      const folders = [...new Set(Object.keys(tree).flatMap(p => p.includes('/') ? [p.split('/')[0]] : []))];
      return { truncated: false, tree: [
        ...folders.map(p => ({ path: p, type: 'tree', mode: '040000' })),
        ...Object.entries(tree).map(([p, sha]) => ({ path: p, sha, type: 'blob', mode: '100644' }))
      ] };
    }
    if (method === 'GET' && path.includes('/git/blobs/')) return { encoding: 'base64', content: remoteBlobs.get(path.split('/').pop()).toString('base64') };
    if (method === 'POST' && path.endsWith('/git/blobs')) {
      const buffer = Buffer.from(body.content, 'base64'), sha = await blobSha(buffer);
      remoteBlobs.set(sha, buffer); return { sha };
    }
    if (method === 'POST' && path.endsWith('/git/trees')) {
      const map = { ...trees.get(body.base_tree) };
      for (const item of body.tree) { if (item.sha) map[item.path] = item.sha; else delete map[item.path]; }
      const sha = `t${next++}`; trees.set(sha, map); return { sha };
    }
    if (method === 'POST' && path.endsWith('/git/commits')) {
      assert.deepEqual(body.parents, [head]); const sha = `h${next++}`; commits.set(sha, body.tree); return { sha };
    }
    if (method === 'PATCH' && path.endsWith('/git/refs/heads/main')) {
      if (!rejectedFastForward) {
        rejectedFastForward = true;
        const error = new Error('Update is not a fast forward (HTTP 422).');
        error.status = 422;
        error.retryable = true;
        throw error;
      }
      head = body.sha; return { object: { sha: head } };
    }
    throw new Error(`Unexpected API call: ${method} ${path}`);
  };
  await plugin.sync(false);
  assert.equal(rejectedFastForward, true);
  assert.equal(plugin.state.lastError, '');
  assert.equal(bytes.get('README.md').toString(), '# Repo\n');
  assert.equal(trees.get(commits.get(head))['LEEME.md'], await blobSha(bytes.get('LEEME.md')));
  assert.equal(plugin.state.conflicts.length, 0);
  assert.equal(Object.keys(plugin.state.files).length, 3);

  bytes.set('LEEME.md', Buffer.from('Cambio en la PC\n'));
  const changedOnGitHub = Buffer.from('Cambio en el celular\n');
  const changedSha = await blobSha(changedOnGitHub);
  remoteBlobs.set(changedSha, changedOnGitHub);
  trees.set('tExternal', { ...trees.get(commits.get(head)), 'LEEME.md': changedSha });
  commits.set('hExternal', 'tExternal'); head = 'hExternal';
  await plugin.sync(false);
  assert.equal(plugin.state.conflicts.length, 1);
  assert.equal(bytes.get('LEEME.md').toString(), 'Cambio en la PC\n');
  assert.equal(trees.get(commits.get(head))['LEEME.md'], changedSha);

  await plugin.resolveConflict(plugin.state.conflicts[0], 'remote');
  assert.equal(plugin.state.conflicts.length, 0);
  assert.equal(bytes.get('LEEME.md').toString(), 'Cambio en el celular\n');
  const backups = [...bytes.entries()].filter(([path]) => path.startsWith('.github-app-sync-backups/'));
  assert.ok(backups.some(([path, buffer]) => path.includes('/conflict-local/') && buffer.toString() === 'Cambio en la PC\n'));
  assert.ok(backups.some(([path, buffer]) => path.includes('/conflict-github/') && buffer.toString() === 'Cambio en el celular\n'));
});

test('Markdown downloads preserve CRLF bytes and refuse concurrent local edits', async () => {
  let content = Buffer.from('Anterior\r\n');
  const plugin = Object.create(Plugin.prototype);
  const file = new MockFile('nota.md');
  let writes = 0, reads = 0, concurrent = false;
  const backups = [];
  plugin.backup = async (path, bytes) => backups.push(Buffer.from(bytes));
  plugin.ensureParent = async () => {};
  plugin.app = { vault: {
    adapter: { exists: async () => true, readBinary: async () => {
      if (concurrent && ++reads === 2) content = Buffer.from('Editado durante la descarga\r\n');
      return Uint8Array.from(content).buffer;
    } },
    getAbstractFileByPath: () => file,
    modify: async () => { throw new Error('Text writes would normalize line endings'); },
    modifyBinary: async (_, buffer) => { writes++; content = Buffer.from(buffer); }
  } };
  const expected = await blobSha(content);
  const downloaded = Buffer.from('Nuevo\r\nOtra línea\r\n');
  assert.equal(await plugin.writeLocal('nota.md', downloaded, expected), true);
  assert.deepEqual(content, downloaded);
  assert.equal(await blobSha(content), await blobSha(downloaded));
  assert.equal(backups[0].toString(), 'Anterior\r\n');
  concurrent = true;
  assert.equal(await plugin.writeLocal('nota.md', Buffer.from('Remoto\n'), await blobSha(content)), false);
  assert.equal(content.toString(), 'Editado durante la descarga\r\n');
  assert.equal(writes, 1);
  assert.equal(plugin.applying, false);
});

test('portable paths and credentials are protected', () => {
  const { safePath, validatePortablePaths } = helpers;
  for (const path of ['CON.md', 'folder/NUL.txt', 'note. ', '../note.md', 'C:/note.md']) assert.equal(safePath(path), false);
  for (const path of ['.env', 'nested/.ssh/id_rsa', 'credentials.json', '.github-app-sync-tools/test.js', '.github-app-sync-backups/old/note.md']) assert.equal(included(path), false);
  assert.throws(() => validatePortablePaths(['Notas/a.md', 'notas/b.md']));
  assert.throws(() => validatePortablePaths(['folder', 'folder/note.md']));
  assert.throws(() => parseRepo('owner/..'));
  assert.deepEqual(planSync({}, { '.env': 'secret' }, {} ).upload, []);
});

test('editing debounce uses configured seconds and queues changes while syncing', () => {
  const plugin = Object.create(Plugin.prototype);
  plugin.settings = { autoSync: true, repoUrl: 'owner/repo', debounceSeconds: 27 };
  plugin.hasToken = () => true;
  const originalTimer = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
  const delays = [], cleared = [];
  globalThis.setTimeout = (_, delay) => { delays.push(delay); return delays.length; };
  globalThis.clearTimeout = id => cleared.push(id);
  try {
    plugin.scheduleSync(); plugin.scheduleSync();
    assert.deepEqual(delays, [27000, 27000]);
    assert.deepEqual(cleared, [1]);
    plugin.busy = true; plugin.scheduleSync();
    assert.equal(plugin.dirty, true);
    assert.equal(delays.length, 2);
    plugin.busy = false; plugin.settings.autoSync = false; plugin.scheduleSync();
    assert.equal(delays.length, 2);
  } finally { globalThis.setTimeout = originalTimer; globalThis.clearTimeout = originalClear; }
});

test('periodic interval is configurable and disabling automatic sync clears pending timers', () => {
  const plugin = Object.create(Plugin.prototype);
  plugin.settings = { autoSync: true, intervalMinutes: 13 };
  plugin.state = { conflicts: [] };
  plugin.hasToken = () => true;
  plugin.registerInterval = id => id;
  const previousWindow = globalThis.window;
  const previousClear = globalThis.clearInterval, previousTimeoutClear = globalThis.clearTimeout;
  const delays = [], cleared = [], timeouts = [];
  globalThis.window = { setInterval: (_, delay) => { delays.push(delay); return 42; }, clearInterval: id => globalThis.clearInterval(id), clearTimeout: id => globalThis.clearTimeout(id) };
  globalThis.clearInterval = id => cleared.push(id);
  globalThis.clearTimeout = id => timeouts.push(id);
  try {
    plugin.resetInterval();
    assert.deepEqual(delays, [13 * 60000]);
    plugin.timer = 99; plugin.settings.autoSync = false; plugin.resetInterval();
    assert.deepEqual(cleared, [42]);
    assert.deepEqual(timeouts, [99]);
    assert.equal(plugin.timer, null);
    assert.equal(plugin.periodic, null);
  } finally {
    globalThis.window = previousWindow;
    globalThis.clearInterval = previousClear; globalThis.clearTimeout = previousTimeoutClear;
  }
});

test('outdated conflict decisions cannot replace a newer local version', async () => {
  const plugin = Object.create(Plugin.prototype);
  plugin.settings = { repoUrl: 'owner/repo' };
  const conflict = { path: 'note.md', base: 'ancestor', local: 'old-local', remote: 'remote' };
  plugin.state = { conflicts: [conflict], files: { 'note.md': 'ancestor' } };
  plugin.remoteSnapshot = async () => ({ files: { 'note.md': 'remote' } });
  plugin.localSnapshot = async () => ({ files: { 'note.md': 'new-local' } });
  plugin.hasToken = () => true;
  plugin.backup = async () => { throw new Error('Must not resolve a stale conflict'); };
  await assert.rejects(plugin.resolveConflict(conflict, 'remote'), /A version changed/);
  assert.equal(plugin.state.files['note.md'], 'ancestor');
  assert.deepEqual(plugin.state.conflicts, [conflict]);
  assert.equal(plugin.busy, false);
});

test('content comparison ignores CRLF and JSON formatting, but keeps genuine conflicts', async () => {
  const plugin = Object.create(Plugin.prototype);
  const blobs = new Map();
  const snapshot = async entries => {
    const files = {}, bytes = {};
    for (const [path, text] of Object.entries(entries)) {
      bytes[path] = Buffer.from(text); files[path] = await blobSha(bytes[path]);
      blobs.set(files[path], bytes[path]);
    }
    return { files, bytes };
  };
  plugin.downloadBlob = async (_, sha) => { assert.ok(blobs.has(sha)); return blobs.get(sha); };
  const local = await snapshot({ 'note.md': 'Hola\r\nMundo\r\n', 'config.json': '{"b":2, "a":1}\r\n', 'real.md': 'Edición PC\n' });
  const remote = await snapshot({ 'note.md': 'Hola\nMundo\n', 'config.json': '{\n  "a": 1,\n  "b": 2\n}\n', 'real.md': 'Edición móvil\n' });
  const base = await snapshot({ 'note.md': 'Hola\nMundo\n', 'config.json': '{"a":1,"b":2}', 'real.md': 'Original\n' });
  const plan = await plugin.contentPlan({}, base.files, local, remote);
  assert.deepEqual(plan.upload, []); assert.deepEqual(plan.download, []);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0].path, 'real.md');
  assert.equal(plan.conflicts[0].local, local.files['real.md']);
  assert.ok(plan.equivalent.includes('note.md'));
  assert.ok(plan.equivalent.includes('config.json'));
  const first = await plugin.contentPlan({}, {}, local, remote);
  assert.deepEqual(first.conflicts.map(c => c.path), ['real.md']);
  const edited = await snapshot({ 'note.md': 'Hola\r\nEditado\r\n' });
  assert.deepEqual((await plugin.contentPlan({}, base.files, edited, { files: { 'note.md': remote.files['note.md'] } })).upload, ['note.md']);
  const deleted = await plugin.contentPlan({}, { 'note.md': base.files['note.md'] }, { files: {}, bytes: {} }, { files: { 'note.md': local.files['note.md'] } });
  assert.deepEqual(deleted.removeRemote, ['note.md']);
  assert.deepEqual(deleted.conflicts, []);
});

test('binary files remain byte-sensitive', async () => {
  const { comparableBytes } = helpers;
  const bytes = Buffer.from([0xff, 0x0d, 0x0a, 0x00]);
  assert.equal(comparableBytes('photo.jpg', bytes), bytes);
  assert.equal(comparableBytes('invalid.md', bytes), bytes);
});

test('delivery baseline downloads newer remote notes and protects edits made before first sync', async () => {
  const seedBytes = Buffer.from('Nota del paquete\r\n');
  const remoteBytes = Buffer.from('Nota actualizada en GitHub\n');
  const seedSha = await blobSha(seedBytes), remoteSha = await blobSha(remoteBytes);
  for (const edited of [false, true]) {
    const plugin = Object.create(Plugin.prototype);
    let localBytes = edited ? Buffer.from('Nota editada antes de conectar\n') : seedBytes;
    plugin.settings = { repoUrl: 'owner/repo' };
    plugin.state = { repoKey: '', files: {}, conflicts: [] };
    plugin.api = async () => ({ private: true });
    plugin.persist = async () => {};
    plugin.remoteSnapshot = async () => ({ files: { 'note.md': remoteSha } });
    plugin.localSnapshot = async () => ({ files: { 'note.md': await blobSha(localBytes) }, bytes: { 'note.md': localBytes } });
    plugin.downloadBlob = async (_, sha) => {
      assert.ok([seedSha, remoteSha].includes(sha));
      return sha === seedSha ? seedBytes : remoteBytes;
    };
    plugin.app = { vault: { adapter: {
      exists: async path => path.endsWith('delivery-base.json'),
      readBinary: async () => Buffer.from(JSON.stringify({ files: { 'note.md': seedSha } }))
    } } };
    plugin.writeLocal = async (_, bytes, expected) => {
      assert.equal(expected, await blobSha(localBytes)); localBytes = bytes; return true;
    };
    await plugin.syncOnce();
    if (edited) {
      assert.equal(plugin.state.conflicts.length, 1);
      assert.equal(localBytes.toString(), 'Nota editada antes de conectar\n');
    } else {
      assert.equal(plugin.state.conflicts.length, 0);
      assert.deepEqual(localBytes, remoteBytes);
      assert.equal(plugin.state.files['note.md'], remoteSha);
    }
  }
});


test('fresh settings are unconfigured and lifecycle uses device-specific secret keys', async () => {
  assert.equal(helpers.DEFAULTS.repoUrl, ''); assert.equal(helpers.DEFAULTS.clientId, '');
  const hydrated = helpers.hydrate({ settings: { debounceSeconds: 0, intervalMinutes: 100 } });
  assert.equal(hydrated.settings.debounceSeconds, 15); assert.equal(hydrated.settings.intervalMinutes, 5);
  assert.match(hydrated.deviceId, /^[a-f0-9]{16}$/);
  const plugin = new Plugin();
  const saved = [], scheduled = [], cleared = [];
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  globalThis.window = { crypto: webcrypto, setInterval: (_, delay) => { scheduled.push(delay); return 73; }, clearInterval: id => cleared.push(id), clearTimeout() {} };
  globalThis.document = { hidden: false };
  try {
    plugin.app = { secretStorage: { getSecret: () => null }, vault: { on: () => ({}) }, workspace: { onLayoutReady() {} } };
    plugin.loadData = async () => ({ deviceId: '0123456789abcdef' });
    plugin.saveData = async data => { saved.push(data); };
    plugin.addStatusBarItem = () => ({ setText() {} });
    plugin.addSettingTab = () => {}; plugin.addRibbonIcon = () => {}; plugin.addCommand = () => {};
    plugin.registerEvent = () => {}; plugin.registerDomEvent = () => {}; plugin.registerInterval = id => id;
    await plugin.onload();
    assert.equal(plugin.tokenAccessKey, 'github-app-sync-0123456789abcdef-access');
    assert.equal(plugin.tokenRefreshKey, 'github-app-sync-0123456789abcdef-refresh');
    assert.equal(plugin.hasToken(), false); assert.equal(saved.length, 1);
    assert.equal(saved[0].deviceId, '0123456789abcdef');
    assert.equal(saved[0].settings.repoUrl, ''); assert.equal(saved[0].settings.clientId, '');
    assert.deepEqual(scheduled, [5 * 60000]);
    plugin.onunload(); assert.equal(plugin.stopped, true); assert.deepEqual(cleared, [73]);
    assert.equal(plugin.timer, null); assert.equal(plugin.periodic, null);
  } finally { globalThis.window = previousWindow; globalThis.document = previousDocument; }
});

test('expired authorization refresh is shared and tokens remain in SecretStorage', async () => {
  const plugin = Object.create(Plugin.prototype);
  const secrets = new Map([['access', 'expired-token'], ['refresh', 'refresh-token']]);
  plugin.app = { secretStorage: { getSecret: key => secrets.get(key), setSecret: (key, value) => secrets.set(key, value) } };
  plugin.tokenAccessKey = 'access'; plugin.tokenRefreshKey = 'refresh';
  plugin.settings = { clientId: 'test-client', tokenExpiresAt: Date.now() - 1 };
  let calls = 0, persisted = 0;
  plugin.persist = async () => { persisted++; };
  plugin.formRequest = async (url, params) => {
    calls++; assert.equal(url, 'https://github.com/login/oauth/access_token');
    assert.deepEqual(params, { client_id: 'test-client', grant_type: 'refresh_token', refresh_token: 'refresh-token' });
    await Promise.resolve();
    return { access_token: 'next-token', refresh_token: 'next-refresh', expires_in: 3600 };
  };
  assert.deepEqual(await Promise.all([plugin.accessToken(), plugin.accessToken()]), ['next-token', 'next-token']);
  assert.equal(calls, 1); assert.equal(persisted, 1);
  assert.equal(secrets.get('access'), 'next-token'); assert.equal(secrets.get('refresh'), 'next-refresh');
  assert.ok(plugin.settings.tokenExpiresAt > Date.now());
  assert.equal(plugin.refreshPromise, null);
  assert.equal(await plugin.accessToken(), 'next-token'); assert.equal(calls, 1);
  assert.equal(Object.hasOwn(plugin.settings, 'access_token'), false);
});

test('cancelling Device Flow closes only its session and blocks later polling results', () => {
  const plugin = Object.create(Plugin.prototype);
  let closed = 0;
  const modal = { done: false, close: () => closed++ };
  const session = { cancelled: false, modal };
  plugin.authSession = session; plugin.authPending = true;
  plugin.cancelAuthorization();
  assert.equal(session.cancelled, true); assert.equal(plugin.authSession, null);
  assert.equal(plugin.authPending, false); assert.equal(modal.done, true); assert.equal(closed, 1);
  const current = { cancelled: false, modal: null };
  plugin.authSession = current; plugin.authPending = true;
  plugin.cancelAuthorization(session);
  assert.equal(plugin.authSession, current); assert.equal(plugin.authPending, true);
});


test('release identity matches the standalone plugin and template installation contract', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.resolve(__dirname, '..');
  const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
  const manifest = read('manifest.json'), pkg = read('package.json'), lock = read('package-lock.json');
  assert.equal(manifest.id, 'github-app-sync');
  assert.equal(manifest.name, 'GitHub App Sync');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.author, 'sangreprimitiva');
  assert.equal(manifest.minAppVersion, '1.11.4');
  assert.equal(manifest.isDesktopOnly, false);
  assert.equal(pkg.name, 'obsidian-github-app-sync');
  assert.equal(pkg.version, manifest.version);
  assert.equal(lock.name, pkg.name); assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].name, pkg.name); assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(read('versions.json')[manifest.version], manifest.minAppVersion);
  assert.equal(helpers.PLUGIN_ID, manifest.id);
  assert.equal(helpers.BACKUPS, `.${manifest.id}-backups`);
  assert.equal(helpers.DEFAULTS.repoUrl, ''); assert.equal(helpers.DEFAULTS.clientId, '');
  assert.match(fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /\.github-app-sync-code\b/);
  assert.equal(pkg.main, 'main.js');
  for (const asset of ['manifest.json', 'styles.css']) assert.ok(fs.statSync(path.join(root, asset)).size > 0);
});
