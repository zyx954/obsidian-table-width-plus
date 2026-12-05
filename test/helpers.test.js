const Module = require('module');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const notices = [];
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'obsidian') {
    return {
      Plugin: class {},
      MarkdownView: class {},
      Notice: class { constructor(message) { notices.push(message); } },
    };
  }
  return origLoad.apply(this, arguments);
};
const { helpers } = require('../main.js');
Module._load = origLoad;

const { tableOrdinal, remap, remapRows, defaultWidths, headersSimilar } = helpers;

test('tableOrdinal', () => {
  const lines = [
    '---',
    'title: note',
    '---',
    '',
    '| h1 | h2 |',
    '| --- | --- |',
    '| a | b |',
    '',
    '```',
    '| fake | x |',
    '| --- | --- |',
    '```',
    '',
    '~~~',
    '| fake2 | y |',
    '| --- | --- |',
    '~~~',
    '',
    'a | b',
    '---|---',
    '1 | 2',
    '',
    'plain text',
  ];
  const text = lines.join('\n');
  const at = (s) => lines.indexOf(s);

  assert.equal(tableOrdinal(text, at('| h1 | h2 |')), 0);
  assert.equal(tableOrdinal(text, at('a | b')), 1);
  assert.equal(tableOrdinal(text, at('| fake | x |')), null);
  assert.equal(tableOrdinal(text, at('| fake2 | y |')), null);
  assert.equal(tableOrdinal(text, at('---')), null);
  assert.equal(tableOrdinal(text, lines.lastIndexOf('---')), null);
  assert.equal(tableOrdinal(text, at('| a | b |')), null);
  assert.equal(tableOrdinal(text, at('1 | 2')), null);
  assert.equal(tableOrdinal(text, at('---|---')), null);
  assert.equal(tableOrdinal(text, at('plain text')), null);
});

test('remap', () => {
  assert.deepEqual(remap(['A', 'B'], [10, 20], ['A', 'B', 'C']), [10, 20, null]);
  assert.deepEqual(remap(['A', 'C'], [10, 30], ['A', 'B', 'C']), [10, null, 30]);
  assert.deepEqual(remap(['', ''], [10, 20], ['', '', '']), [10, 20, null]);
  assert.deepEqual(remap(['A', 'B', 'C'], [10, 20, 30], ['A', 'C']), [10, 30]);
  assert.deepEqual(remap(['A', 'B', 'C'], [10, 20, 30], ['A', 'X', 'C']), [10, 20, 30]);
  assert.deepEqual(remap(['A', 'B'], [10, NaN], ['B', 'A']), [null, 10]);
  assert.deepEqual(remap(['A', 'B'], [10], ['A', 'B']), [10, null]);
});

test('headersSimilar', () => {
  assert.equal(headersSimilar(['', '  '], ['']), true);
  assert.equal(headersSimilar(['', ''], ['Name']), false);
  assert.equal(headersSimilar(['A', 'B'], ['C', 'A']), true);
  assert.equal(headersSimilar(['A', 'B'], ['C', 'D']), false);
});

const TableWidth = require('../main.js');

function plugin() {
  const p = new TableWidth();
  p.data = { version: 2, files: {}, defaults: { w: [291, 233, 272] } };
  p.scheduleSave = () => { p._saved = (p._saved || 0) + 1; };
  p.apply = (table, cols) => { table._applied = cols.slice(); };
  p.unfreeze = (table) => { table._unfrozen = true; };
  p.lineWidth = (cell) => (cell ? 500 : 0);
  return p;
}

function table(headers, extra = {}) {
  return {
    rows: extra.rows === 0 ? [] : [{ cells: headers.map((text) => ({ textContent: text })) }],
    dataset: { ...extra.dataset },
    _tw: extra._tw,
    textContent: extra.textContent != null ? extra.textContent : headers.join(''),
    classList: { contains: () => false },
    querySelector: () => null,
  };
}

