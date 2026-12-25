const prefix = globalThis.location?.pathname.match(/^\/s\/([a-z0-9-]+)\//);
export const session = prefix?.[1] || 'main';
export const endpoint = path => (prefix ? '/s/' + session : '') + path;

const pencil = '"Segoe Print","Ink Free","Bradley Hand","Comic Sans MS",cursive';
const paper = {
  paper: '#f6f1e4', panel: '#fffcf4', ink: '#302e29', muted: '#6b6459', accent: '#a05d13', mark: '#ffd15f',
  note: '#ffeca6', fold: '#e6c867', grid: 'rgba(44,90,160,.12)', font: pencil, wobble: 1, width: 1, ghost: .28,
  colors: ['#2a2a2e', '#af352b', '#285699', '#247049', '#ad570d', '#754096', '#706957', '#825037', '#136e70'],
};
const themes = {
  paper,
  chalk: {
    ...paper, dark: true, paper: '#183b34', panel: '#22473e', ink: '#f5f3df', muted: '#c5d7cc', accent: '#ffdb83', mark: '#ebc86e',
    note: '#554e30', fold: '#8f8049', grid: null, wobble: 1.25, width: 1.33, ghost: .39,
    colors: ['#fbf7e7','#ff9a85','#8ccfff','#a4e6a2','#ffce72','#dbb2fb','#bdcdc2','#e3ba91','#7aebdb'],
  },
  blueprint: {
    ...paper, dark: true, paper: '#113861', panel: '#19446f', ink: '#edf8ff', muted: '#c3dbef', accent: '#87eaff', mark: '#62dcfa',
    note: '#234d74', fold: '#407397', grid: '#92cfff26', font: 'Consolas,"Courier New",monospace', wobble: 0, width: .92, ghost: 0,
    colors: ['#f1faff','#ffab98','#87e4ff','#94f1c2','#ffdc81','#e1bcff','#bed8ee','#ffcfad','#76f2e6'],
  },
  whiteboard: {
    ...paper, paper: '#fcfdfd', panel: '#ffffff', ink: '#202b37', muted: '#536270', accent: '#205cce', mark: '#86c6ff',
    grid: null, wobble: .48, width: 1.55, ghost: .08,
    colors: ['#1f2c38','#c42b38','#1457ba','#007451','#b65a12','#7032a0','#546473','#873e21','#007581'],
  },
  notebook: {
    ...paper, paper: '#fffdf5', panel: '#fffef9', ink: '#203966', muted: '#59657d', accent: '#244a9d', mark: '#f9c94a',
    grid: '#76a5d94a', wobble: .68, width: 1.04, ghost: .12,
    colors: ['#24427c','#b52c46','#1b53b6','#127055','#a45312','#71389b','#5a6582','#814231','#106d84'],
  },
  rain2049: {
    dark: true, paper: '#10131d', panel: '#171b26', ink: '#fff0d9', muted: '#c7bdb7', accent: '#ffae60', mark: '#ff8438',
    note: '#40251e', fold: '#865133', grid: null, font: '"Bahnschrift","Segoe UI",sans-serif', wobble: 0, width: 1.18, ghost: 0,
    colors: ['#ffeace','#ff8194','#7cdcff','#a1ed9b','#ffb464','#f89bda','#c2c4d2','#eab192','#69f6d8'],
  },
  orbital: {
    dark: true, paper: '#071521', panel: '#102536', ink: '#e1faff', muted: '#9ebfd1', accent: '#57f5ed', mark: '#40e6df',
    note: '#15344a', fold: '#28617c', grid: '#67dafa25', halo: '#10334a', font: '"Segoe UI",system-ui,sans-serif', wobble: 0, width: 1.08, ghost: 0,
    colors: ['#e1faff','#ff8191','#66caff','#83f6ae','#ffbe68','#c7a5ff','#a5bed2','#f2b591','#53f3e1'],
  },
  synthwave: {
    dark: true, paper: '#1b1030', panel: '#2b1945', ink: '#fff1ff', muted: '#d2bce7', accent: '#ff88dc', mark: '#ff62c5',
    note: '#41204d', fold: '#86477e', grid: '#cb80ff19', halo: '#451947', font: 'Consolas,"Courier New",monospace', wobble: 0, width: 1.25, ghost: 0,
    colors: ['#fff1ff','#ff8099','#89bcff','#8dffc0','#ffd478','#f39fff','#c9badf','#ffb093','#59f6fb'],
  },
  editorial: {
    paper: '#faf7f1', panel: '#fffefa', ink: '#292326', muted: '#6d605e', accent: '#992e39', mark: '#e39882',
    note: '#f9e2c9', fold: '#e8bba2', grid: null, font: 'Georgia,"Times New Roman",serif', wobble: 0, width: .92, ghost: 0,
    colors: ['#292326','#a3233d','#224d83','#2d6042','#9e4616','#75416f','#615a59','#774536','#126264'],
  },
};
export function setupThemes(apply) {
  const key = 'pencilwright.theme.' + session;
  const menu = document.getElementById('themes');
  const buttons = menu.querySelectorAll('[data-pick]');
  function select(id) {
    if (!Object.hasOwn(themes, id)) id = 'paper';
    const t = themes[id];
    const root = document.documentElement;
    root.dataset.theme = id;
    root.style.colorScheme = t.dark ? 'dark' : 'light';
    for (const name of ['paper','panel','ink','muted','accent','mark']) root.style.setProperty('--' + name, t[name]);
    root.style.setProperty('--hand', t.font);
    root.style.setProperty('--rule', t.dark ? '#e7f5ff36' : '#50422628');
    root.style.setProperty('--hover', t.dark ? '#ffffff15' : '#5e441210');
    root.style.setProperty('--danger', t.colors[1]);
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.pick === id));
    const [graphite,red,blue,green,orange,purple,gray,brown,teal] = t.colors;
    apply({ ...t, id, palette: { graphite, black: t.dark ? graphite : '#17191e', red, blue, green, orange, purple, gray, grey: gray, brown, teal } });
  }
  let initial;
  try { initial = localStorage.getItem(key) ?? localStorage.getItem('lousa.theme.' + (session === 'main' ? 'principal' : session)); } catch { /* storage unavailable */ }
  select(initial);
  for (const b of buttons) b.onclick = () => {
    select(b.dataset.pick);
    try { localStorage.setItem(key, b.dataset.pick); } catch { /* lasts until the tab closes */ }
    menu.open = false;
    menu.querySelector('summary').focus();
  };
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) menu.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') menu.open = false; });
}

