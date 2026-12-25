// View bar: tabs while they fit; when they overflow, arrows, faded edges,
// horizontal mouse wheel and a searchable "all" list. Shortcuts: [ and ] switch views, / opens the list.
import { session } from './boards.js';
const $ = id => document.getElementById(id);
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const label = v => v.replace(/[-_]+/g, ' ').trim();
const split = v => { const m = /^(\d+)[-_ ]+(.*)$/.exec(v); return m ? [m[1], label(m[2])] : ['', label(v)]; };
const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// visible: views with a drawing (can be linked to); shown: the ones that appear as tabs
let state = { current: null, views: [], visible: [], shown: [], hidden: new Set() }, options = {}, folded = false, go = () => {}, ready = false, active = 0;

function tabContent(el, v) {
  const [n, name] = split(v);
  el.textContent = '';
  if (n) { const b = document.createElement('span'); b.className = 'vnum'; b.textContent = n; el.append(b); }
  el.append(name);
}

const step = (v, dir) => { // one step along the bar, swapping with the neighbor in sight
  const next = state.shown[state.shown.indexOf(v) + dir];
  if (next) options.run(`tabs move ${v} ${dir < 0 ? 'before' : 'after'}=${next}`);
};
async function toggleHidden(v) {
  if (state.hidden.has(v)) return options.run(`tabs show ${v}`);
  const i = state.shown.indexOf(v), next = v === state.current && (state.shown[i + 1] ?? state.shown[i - 1]);
  await options.run(`tabs hide ${v}`);
  if (next) go(next); // the open tab stays in sight while it is the current one
}
function removeView(v) {
  if (confirm(`Delete the view "${label(v)}"? Its drawing is erased and this cannot be undone.`)) options.run(`tabs del ${v}`);
}
function setFolded(on) {
  folded = on;
  try { localStorage.setItem('pencilwright.tabs.' + session, on ? 'folded' : ''); } catch { /* lasts until the tab closes */ }
  paintFold(); syncOverflow(); reveal();
}
function paintFold() {
  $('viewsWrap').classList.toggle('folded', folded);
  $('viewsFold').textContent = folded ? 'Show the tab bar' : 'Collapse the tab bar';
  $('viewsAllText').textContent = folded ? label(state.current || '') : 'All';
}

// Drag to reorder, in the bar (horizontal) and in the list (vertical). On touch, the gesture still scrolls.
let dropped = false;
function sortable(box, vertical) {
  let drag = null;
  const clear = () => box.querySelectorAll('.dropBefore,.dropAfter').forEach(el => el.classList.remove('dropBefore', 'dropAfter'));
  box.addEventListener('pointerdown', ev => {
    const el = ev.target.closest('[data-view]');
    if (options.tools && el && !ev.button && ev.pointerType !== 'touch' && !ev.target.closest('.vact')) drag = { el, x: ev.clientX, y: ev.clientY };
  });
  addEventListener('pointermove', ev => {
    if (!drag || (!drag.on && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 6)) return;
    if (!drag.on) { drag.on = true; box.classList.add('sorting'); drag.el.classList.add('lifted'); }
    const r = box.getBoundingClientRect(), at = vertical ? ev.clientY : ev.clientX, start = vertical ? r.top : r.left, end = vertical ? r.bottom : r.right;
    box.scrollBy({ [vertical ? 'top' : 'left']: at < start + 30 ? -12 : at > end - 30 ? 12 : 0, behavior: 'instant' });
    clear();
    const others = [...box.querySelectorAll('[data-view]')].filter(el => el !== drag.el);
    const next = others.find(el => { const b = el.getBoundingClientRect(); return at < (vertical ? b.top + b.height / 2 : b.left + b.width / 2); });
    drag.ref = next || others.at(-1); drag.place = next ? 'before' : 'after';
    drag.ref?.classList.add(next ? 'dropBefore' : 'dropAfter');
  });
  const finish = save => () => {
    const d = drag; drag = null;
    if (!d?.on) return;
    clear(); box.classList.remove('sorting'); d.el.classList.remove('lifted');
    dropped = true; setTimeout(() => { dropped = false; }); // the click that comes along does not switch views
    if (save && d.ref) options.run(`tabs move ${d.el.dataset.view} ${d.place}=${d.ref.dataset.view}`);
  };
  addEventListener('pointerup', finish(true));
  addEventListener('pointercancel', finish(false));
}