test('onload wires v2, coalesced restore, and vault events', async () => {
  global.document = {};
  const p = new TableWidth();
  const seen = [];
  p.loadData = async () => ({ files: { 'a.md': { '0': { h: ['A'], w: [1] } } }, extra: 1 });
  p.registerDomEvent = () => {};
  p.register = () => {};
  p.registerMarkdownPostProcessor = (fn) => { p._pp = fn; };
  p.registerEvent = (ev) => { seen.push(ev); };
  p.addCommand = (cmd) => { (p._cmds ||= []).push(cmd); };
  let observed = null;
  let layout = null;
  global.MutationObserver = class {
    constructor(cb) { this.cb = cb; }
    observe() { observed = this; }
    disconnect() {}
  };
  p.app = {
    workspace: {
      containerEl: {},
      onLayoutReady: (fn) => { layout = fn; },
      getActiveViewOfType: () => p._view,
    },
    vault: { on: (name, fn) => ({ name, fn }) },
  };
  let restores = 0;
  p.scheduleRestore = () => { restores += 1; };
  p.scheduleSave = () => { p._saved = true; };
  p.unfreeze = () => { p._unfrozen = (p._unfrozen || 0) + 1; };
  await p.onload();
  assert.equal(p.data.version, 2);
  assert.equal(p.data.extra, 1);
  assert.deepEqual(p.data.defaults, { w: [291, 233, 272] });
  observed.cb();
  layout();
  assert.equal(restores, 2);
  assert.deepEqual(seen.map((e) => e.name), ['rename', 'delete']);
  p._view = { file: { path: 'a.md' }, containerEl: { querySelectorAll: () => [table(['A'])] } };
  const reset = p._cmds.find((c) => c.id === 'reset-note');
  assert.equal(reset.checkCallback(false), true);
  assert.equal(p.data.files['a.md'], undefined);
  assert.equal(p._saved, true);
  assert.equal(p._unfrozen, 1);
});

test('headerOf, pathOf, tagRendered', () => {
  const p = plugin();
  const t = table([' A  b ', 'c\td']);
  assert.deepEqual(p.headerOf(t), ['A b', 'c d']);
  let restores = 0;
  p.scheduleRestore = () => { restores += 1; };
  const el = {
    tagName: 'DIV',
    querySelectorAll: () => [t],
  };
  p.tagRendered(el, {
    sourcePath: 'note.md',
    getSectionInfo: () => ({ text: '| A b | c d |\n| --- | --- |\n| 1 | 2 |', lineStart: 0 }),
  });
  assert.equal(t.dataset.twPath, 'note.md');
  assert.equal(t.dataset.twOrd, '0');
  assert.equal(restores, 1);
  const bare = table(['Z'], { dataset: { twOrd: '3', twPath: 'old' } });
  p.tagRendered(Object.assign(bare, { tagName: 'TABLE' }), {
    sourcePath: 'other.md',
    getSectionInfo: () => { throw new Error('no section'); },
  });
  assert.equal(bare.dataset.twPath, 'other.md');
  assert.equal(bare.dataset.twOrd, undefined);
  assert.equal(p.pathOf(bare), 'other.md');
});

test('locate uses ordinal, header fallback, and skips unsaved notes', () => {
  const p = plugin();
  const text = '| A | B |\n| --- | --- |\n| 1 | 2 |\n';
  let strings = 0;
  const cm = {
    dom: { contains: () => true },
    posAtDOM: () => 0,
    state: { doc: { lineAt: () => ({ number: 1 }), toString: () => { strings += 1; return text; } } },
  };
  const view = {
    file: { path: 'note.md' },
    containerEl: { contains: () => true },
    editor: { cm },
  };
  p.app = { workspace: { getLeavesOfType: () => [{ view }] } };
  const t = table(['A', 'B']);
  assert.deepEqual(p.locate(t, new Map()), { path: 'note.md', key: null });
  assert.equal(strings, 0);
  const memo = new Map();
  assert.deepEqual(p.locate(t, memo, true), { path: 'note.md', key: '0' });
  assert.deepEqual(p.locate(t, memo, true), { path: 'note.md', key: '0' });
  assert.equal(strings, 1);
  cm.dom.contains = () => false;
  p.data.files['note.md'] = {};
  assert.deepEqual(p.locate(t, new Map()), { path: 'note.md', key: 'h:A|B' });
  t.dataset.twPath = 'embed.md';
  t.dataset.twOrd = '2';
  assert.deepEqual(p.locate(t, new Map()), { path: 'embed.md', key: '2' });
});

