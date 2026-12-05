const { Plugin, MarkdownView, Notice } = require('obsidian');

const ZONE = 5; // px either side of a column or row border that counts as "on the border"
const MIN = 40; // smallest column width while dragging, px
const NEW_COL_MIN = 80; // smallest width assigned to a newly appeared column, px
const ROW_MIN = 24; // smallest row height, px

// 0-based ordinal of the table whose header row is `line`, or null when `line` is not a table start.
function tableOrdinal(text, line) {
  if (!Number.isInteger(line) || line < 0) return null;
  const lines = String(text).split(/\r?\n/);
  if (line >= lines.length) return null;

  const sep = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const fenceRe = /^( {0,3})(`{3,}|~{3,})(.*)$/;
  const fenceOf = (s) => {
    const m = fenceRe.exec(s);
    if (!m) return null;
    return { ch: m[2][0], len: m[2].length, rest: m[3] };
  };
  const opensFence = (s) => {
    const f = fenceOf(s);
    return !!f && !(f.ch === '`' && f.rest.includes('`'));
  };
  const isSep = (s) => s.includes('|') && sep.test(s);

  let fence = null;
  let inTable = false;
  let ordinal = 0;

  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    if (fence) {
      const f = fenceOf(cur);
      if (f && f.ch === fence.ch && f.len >= fence.len && /^\s*$/.test(f.rest)) fence = null;
      if (i === line) return null;
      continue;
    }
    if (opensFence(cur)) {
      fence = fenceOf(cur);
      inTable = false;
      if (i === line) return null;
      continue;
    }
    if (inTable) {
      if (cur.trim() === '' || !cur.includes('|')) inTable = false;
      else {
        if (i === line) return null;
        continue;
      }
    }
    const next = lines[i + 1];
    if (cur.includes('|') && next != null && !opensFence(next) && isSep(next)) {
      if (i === line) return ordinal;
      ordinal += 1;
      inTable = true;
      continue;
    }
    if (i === line) return null;
  }
  return null;
}

// Map old column widths onto new headers. Unique non-empty headers align by text; the rest fill left to right.
function remap(oldH, oldW, newH) {
  const text = (h) => (h == null ? '' : String(h));
  const counts = (arr) => {
    const m = new Map();
    for (const h of arr) {
      const t = text(h);
      m.set(t, (m.get(t) || 0) + 1);
    }
    return m;
  };
  const widthAt = (i) => {
    if (oldW == null || i < 0 || i >= oldW.length || !Number.isFinite(oldW[i])) return null;
    return oldW[i];
  };

  const oldCount = counts(oldH);
  const newCount = counts(newH);
  const used = new Set();
  const assigned = new Array(newH.length).fill(false);
  const result = new Array(newH.length).fill(null);

  for (let j = 0; j < newH.length; j++) {
    const t = text(newH[j]);
    if (t.trim() === '' || newCount.get(t) !== 1 || oldCount.get(t) !== 1) continue;
    const oi = oldH.findIndex((h) => text(h) === t);
    result[j] = widthAt(oi);
    assigned[j] = true;
    used.add(oi);
  }

  const rest = [];
  for (let i = 0; i < oldH.length; i++) if (!used.has(i)) rest.push(i);
  let k = 0;
  for (let j = 0; j < newH.length; j++) {
    if (assigned[j]) continue;
    result[j] = k < rest.length ? widthAt(rest[k]) : null;
    k += 1;
  }
  return result;
}

// Map old row heights onto new row signatures. Unique non-empty rows align by text;
// if the leftovers on both sides are the same count, pair them in order, otherwise drop them.
function remapRows(oldSig, oldR, newSig) {
  const text = (s) => (s == null ? '' : String(s));
  const alive = (s) => text(s).replace(/\u0001/g, '') !== '';
  const counts = (arr) => {
    const m = new Map();
    for (const s of arr) {
      const t = text(s);
      m.set(t, (m.get(t) || 0) + 1);
    }
    return m;
  };
  const heightAt = (i) => {
    if (oldR == null || i < 0 || i >= oldR.length || !Number.isFinite(oldR[i])) return null;
    return oldR[i];
  };

  const oldCount = counts(oldSig);
  const newCount = counts(newSig);
  const used = new Set();
  const assigned = new Array(newSig.length).fill(false);
  const result = new Array(newSig.length).fill(null);

  for (let j = 0; j < newSig.length; j++) {
    const t = text(newSig[j]);
    if (!alive(t) || newCount.get(t) !== 1 || oldCount.get(t) !== 1) continue;
    const oi = oldSig.findIndex((s) => text(s) === t);
    result[j] = heightAt(oi);
    assigned[j] = true;
    used.add(oi);
  }

  const restOld = [];
  for (let i = 0; i < oldSig.length; i++) if (!used.has(i)) restOld.push(i);
  const restNew = [];
  for (let j = 0; j < newSig.length; j++) if (!assigned[j]) restNew.push(j);
  if (restOld.length === restNew.length) {
    for (let k = 0; k < restNew.length; k++) result[restNew[k]] = heightAt(restOld[k]);
  }
  return result;
}

// Column widths for a brand-new table: the template when it fits, otherwise its rounded average.
function defaultWidths(template, n) {
  const src = Array.isArray(template) ? template : [];
  if (src.length === 0) return Array(n).fill(160);
  if (src.length === n) return src.slice();
  const avg = Math.round(src.reduce((a, b) => a + b, 0) / src.length);
  return Array(n).fill(avg);
}

// True when both headers are entirely blank, or they share at least one non-empty cell text.
function headersSimilar(a, b) {
  const norm = (arr) => Array.from(arr, (h) => (h == null ? '' : String(h).trim()));
  const ta = norm(a);
  const tb = norm(b);
  if (ta.every((t) => t === '') && tb.every((t) => t === '')) return true;
  const seen = new Set(tb.filter((t) => t !== ''));
  return ta.some((t) => t !== '' && seen.has(t));
}

module.exports = class TableWidth extends Plugin {
  async onload() {
    this.data = Object.assign({ version: 2, files: {}, defaults: { w: [291, 233, 272] } }, await this.loadData());
    this.data.version = 2;
    const dw = this.data.defaults && this.data.defaults.w;
    if (!Array.isArray(dw) || dw.length === 0 || dw.some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
      this.data.defaults = { w: [291, 233, 272] };
    }

    this.registerDomEvent(document, 'pointermove', (e) => this.onMove(e));
    this.registerDomEvent(document, 'pointerdown', (e) => this.onDown(e), { capture: true });
    this.registerDomEvent(document, 'pointerup', () => this.onUp());
    this.registerDomEvent(document, 'pointercancel', () => this.onUp());
    this.registerDomEvent(document, 'dblclick', (e) => this.onDouble(e), { capture: true });
    // Keep Live Preview from entering cell editing when a border is clicked.
    for (const type of ['mousedown', 'click']) {
      this.registerDomEvent(document, type, (e) => this.swallow(e), { capture: true });
    }

    // Obsidian re-renders tables (scrolling, editing, mode switch); re-apply saved widths.
    const observer = new MutationObserver(() => this.scheduleRestore());
    observer.observe(this.app.workspace.containerEl, { childList: true, subtree: true });
    this.register(() => observer.disconnect());
    this.app.workspace.onLayoutReady(() => this.scheduleRestore());

    this.registerMarkdownPostProcessor((el, ctx) => this.tagRendered(el, ctx));
    this.registerEvent(this.app.vault.on('rename', (f, oldPath) => this.onRename(f, oldPath)));
    this.registerEvent(this.app.vault.on('delete', (f) => this.onDelete(f)));

    this.addCommand({
      id: 'reset-note',
      name: 'Reset column widths in this note',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !view.file) return false;
        if (checking) return true;
        delete this.data.files[view.file.path];
        this.scheduleSave();
        view.containerEl.querySelectorAll('table').forEach((t) => this.unfreeze(t));
        return true;
      },
    });

    this.addCommand({
      id: 'set-default-from-last',
      name: "Use the last resized table's column widths as default for new tables",
      callback: () => {
        if (!this.lastSavedWidths) {
          new Notice('Table Width Plus: drag a table once first');
          return;
        }
        const widths = this.lastSavedWidths.slice();
        this.data.defaults = { w: widths };
        this.scheduleSave();
        new Notice('Table Width Plus: default widths = ' + widths.join(' / '));
      },
    });
  }

  onunload() {
    document.querySelectorAll('table').forEach((t) => (t._tw || t._twr) && this.unfreeze(t));
    document.body.classList.remove('tw-col-resize', 'tw-row-resize');
    if (this._saveT) {
      clearTimeout(this._saveT);
      this._saveT = 0;
      this.saveData(this.data);
    }
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
  }

  scheduleRestore() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.restore();
    });
  }

  scheduleSave() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => {
      this._saveT = 0;
      this.saveData(this.data);
    }, 300);
  }

  headerOf(table) {
    return Array.from(table.rows[0].cells, (c) => c.textContent.replace(/\s+/g, ' ').trim());
  }

  rowSigOf(table) {
    return Array.from(table.rows, (row) =>
      Array.from(row.cells, (c) => c.textContent.replace(/\s+/g, ' ').trim()).join('\u0001'));
  }

  viewOf(table) {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (view.containerEl.contains(table) && view.file) return view;
    }
    return null;
  }

  pathOf(table) {
    if (table.dataset.twPath) return table.dataset.twPath;
    return this.viewOf(table)?.file.path ?? null;
  }

  tagRendered(el, ctx) {
    const tables = el.tagName === 'TABLE' ? [el] : el.querySelectorAll('table');
    let info = null;
    try {
      info = ctx.getSectionInfo(el);
    } catch (err) {
      info = null;
    }
    const ord = info ? tableOrdinal(info.text, info.lineStart) : null;
    for (const t of tables) {
      t.dataset.twPath = ctx.sourcePath;
      if (ord != null) t.dataset.twOrd = String(ord);
      else delete t.dataset.twOrd;
    }
    this.scheduleRestore();
  }

  locate(table, memo, forSave) {
    if (table.dataset.twPath) {
      const path = table.dataset.twPath;
      const key = table.dataset.twOrd ? table.dataset.twOrd : 'h:' + this.headerOf(table).join('|');
      return { path, key };
    }
    const view = this.viewOf(table);
    if (!view) return null;
    const path = view.file.path;
    if (!this.data.files[path] && !forSave) return { path, key: null };
    let ord = null;
    try {
      const cm = view.editor && view.editor.cm;
      if (cm && cm.dom.contains(table)) {
        const line = cm.state.doc.lineAt(cm.posAtDOM(table)).number - 1;
        if (!memo.has(view)) memo.set(view, cm.state.doc.toString());
        ord = tableOrdinal(memo.get(view), line);
      }
    } catch (err) {
      ord = null;
    }
    const key = ord != null ? String(ord) : 'h:' + this.headerOf(table).join('|');
    return { path, key };
  }

  onRename(file, oldPath) {
    const files = this.data.files;
    const dest = file.path;
    let changed = false;
    const before = Object.keys(files);
    if (Object.prototype.hasOwnProperty.call(files, oldPath) && oldPath !== dest) {
      files[dest] = files[oldPath];
      delete files[oldPath];
      changed = true;
    }
    const prefix = oldPath + '/';
    for (const key of before) {
      if (!key.startsWith(prefix) || !Object.prototype.hasOwnProperty.call(files, key)) continue;
      const next = dest + '/' + key.slice(prefix.length);
      if (next === key) continue;
      files[next] = files[key];
      delete files[key];
      changed = true;
    }
    for (const t of document.querySelectorAll('table[data-tw-path]')) {
      const p = t.dataset.twPath;
      if (p === oldPath) t.dataset.twPath = dest;
      else if (p.startsWith(prefix)) t.dataset.twPath = dest + '/' + p.slice(prefix.length);
    }
    if (changed) this.scheduleSave();
  }

  onDelete(file) {
    const files = this.data.files;
    const prefix = file.path + '/';
    let changed = false;
    if (Object.prototype.hasOwnProperty.call(files, file.path)) {
      delete files[file.path];
      changed = true;
    }
    for (const key of Object.keys(files)) {
      if (!key.startsWith(prefix)) continue;
      delete files[key];
      changed = true;
    }
    if (changed) this.scheduleSave();
  }

  // The column border under the pointer: { table, i } where i is the column left of the border.
  border(e) {
    const cell = e.target.closest?.('th, td');
    const table = cell && cell.closest('table');
    if (!table || !this.pathOf(table)) return null;
    const r = cell.getBoundingClientRect();
    if (r.right - e.clientX <= ZONE) return { table, i: cell.cellIndex };
    if (e.clientX - r.left <= ZONE && cell.cellIndex > 0) return { table, i: cell.cellIndex - 1 };
    return null;
  }

  widths(table) {
    return table._tw ? table._tw.slice() : Array.from(table.rows[0].cells, (c) => c.getBoundingClientRect().width);
  }

  apply(table, cols) {
    cols = cols.map(Math.round);
    let cg = table.querySelector(':scope > colgroup');
    if (!cg) {
      cg = document.createElement('colgroup');
      cg.dataset.tw = '1';
      table.prepend(cg);
    }
    while (cg.children.length < cols.length) cg.appendChild(document.createElement('col'));
    cols.forEach((w, k) => (cg.children[k].style.width = w + 'px'));
    table.classList.add('tw-frozen');
    table.style.width = cols.reduce((a, b) => a + b, 0) + 'px';
    table._tw = cols;
  }

  unfreeze(table) {
    const cg = table.querySelector(':scope > colgroup[data-tw]');
    if (cg) cg.remove();
    table.classList.remove('tw-frozen');
    table.style.width = '';
    delete table._tw;
    for (const tr of table.rows) tr.style.height = '';
    delete table._twr;
  }

  // The row border under the pointer: { table, row } where row is the row above the border.
  rowBorder(e) {
    const cell = e.target.closest?.('th, td');
    const table = cell && cell.closest('table');
    if (!table || !this.pathOf(table)) return null;
    const r = cell.getBoundingClientRect();
    const rowIndex = cell.parentElement.rowIndex;
    if (r.bottom - e.clientY <= ZONE) return { table, row: rowIndex };
    if (e.clientY - r.top <= ZONE && rowIndex > 0) return { table, row: rowIndex - 1 };
    return null;
  }

  applyRows(table, r) {
    const rows = Array.isArray(r) ? r : [];
    for (let k = 0; k < table.rows.length; k++) {
      const h = rows[k];
      table.rows[k].style.height = Number.isFinite(h) ? h + 'px' : '';
    }
    if (rows.some((h) => Number.isFinite(h))) table._twr = rows.slice();
    else delete table._twr;
  }

  swallow(e) {
    if (this.suppressClick || this.border(e) || this.rowBorder(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  onMove(e) {
    if (this.drag) {
      if (this.drag.type === 'row') return this.dragRowTo(e.clientY);
      return this.dragTo(e.clientX);
    }
    const col = this.border(e);
    const row = col ? null : this.rowBorder(e);
    document.body.classList.toggle('tw-col-resize', !!col);
    document.body.classList.toggle('tw-row-resize', !col && !!row);
  }

  onDown(e) {
    this.suppressClick = false;
    if (e.button !== 0) return;
    const col = this.border(e);
    if (col) {
      e.preventDefault();
      e.stopPropagation();
      this.drag = { type: 'col', ...col, x: e.clientX, cols: this.widths(col.table), moved: false };
      return;
    }
    const hit = this.rowBorder(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    const table = hit.table;
    if (!table._tw) this.apply(table, this.widths(table));
    this.drag = {
      type: 'row',
      table,
      row: hit.row,
      y: e.clientY,
      startH: table.rows[hit.row].getBoundingClientRect().height,
      moved: false,
    };
  }

  onDouble(e) {
    const b = this.border(e);
    if (b) {
      e.preventDefault();
      e.stopPropagation();
      this.fit(b.table, b.i);
      return;
    }
    const hit = this.rowBorder(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    const table = hit.table;
    const r = (table._twr || []).slice();
    r[hit.row] = null;
    this.applyRows(table, r);
    if (table._tw) this.save(table);
  }

  // Resize one column. Other columns stay put; the table width follows the sum.
  dragTo(x) {
    const d = this.drag;
    const dx = x - d.x;
    if (!dx && !d.moved) return;
    d.moved = true;
    const c = d.cols.slice();
    c[d.i] = Math.max(MIN, d.cols[d.i] + dx);
    this.apply(d.table, c);
  }

  dragRowTo(y) {
    const d = this.drag;
    const dy = y - d.y;
    if (!dy && !d.moved) return;
    d.moved = true;
    const h = Math.max(ROW_MIN, Math.round(d.startH + dy));
    const r = (d.table._twr || []).slice();
    r[d.row] = h;
    this.applyRows(d.table, r);
  }

  onUp() {
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (d.moved) {
      this.suppressClick = true;
      this.save(d.table);
      if (d.type === 'col' && d.table._tw) this.lastSavedWidths = d.table._tw.slice();
    }
  }

  // Fit column i to its longest unwrapped line. Other columns stay put.
  fit(table, i) {
    const cols = this.widths(table);
    const want = Math.ceil(Math.max(MIN, ...Array.from(table.rows, (row) => this.lineWidth(row.cells[i]))));
    cols[i] = want;
    this.apply(table, cols);
    if (table._tw) this.lastSavedWidths = table._tw.slice();
    this.save(table);
  }

  // Width of the cell's longest line with wrapping switched off, plus its padding.
  lineWidth(cell) {
    if (!cell) return 0;
    cell.classList.add('tw-measure');
    const rects = [];
    const range = document.createRange();
    const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      if (!walk.currentNode.textContent.trim()) continue;
      range.selectNodeContents(walk.currentNode);
      rects.push(...range.getClientRects());
    }
    const cellLeft = cell.getBoundingClientRect().left;
    cell.classList.remove('tw-measure');
    if (!rects.length) return 0;
    const left = Math.min(...rects.map((q) => q.left));
    const right = Math.max(...rects.map((q) => q.right));
    // Text starts after the cell's left padding; assume the same padding on the right.
    return right - left + 2 * Math.max(0, left - cellLeft) + 1;
  }

  save(table) {
    const loc = this.locate(table, new Map(), true);
    if (!loc || !loc.key) return;
    const entry = { h: this.headerOf(table), w: table._tw.slice() };
    if (table._twr) {
      entry.r = table._twr.slice();
      entry.rs = this.rowSigOf(table);
    }
    (this.data.files[loc.path] ||= {})[loc.key] = entry;
    this.scheduleSave();
  }

  isEmptyTable(table) {
    return table.rows.length > 0 && table.textContent.replace(/\s+/g, '') === '';
  }

  restore() {
    const files = this.data.files;
    const memo = new Map();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      for (const t of leaf.view.containerEl.querySelectorAll('table')) {
        if (this.isEmptyTable(t) && !t._tw) {
          const loc = this.locate(t, memo, true);
          if (loc && loc.key && !(this.data.files[loc.path] || {})[loc.key]) {
            this.apply(t, defaultWidths(this.data.defaults.w, t.rows[0].cells.length));
            this.save(t);
            continue;
          }
        }
        const loc = this.locate(t, memo);
        if (loc && loc.key && files[loc.path]) this.restoreTable(t, loc);
      }
    }
  }

  restoreTable(table, loc) {
    if (this.drag?.table === table || !table.rows.length) return;
    const entries = this.data.files[loc.path];
    const h = this.headerOf(table);
    const n = h.length;
    const e = entries[loc.key];
    const valid = (x) => !!(x && Array.isArray(x.h) && Array.isArray(x.w));
    const same = (a, b) => a.length === b.length && a.every((cell, i) => cell === b[i]);
    const fill = (oldH, oldW) => remap(oldH, oldW, h).map((w, j) => {
      if (w != null) return w;
      return Math.min(320, Math.max(NEW_COL_MIN, Math.ceil(Math.max(0, ...Array.from(table.rows, (r) => this.lineWidth(r.cells[j]))))));
    });

    const withRows = (src) => {
      const next = { h, w: cols };
      if (Array.isArray(src.r)) next.r = src.r.slice();
      if (Array.isArray(src.rs)) next.rs = src.rs.slice();
      return next;
    };

    let cols;
    let rows;
    let changed = false;
    if (valid(e) && same(e.h, h) && e.w.length === n) {
      cols = e.w;
      rows = e.r;
    } else if (!loc.key.startsWith('h:') && h.some((cell) => cell !== '')) {
      const hits = [];
      for (const k of Object.keys(entries)) {
        if (k.startsWith('h:')) continue;
        const x = entries[k];
        if (valid(x) && same(x.h, h)) hits.push(k);
      }
      if (hits.length === 1 && hits[0] !== loc.key) {
        const k = hits[0];
        const tmp = entries[loc.key];
        entries[loc.key] = entries[k];
        if (tmp) entries[k] = tmp;
        else delete entries[k];
        const swapped = entries[loc.key];
        rows = swapped.r;
        if (swapped.w.length === n) cols = swapped.w;
        else {
          cols = fill(swapped.h, swapped.w);
          entries[loc.key] = withRows(swapped);
        }
        changed = true;
      } else if (valid(e) && headersSimilar(e.h, h)) {
        cols = fill(e.h, e.w);
        rows = e.r;
        entries[loc.key] = withRows(e);
        changed = true;
      } else {
        return;
      }
    } else if (valid(e) && headersSimilar(e.h, h)) {
      cols = fill(e.h, e.w);
      rows = e.r;
      entries[loc.key] = withRows(e);
      changed = true;
    } else {
      return;
    }

    const kept = entries[loc.key];
    if (kept && Array.isArray(kept.r)) {
      const cur = this.rowSigOf(table);
      if (!Array.isArray(kept.rs)) {
        rows = kept.r;
        kept.rs = cur;
        changed = true;
      } else if (kept.rs.length === cur.length && kept.rs.every((s, i) => s === cur[i])) {
        rows = kept.r;
      } else {
        const r2 = remapRows(kept.rs, kept.r, cur);
        kept.r = r2;
        kept.rs = cur;
        rows = r2;
        changed = true;
      }
    }

    if (!this.intact(table, cols)) this.apply(table, cols);
    if (!this.rowsIntact(table, rows)) this.applyRows(table, rows);
    if (changed) this.scheduleSave();
  }

  intact(table, cols) {
    return table._tw?.join() === cols.join() && table.classList.contains('tw-frozen') &&
      !!table.querySelector(':scope > colgroup');
  }

  rowsIntact(table, r) {
    if (!Array.isArray(r)) return true;
    for (let k = 0; k < table.rows.length; k++) {
      const want = Number.isFinite(r[k]) ? r[k] + 'px' : '';
      if (table.rows[k].style.height !== want) return false;
    }
    return true;
  }
};

module.exports.helpers = { tableOrdinal, remap, remapRows, defaultWidths, headersSimilar };