function openMenu(v, x, y) {
  const menu = $('tabMenu'), i = state.shown.indexOf(v);
  menu.textContent = '';
  const add = (text, run, off, cls = '') => {
    const b = document.createElement('button');
    b.textContent = text; b.disabled = !!off; b.className = cls;
    b.onclick = () => { menu.hidePopover(); run(); };
    menu.append(b);
  };
  add('Move left', () => step(v, -1), i <= 0);
  add('Move right', () => step(v, 1), i < 0 || i === state.shown.length - 1);
  add(state.hidden.has(v) ? 'Show tab' : 'Hide tab', () => toggleHidden(v));
  add('Delete view…', () => removeView(v), state.views.length < 2, 'danger');
  menu.showPopover();
  menu.style.left = Math.min(x, innerWidth - menu.offsetWidth - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 8) + 'px';
  menu.querySelector('button:not(:disabled)')?.focus();
}

function syncOverflow() {
  const nav = $('views'), wrap = $('viewsWrap');
  const over = nav.scrollWidth > nav.clientWidth + 2;
  const left = nav.scrollLeft > 2, right = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2;
  wrap.classList.toggle('over', over);
  wrap.classList.toggle('l', over && left);
  wrap.classList.toggle('r', over && right);
}

function reveal(smooth) {
  const on = $('views').querySelector('.on');
  on?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: smooth && !reduced() ? 'smooth' : 'auto' });
}