test('save writes v2 entry', () => {
  const p = plugin();
  const t = table(['A', 'B'], { _tw: [30, 40], dataset: { twPath: 'n.md', twOrd: '1' } });
  p.save(t);
  assert.deepEqual(p.data.files['n.md']['1'], { h: ['A', 'B'], w: [30, 40] });
  assert.equal(p._saved, 1);
});

test('restoreTable exact, swap, remap, and leave native', () => {
  const p = plugin();
  p.data.files['n.md'] = { '0': { h: ['A', 'B'], w: [10, 20] } };
  const exact = table(['A', 'B']);
  p.restoreTable(exact, { path: 'n.md', key: '0' });
  assert.deepEqual(exact._applied, [10, 20]);
  assert.equal(p._saved, undefined);

  p.data.files['n.md'] = {
    '0': { h: ['X'], w: [11] },
    '1': { h: ['A', 'B'], w: [21, 22] },
  };
  p.restoreTable(table(['A', 'B']), { path: 'n.md', key: '0' });
  assert.deepEqual(p.data.files['n.md']['0'], { h: ['A', 'B'], w: [21, 22] });
  assert.deepEqual(p.data.files['n.md']['1'], { h: ['X'], w: [11] });
  assert.equal(p._saved, 1);

  p._saved = 0;
  p.data.files['n.md'] = {
    '0': { h: ['Z'], w: [1] },
    '1': { h: ['A', 'B'], w: [21] },
  };
  p.restoreTable(table(['A', 'B']), { path: 'n.md', key: '0' });
  assert.deepEqual(p.data.files['n.md']['0'], { h: ['A', 'B'], w: [21, 320] });
  assert.equal(p._saved, 1);

  p._saved = 0;
  p.data.files['n.md'] = { '0': { h: ['A', 'B'], w: [10, 20] } };
  const similar = table(['A', 'C']);
  p.restoreTable(similar, { path: 'n.md', key: '0' });
  assert.deepEqual(p.data.files['n.md']['0'], { h: ['A', 'C'], w: [10, 20] });
  assert.deepEqual(similar._applied, [10, 20]);

  p._saved = 0;
  p.data.files['n.md'] = { '0': { h: ['X'], w: [9] }, '1': { h: ['A'], w: [1] }, '2': { h: ['A'], w: [2] } };
  const native = table(['A']);
  p.restoreTable(native, { path: 'n.md', key: '0' });
  assert.equal(native._applied, undefined);
  assert.equal(native._unfrozen, undefined);
  assert.equal(p._saved, 0);
  assert.deepEqual(p.data.files['n.md']['1'], { h: ['A'], w: [1] });

  const dragging = table(['A', 'B']);
  p.drag = { table: dragging };
  p.data.files['n.md'] = { '0': { h: ['A', 'B'], w: [10, 20] } };
  p.restoreTable(dragging, { path: 'n.md', key: '0' });
  assert.equal(dragging._applied, undefined);
});

test('restore walks leaves even when no widths are saved', () => {
  const p = plugin();
  let located = 0;
  p.locate = () => { located += 1; return { path: 'n.md', key: '0' }; };
  p.restoreTable = () => { p._restored = true; };
  p.app = { workspace: { getLeavesOfType: () => [{ view: { containerEl: { querySelectorAll: () => [table(['A'])] } } }] } };
  p.restore();
  assert.equal(located, 1);
  assert.equal(p._restored, undefined);
  p.data.files['n.md'] = { '0': { h: ['A'], w: [5] } };
  p.restore();
  assert.equal(located, 2);
  assert.equal(p._restored, true);
});