function label(id) {
  if (id === 'main') return 'Main';
  const match = /^(codex|claude|mcp)-([a-f0-9]{16})$/.exec(id);
  return match ? match[1][0].toUpperCase() + match[1].slice(1) + ' · ' + match[2].slice(0, 6) : id;
}
function address(id) {
  const root = id === 'main';
  return 'http://' + (root ? '' : id + '.') + 'localhost:' + location.port + (root ? '/' : '/s/' + id + '/');
}
export function showTitle(title) {
  const text = title || label(session);
  document.title = text + ' · Pencilwright';
  document.getElementById('boardTitle').textContent = text;
}

export function setupBoards() {
  const menu = document.getElementById('boards');
  const list = document.getElementById('boardList');
  const status = document.getElementById('boardStatus');
  showTitle('');
  menu.title = 'Switch board · ' + session;
  menu.addEventListener('toggle', async () => {
    if (!menu.open) return;
    status.textContent = '';
    list.textContent = 'Loading…';
    try {
      const items = await (await fetch('/sessions')).json();
      list.replaceChildren();
      for (const item of items) {
        const link = document.createElement('a');
        link.href = address(item.id);
        link.title = item.id;
        link.textContent = item.title || label(item.id);
        if (item.id === session) {
          link.setAttribute('aria-current', 'page');
          link.onclick = event => { event.preventDefault(); menu.open = false; };
        }
        const detail = document.createElement('small');
        detail.textContent = item.id === session ? 'Current' : item.clients ? 'Open' : '';
        link.appendChild(detail);
        list.appendChild(link);
      }
    } catch { list.textContent = 'Could not list the boards.'; }
  });
  document.addEventListener('pointerdown', event => { if (!menu.contains(event.target)) menu.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') menu.open = false; });
  document.getElementById('boardNew').onclick = () => {
    const id = prompt('New board name (lowercase letters, numbers and hyphens)');
    if (!id) return;
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(id)) { status.textContent = 'Use up to 48 lowercase letters, numbers and hyphens.'; return; }
    window.open(address(id), '_blank', 'noopener');
    menu.open = false;
  };
  document.getElementById('boardRename').onclick = async () => {
    const title = prompt('Board title', document.getElementById('boardTitle').textContent)?.trim();
    if (!title) return;
    try {
      const result = await (await fetch(endpoint('/title'), { method: 'POST', body: title })).json();
      if (!result.ok) throw new Error(result.error);
      showTitle(title);
      menu.open = false;
    } catch (e) { status.textContent = e.message; }
  };
  document.getElementById('boardCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(address(session)); status.textContent = 'Link copied'; }
    catch { status.textContent = address(session); }
  };
}