function init() {
  ready = true;
  const nav = $('views');
  nav.addEventListener('scroll', syncOverflow, { passive: true });
  // the vertical wheel scrolls tabs horizontally (the canvas keeps the zoom)
  nav.addEventListener('wheel', ev => {
    if (nav.scrollWidth <= nav.clientWidth || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
    ev.preventDefault();
    nav.scrollLeft += ev.deltaY;
  }, { passive: false });
  const page = dir => nav.scrollBy({ left: dir * nav.clientWidth * 0.7, behavior: reduced() ? 'auto' : 'smooth' });
  $('viewsPrev').onclick = () => page(-1);
  $('viewsNext').onclick = () => page(1);
  try { folded = (localStorage.getItem('pencilwright.tabs.' + session) ?? localStorage.getItem('lousa.tabs.' + (session === 'main' ? 'principal' : session))) === 'folded'; } catch { /* storage unavailable */ }
  $('viewsFold').onclick = () => setFolded(!folded);
  sortable(nav, false); sortable($('viewsList'), true);
  nav.addEventListener('contextmenu', ev => {
    const el = ev.target.closest('[data-view]');
    if (!el || !options.tools) return;
    ev.preventDefault(); openMenu(el.dataset.view, ev.clientX, ev.clientY);
  });
  nav.addEventListener('keydown', ev => {
    const v = ev.target.dataset?.view;
    if (!v || !options.tools || !ev.altKey || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
    ev.preventDefault(); step(v, ev.key === 'ArrowLeft' ? -1 : 1);
  });
  if (globalThis.ResizeObserver) new ResizeObserver(syncOverflow).observe(nav);

  const all = $('viewsAll'), search = $('viewsSearch');
  all.addEventListener('toggle', () => {
    if (!all.open) return;
    search.value = '';
    renderList();
    search.focus();
  });
  search.addEventListener('input', () => { active = 0; renderList(); });
  search.addEventListener('keydown', ev => {
    const items = [...$('viewsList').children];
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      active = (active + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
      paintActive(items);
    } else if (ev.key === 'Enter' && items[active]) {
      ev.preventDefault();
      choose(items[active].dataset.view);
    } else if (ev.key === 'Escape') {
      all.open = false;
      all.querySelector('summary').focus();
    }
  });
  addEventListener('pointerdown', ev => { if (all.open && !all.contains(ev.target)) all.open = false; });
}

function paintActive(items) {
  items.forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
  items[active]?.scrollIntoView({ block: 'nearest' });
  if (items[active]) $('viewsSearch').setAttribute('aria-activedescendant', items[active].id);
}

function choose(v) {
  if (dropped) return;
  $('viewsAll').open = false;
  if (v !== state.current) go(v);
}

function renderList() {
  const list = $('viewsList'), q = fold($('viewsSearch').value.trim());
  list.textContent = '';
  const hits = state.visible.filter(v => !q || fold(label(v)).includes(q));
  if (!q) active = Math.max(0, hits.indexOf(state.current));
  active = Math.min(active, Math.max(0, hits.length - 1));
  hits.forEach((v, i) => {
    const el = document.createElement('div');
    el.id = 'vopt-' + i; el.dataset.view = v; el.setAttribute('role', 'option');
    if (v === state.current) el.setAttribute('aria-current', 'true');
    tabContent(el, v);
    const off = state.hidden.has(v);
    if (off) el.classList.add('off');
    if (options.tools) {
      const act = document.createElement('span'); act.className = 'vact';
      const button = (text, icon, run) => {
        const b = document.createElement('button');
        b.type = 'button'; b.title = text; b.setAttribute('aria-label', `${text}: ${label(v)}`);
        b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${icon}"/></svg>`;
        b.onclick = ev => { ev.stopPropagation(); run(); };
        act.append(b);
      };
      const eye = 'M2 12q10-14 20 0-10 14-20 0M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6';
      button(off ? 'Show tab' : 'Hide tab', off ? eye + 'M4 20 20 4' : eye, () => toggleHidden(v));
      if (state.views.length > 1) button('Delete view', 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15', () => removeView(v));
      el.append(act);
    }
    el.onclick = () => choose(v);
    el.onpointermove = () => { if (active !== i) { active = i; paintActive([...list.children]); } };
    list.append(el);
  });
  if (!hits.length) { const el = document.createElement('p'); el.className = 'vnone'; el.textContent = 'No view with that name'; list.append(el); }
  paintActive([...list.children].filter(el => el.dataset.view));
}

// views: names in order; empty: names of views with nothing in them (hidden unless current)
export function renderViews(current, views, empty = [], onPick, opts = {}) {
  if (onPick) go = onPick;
  options = opts;
  const wrap = $('viewsWrap'), nav = $('views');
  const blank = new Set(empty.filter(v => v !== current)), hidden = new Set(opts.hidden || []);
  const visible = views.filter(v => !blank.has(v)), shown = visible.filter(v => v === current || !hidden.has(v));
  const same = state.current === current && state.shown.join('\n') === shown.join('\n');
  state = { current, views, visible, shown, hidden };
  wrap.hidden = visible.length < 2;
  if (wrap.hidden) return;
  if (!ready) init();
  $('viewsCount').textContent = visible.length;
  paintFold();
  if ($('viewsAll').open) renderList();
  if (!same) {
    const focused = nav.contains(document.activeElement) && document.activeElement.dataset.view;
    nav.textContent = '';
    for (const v of shown) {
      const b = document.createElement('button');
      tabContent(b, v); b.dataset.view = v;
      b.className = v === current ? 'on' : '';
      if (v === current) b.setAttribute('aria-current', 'page');
      b.title = label(v);
      b.onclick = () => !dropped && v !== current && go(v);
      nav.append(b);
      if (v === focused) b.focus();
    }
  }
  syncOverflow(); reveal(same); // scrollWidth already forces layout; no rAF, which would wake the drawing loop
}

// [ and ] walk through the visible views; / opens the list with the search
export function viewKey(ev) {
  if (!ready || $('viewsWrap').hidden) return false;
  const { shown, current } = state, i = shown.indexOf(current);
  if (ev.key === '[' || ev.key === ']') {
    const next = shown[i + (ev.key === ']' ? 1 : -1)];
    if (next) go(next);
    return true;
  }
  if (ev.key === '/') { ev.preventDefault(); $('viewsAll').open = true; return true; }
  return false;
}

// The path belongs to the screen. Views and links belong to the board.
export function detailNavigation(post) {
  const trail = [], badges = new Map();
  const path = $('detailPath'), layer = $('detailLayer'), edit = $('detailEdit');
  const dialog = $('detailDialog'), select = $('detailSelect');
  let dirty = true, editing = null, editable = null, supported = false;
  const name = v => label(v) || v;
  const available = v => v && v !== state.current && state.visible.includes(v);
  const back = () => { if (trail.length) go(trail.at(-1).view); };

  function renderPath(current) {
    path.hidden = !trail.length;
    path.textContent = '';
    if (!trail.length) return;
    const button = document.createElement('button');
    button.setAttribute('aria-label', 'Back to ' + name(trail.at(-1).view));
    button.title = 'Back (Esc)';
    button.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 12H5m6-6-6 6 6 6"/></svg>';
    button.onclick = back;
    path.append(button);
    for (const { view } of trail) {
      const item = document.createElement('button');
      item.textContent = item.title = name(view);
      item.onclick = () => go(view);
      path.append(item, '›');
    }
    const here = document.createElement('strong');
    here.textContent = here.title = name(current);
    here.setAttribute('aria-current', 'page');
    path.append(here);
    path.scrollLeft = path.scrollWidth;
  }

  function transition(op, previous, cam, selected) {
    dirty = true;
    if (op.view != null) supported = op.detailNavigation === true;
    if (dialog.open) dialog.close();
    if (op.views) prune(op.views);
    if (op.view == null || previous === op.view) return;
    const index = trail.findIndex(item => item.view === op.view);
    let restore;
    if (index >= 0) restore = trail.splice(index)[0];
    else if (op.via && previous) trail.push({ view: previous, cam: { ...cam }, selected });
    else trail.length = 0;
    renderPath(op.view);
    return restore;
  }

  function rebuild(nodes) {
    dirty = false;
    badges.clear();
    layer.textContent = '';
    if (!supported) return;
    for (const n of nodes.values()) {
      if (!available(n.detail) || n._dying) continue;
      const b = document.createElement('button');
      b.className = 'detailBadge';
      b.setAttribute('aria-label', `Open ${name(n.detail)} from ${n.label || n.id}`);
      b.dataset.target = name(n.detail);
      b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 17 17 7M7 7h10v10"/></svg>';
      b.onclick = () => post('/run', 'enter id=' + JSON.stringify(n.id));
      badges.set(n.id, b);
      layer.append(b);
    }
  }

  function frame(nodes, positions, selected, cam, spot) {
    if (dirty) rebuild(nodes);
    const chosen = nodes.get(selected);
    const enabled = supported && chosen && !chosen._dying && (state.visible.length > 1 || chosen.detail);
    editable = enabled ? chosen : null;
    if (edit.hidden !== !editable) edit.hidden = !editable;
    if (dialog.open && editing !== editable?.id) dialog.close();
    for (const [id, button] of badges) {
      const p = positions.get(id);
      const hidden = !p || !!(spot && !spot.off && !spot.ids.has(id));
      if (button.hidden !== hidden) button.hidden = hidden;
      if (hidden) continue;
      const x = Math.round((p.x + p.w - cam.x) * cam.z);
      const y = Math.round((p.y - cam.y) * cam.z);
      const transform = `translate(${x - 13}px, ${y - 13}px)`;
      if (button.style.transform !== transform) button.style.transform = transform;
    }
  }

  edit.onclick = () => {
    const n = editable;
    if (!n) return;
    editing = n.id;
    $('detailTitle').textContent = n.label || n.id;
    select.textContent = '';
    select.add(new Option('No link', ''));
    for (const v of state.visible) if (v !== state.current) select.add(new Option(name(v), v));
    if (n.detail && !available(n.detail)) select.add(new Option(name(n.detail) + ' (pendente)', n.detail));
    select.value = n.detail || '';
    dialog.showModal();
    select.focus();
  };
  $('detailForm').onsubmit = ev => {
    ev.preventDefault();
    dialog.close();
    post('/ops', { ops: [{ op: 'set', id: editing, props: { detail: select.value } }] });
  };
  $('detailCancel').onclick = () => dialog.close();

  function key(ev) {
    if (dialog.open) return true;
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return false;
    if (ev.key === 'Escape' && trail.length && !document.querySelector('details[open]') &&
        !($('shortcuts').popover && $('shortcuts').matches(':popover-open'))) {
      back();
      return true;
    }
    if (ev.key.toLowerCase() === 'l' && !edit.hidden) { edit.click(); return true; }
    return false;
  }
  // A deleted view leaves the path; going back to it would recreate it empty.
  function prune(views) {
    const kept = trail.filter(item => views.includes(item.view));
    dirty = true;
    if (kept.length !== trail.length) { trail.splice(0, trail.length, ...kept); renderPath(state.current); }
  }
  return { frame, key, transition, prune, invalidate() { dirty = true; } };
}