test('onRename moves file and descendants, rewrites DOM, and is idempotent', () => {
  const p = plugin();
  p.data.files = {
    'dir/a.md': { '0': { h: ['A'], w: [1] } },
    'dir/sub/b.md': { '0': { h: ['B'], w: [2] } },
    'other.md': { '0': { h: ['C'], w: [3] } },
    'dir2/a.md': { '0': { h: ['OLD'], w: [9] } },
  };
  const nodes = [
    { dataset: { twPath: 'dir/a.md' } },
    { dataset: { twPath: 'dir/sub/b.md' } },
    { dataset: { twPath: 'other.md' } },
  ];
  global.document = { querySelectorAll: () => nodes };
  p.onRename({ path: 'dir2' }, 'dir');
  assert.deepEqual(p.data.files['dir2/a.md'], { '0': { h: ['A'], w: [1] } });
  assert.deepEqual(p.data.files['dir2/sub/b.md'], { '0': { h: ['B'], w: [2] } });
  assert.equal(p.data.files['dir/a.md'], undefined);
  assert.deepEqual(p.data.files['other.md'], { '0': { h: ['C'], w: [3] } });
  assert.equal(nodes[0].dataset.twPath, 'dir2/a.md');
  assert.equal(nodes[1].dataset.twPath, 'dir2/sub/b.md');
  assert.equal(nodes[2].dataset.twPath, 'other.md');
  const saved = p._saved;
  p.onRename({ path: 'dir2' }, 'dir');
  assert.equal(p._saved, saved);
});

test('onDelete drops the file and its children only', () => {
  const p = plugin();
  p.data.files = {
    'a.md': { '0': { h: ['A'], w: [1] } },
    'a.md/nested.md': { '0': { h: ['N'], w: [2] } },
    'a.mdx': { '0': { h: ['K'], w: [3] } },
  };
  p.onDelete({ path: 'a.md' });
  assert.deepEqual(Object.keys(p.data.files), ['a.mdx']);
  assert.equal(p._saved, 1);
  p.onDelete({ path: 'missing.md' });
  assert.equal(p._saved, 1);
});

test('scheduleRestore and scheduleSave coalesce; onunload flushes', () => {
  const p = new TableWidth();
  p.data = { version: 2, files: {} };
  const queued = [];
  const origRAF = global.requestAnimationFrame;
  const origCancel = global.cancelAnimationFrame;
  global.requestAnimationFrame = (fn) => { queued.push(fn); return queued.length; };
  global.cancelAnimationFrame = (id) => { p._cancelled = id; };
  let restores = 0;
  p.restore = () => { restores += 1; };
  p.scheduleRestore();
  p.scheduleRestore();
  assert.equal(queued.length, 1);
  queued[0]();
  assert.equal(restores, 1);
  assert.equal(p._raf, 0);

  let saved = 0;
  p.saveData = () => { saved += 1; };
  p.scheduleSave();
  p.scheduleSave();
  global.document = {
    querySelectorAll: () => [],
    body: { classList: { remove() {} } },
  };
  p.onunload();
  assert.equal(saved, 1);
  assert.equal(p._saveT, 0);
  global.requestAnimationFrame = origRAF;
  global.cancelAnimationFrame = origCancel;
});

function rowTable(headers, body) {
  const t = table(headers, { _tw: headers.map(() => 80), dataset: { twPath: 'n.md', twOrd: '0' } });
  t.rows = [headers, ...body].map((line) => ({
    style: { height: '' },
    cells: headers.map((_, j) => ({ textContent: line[j] })),
  }));
  return t;
}

test('dragTo changes only the dragged column and clamps to MIN', () => {
  const p = plugin();
  const t = table(['A', 'B', 'C']);
  p.drag = { type: 'col', table: t, i: 0, x: 100, cols: [80, 90, 100], moved: false };
  p.dragTo(150);
  assert.deepEqual(t._applied, [130, 90, 100]);
  p.drag = { type: 'col', table: t, i: 0, x: 100, cols: [80, 90, 100], moved: false };
  p.dragTo(0);
  assert.deepEqual(t._applied, [40, 90, 100]);
});

test('fit changes only column i', () => {
  const p = plugin();
  const t = table(['A', 'B', 'C'], { _tw: [40, 80, 60], dataset: { twPath: 'n.md', twOrd: '0' } });
  p.fit(t, 1);
  assert.deepEqual(t._applied, [40, 500, 60]);
});

test('rowBorder hits the bottom edge, the top edge, and misses the middle', () => {
  const p = plugin();
  const at = (rowIndex, top, bottom, y) => {
    const tbl = { dataset: { twPath: 'n.md' } };
    const cell = {
      parentElement: { rowIndex },
      getBoundingClientRect: () => ({ top, bottom }),
      closest: (sel) => (sel === 'table' ? tbl : null),
    };
    return { target: { closest: (sel) => (sel === 'th, td' ? cell : null) }, clientY: y };
  };
  assert.equal(p.rowBorder(at(2, 80, 100, 96)).row, 2);
  assert.equal(p.rowBorder(at(2, 80, 100, 83)).row, 1);
  assert.equal(p.rowBorder(at(2, 80, 100, 90)), null);
});

test('dragRowTo and onUp persist r and clamp to ROW_MIN', () => {
  const p = plugin();
  const t = rowTable(['A', 'B'], [['1', '2']]);
  p.drag = { type: 'row', table: t, row: 0, y: 200, startH: 28, moved: false };
  p.dragRowTo(200);
  assert.equal(t._twr, undefined);
  p.dragRowTo(180);
  assert.equal(t.rows[0].style.height, '24px');
  assert.deepEqual(t._twr, [24]);
  p.onUp();
  assert.equal(p.suppressClick, true);
  assert.deepEqual(p.data.files['n.md']['0'], { h: ['A', 'B'], w: [80, 80], r: [24], rs: ['A\u0001B', '1\u00012'] });

  p.drag = { type: 'row', table: t, row: 1, y: 100, startH: 30, moved: false };
  p.dragRowTo(160);
  assert.equal(t.rows[1].style.height, '90px');
  p.onUp();
  assert.deepEqual(p.data.files['n.md']['0'].r, [24, 90]);
});

test('restoreTable applies saved row heights once', () => {
  const p = plugin();
  p.data.files['n.md'] = { '0': { h: ['A', 'B'], w: [10, 20], r: [36, 48] } };
  const t = rowTable(['A', 'B'], [['1', '2']]);
  let rowApplies = 0;
  const orig = p.applyRows.bind(p);
  p.applyRows = (table, r) => { rowApplies += 1; orig(table, r); };
  p.restoreTable(t, { path: 'n.md', key: '0' });
  assert.equal(t.rows[0].style.height, '36px');
  assert.equal(t.rows[1].style.height, '48px');
  assert.equal(t._twr[0], 36);
  assert.equal(rowApplies, 1);
  p.restoreTable(t, { path: 'n.md', key: '0' });
  assert.equal(rowApplies, 1);
});

test('restoreTable keeps r when remapping columns', () => {
  const p = plugin();
  p.data.files['n.md'] = { '0': { h: ['A', 'B'], w: [10, 20], r: [30, null] } };
  const t = rowTable(['A', 'C'], [['1', '2']]);
  p.restoreTable(t, { path: 'n.md', key: '0' });
  assert.deepEqual(p.data.files['n.md']['0'].r, [30, null]);
  assert.equal(t.rows[0].style.height, '30px');
  assert.equal(t.rows[1].style.height, '');
});

test('unfreeze clears row heights', () => {
  const p = new TableWidth();
  const trs = [{ style: { height: '30px' } }, { style: { height: '44px' } }];
  const t = {
    rows: trs,
    querySelector: () => null,
    classList: { remove() {} },
    style: { width: '80px' },
    _tw: [40],
    _twr: [30, 44],
  };
  p.unfreeze(t);
  assert.equal(trs[0].style.height, '');
  assert.equal(trs[1].style.height, '');
  assert.equal(t._tw, undefined);
  assert.equal(t._twr, undefined);
  assert.equal(t.style.width, '');
});

test('remapRows', () => {
  assert.deepEqual(remapRows(['H', 'a', 'b'], [10, 20, 30], ['H', 'a', 'b']), [10, 20, 30]);
  assert.deepEqual(
    remapRows(['H', 'a', 'b'], [10, 20, 30], ['H', 'a', '\u0001', 'b']),
    [10, 20, null, 30],
  );
  assert.deepEqual(remapRows(['H', 'a', 'b', 'c'], [10, 20, 30, 40], ['H', 'a', 'c']), [10, 20, 40]);
  assert.deepEqual(remapRows(['H', 'a', 'b'], [10, 20, 30], ['H', 'a', 'edited']), [10, 20, 30]);
  assert.deepEqual(
    remapRows(['\u0001', '\u0001'], [10, 20], ['\u0001', '\u0001', '\u0001']),
    [null, null, null],
  );
  assert.deepEqual(remapRows(['H', 'a', 'b'], [10], ['H', 'a', 'b']), [10, null, null]);
  assert.deepEqual(remapRows(['H', 'a'], [10, NaN], ['a', 'H']), [null, 10]);
});

test('defaultWidths', () => {
  const tpl = [291, 233, 272];
  const copy = defaultWidths(tpl, 3);
  copy[0] = 1;
  assert.deepEqual(tpl, [291, 233, 272]);
  assert.notEqual(copy, tpl);
  assert.deepEqual(defaultWidths([10, 21], 3), [16, 16, 16]);
  assert.deepEqual(defaultWidths([291, 233, 272], 2), [265, 265]);
  assert.deepEqual(defaultWidths([], 4), [160, 160, 160, 160]);
});

test('restoreTable backfills rs and remaps when signatures differ', () => {
  const p = plugin();
  p.data.files['n.md'] = { '0': { h: ['A', 'B'], w: [10, 20], r: [36, 48] } };
  const legacy = rowTable(['A', 'B'], [['1', '2']]);
  p.restoreTable(legacy, { path: 'n.md', key: '0' });
  assert.equal(legacy.rows[0].style.height, '36px');
  assert.equal(legacy.rows[1].style.height, '48px');
  assert.deepEqual(p.data.files['n.md']['0'].r, [36, 48]);
  assert.deepEqual(p.data.files['n.md']['0'].rs, ['A\u0001B', '1\u00012']);
  assert.equal(p._saved, 1);

  p._saved = 0;
  p.data.files['n.md'] = {
    '0': { h: ['A', 'B'], w: [10, 20], r: [30, 40, 50], rs: ['A\u0001B', '1\u00012', '3\u00014'] },
  };
  const inserted = rowTable(['A', 'B'], [['1', '2'], ['', ''], ['3', '4']]);
  p.restoreTable(inserted, { path: 'n.md', key: '0' });
  assert.deepEqual(p.data.files['n.md']['0'].r, [30, 40, null, 50]);
  assert.deepEqual(p.data.files['n.md']['0'].rs, ['A\u0001B', '1\u00012', '\u0001', '3\u00014']);
  assert.equal(inserted.rows[0].style.height, '30px');
  assert.equal(inserted.rows[2].style.height, '');
  assert.equal(inserted.rows[3].style.height, '50px');
  assert.equal(p._saved, 1);
});

test('restore applies default widths only to a new empty table', () => {
  const p = plugin();
  const leaf = (nodes) => ({ view: { containerEl: { querySelectorAll: () => nodes } } });
  const empty = table(['', '', ''], { textContent: ' \n ', dataset: { twPath: 'n.md', twOrd: '0' } });
  p.apply = (t, cols) => { t._applied = cols.slice(); t._tw = cols.slice(); };
  p.app = { workspace: { getLeavesOfType: () => [leaf([empty])] } };
  p.restore();
  assert.deepEqual(empty._applied, [291, 233, 272]);
  assert.deepEqual(p.data.files['n.md']['0'].w, [291, 233, 272]);
  assert.equal(p._saved, 1);

  const fresh = plugin();
  const filled = table(['A', 'B'], { textContent: 'AB', dataset: { twPath: 'n.md', twOrd: '0' } });
  fresh.app = { workspace: { getLeavesOfType: () => [leaf([filled])] } };
  fresh.restore();
  assert.equal(filled._applied, undefined);
  assert.equal(fresh.data.files['n.md'], undefined);
  assert.equal(fresh._saved, undefined);

  const kept = plugin();
  kept.data.files['n.md'] = { '0': { h: ['', ''], w: [100, 200] } };
  const again = table(['', ''], { textContent: '', dataset: { twPath: 'n.md', twOrd: '0' } });
  kept.app = { workspace: { getLeavesOfType: () => [leaf([again])] } };
  kept.restore();
  assert.deepEqual(again._applied, [100, 200]);
  assert.deepEqual(kept.data.files['n.md']['0'].w, [100, 200]);
  assert.equal(kept._saved, undefined);
});

test('fill clamps a new column to NEW_COL_MIN', () => {
  const p = plugin();
  p.lineWidth = () => 10;
  p.data.files['n.md'] = { '0': { h: ['A'], w: [50] } };
  const t = table(['A', 'B']);
  p.restoreTable(t, { path: 'n.md', key: '0' });
  assert.deepEqual(p.data.files['n.md']['0'].w, [50, 80]);
  assert.deepEqual(t._applied, [50, 80]);
});

test('restore default widths on empty table does not update lastSavedWidths', () => {
  const p = plugin();
  const leaf = (nodes) => ({ view: { containerEl: { querySelectorAll: () => nodes } } });
  const empty = table(['', '', ''], { textContent: ' \n ', dataset: { twPath: 'n.md', twOrd: '0' } });
  p.apply = (t, cols) => { t._applied = cols.slice(); t._tw = cols.slice(); };
  p.app = { workspace: { getLeavesOfType: () => [leaf([empty])] } };
  p.lastSavedWidths = [100, 200, 300];
  p.restore();
  assert.deepEqual(p.lastSavedWidths, [100, 200, 300]);

  const fresh = plugin();
  fresh.apply = p.apply;
  fresh.app = p.app;
  fresh.restore();
  assert.equal(fresh.lastSavedWidths, undefined);
});

test('onUp after column drag updates lastSavedWidths', () => {
  const p = plugin();
  const t = table(['A', 'B'], { _tw: [130, 90], dataset: { twPath: 'n.md', twOrd: '0' } });
  p.drag = { type: 'col', table: t, moved: true };
  p.onUp();
  assert.deepEqual(p.lastSavedWidths, [130, 90]);
});

test('rowsIntact fails when auto-height row still has a stale height', () => {
  const p = plugin();
  const t = rowTable(['A', 'B'], [['1', '2']]);
  t.rows[0].style.height = '24px';
  t.rows[1].style.height = '48px';
  assert.equal(p.rowsIntact(t, [24, null]), false);
  t.rows[1].style.height = '';
  assert.equal(p.rowsIntact(t, [24, null]), true);
});

test('set-default-from-last copies the last saved widths', async () => {
  const p = new TableWidth();
  const cmds = [];
  p.loadData = async () => ({});
  p.registerDomEvent = () => {};
  p.register = () => {};
  p.registerMarkdownPostProcessor = () => {};
  p.registerEvent = () => {};
  p.addCommand = (cmd) => cmds.push(cmd);
  global.MutationObserver = class { observe() {} disconnect() {} };
  p.app = { workspace: { containerEl: {}, onLayoutReady() {} }, vault: { on: () => ({}) } };
  await p.onload();
  p.scheduleSave = () => { p._saved = (p._saved || 0) + 1; };
  const t = table(['A', 'B'], { _tw: [111, 222], dataset: { twPath: 'n.md', twOrd: '0' } });
  p.drag = { type: 'col', table: t, moved: true };
  p.onUp();
  notices.length = 0;
  cmds.find((c) => c.id === 'set-default-from-last').callback();
  assert.deepEqual(p.data.defaults.w, [111, 222]);
  assert.deepEqual(notices, ['Table Width Plus: default widths = 111 / 222']);
  assert.equal(p._saved, 2);
});
