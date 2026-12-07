'use strict';

const api = window.anylist;

const state = {
  view: 'lists',
  lists: [],
  selectedListId: null,
  listTab: 'items', // 'items' | 'favorites' | 'recent'
  recipes: [],
  selectedRecipeId: null,
  events: [],
  labels: [],
  calMonth: startOfMonth(new Date()),
  loaded: { lists: false, recipes: false, events: false },
};

// ---- Utilities -------------------------------------------------------------

const $ = (sel) => document.querySelector(sel);

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(message, isError = false) {
  const root = $('#toast-root');
  const t = document.createElement('div');
  t.className = 'toast' + (isError ? ' error' : '');
  t.textContent = message;
  root.appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transition = 'opacity 0.3s';
    setTimeout(() => t.remove(), 300);
  }, isError ? 4000 : 2000);
}

function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function fmtDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function minutesToLabel(sec) {
  if (!sec) return null;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// ---- Screens ---------------------------------------------------------------

function show(id) {
  for (const s of ['login', 'splash', 'app']) {
    $('#' + s).classList.toggle('hidden', s !== id);
  }
}

async function init() {
  show('splash');
  try {
    const status = await api.auth.status();
    if (status.loggedIn) {
      return enterApp();
    }
    if (status.hasStored) {
      try {
        const ok = await api.auth.autoLogin();
        if (ok) return enterApp();
      } catch (err) {
        console.warn('Auto-login failed:', err.message);
      }
    }
  } catch (err) {
    console.error(err);
  }
  show('login');
}

// ---- Login -----------------------------------------------------------------

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#login-email').value.trim();
  const password = $('#login-password').value;
  const remember = $('#login-remember').checked;
  const btn = $('#login-submit');
  const errEl = $('#login-error');
  errEl.textContent = '';
  btn.disabled = true;
  btn.textContent = 'Signing in…';
  try {
    await api.auth.login(email, password, remember);
    $('#login-password').value = '';
    await enterApp();
  } catch (err) {
    errEl.textContent = err.message || 'Sign in failed.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign In';
  }
});

async function enterApp() {
  show('app');
  state.view = 'lists';
  state.loaded = { lists: false, recipes: false, events: false };
  setActiveNav();
  await loadView('lists');
}

// ---- Navigation ------------------------------------------------------------

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.view = btn.dataset.view;
    setActiveNav();
    loadView(state.view);
  });
});

function setActiveNav() {
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === state.view);
  });
}

$('#logout-btn').addEventListener('click', async () => {
  try {
    await api.auth.logout();
  } catch (err) {
    /* ignore */
  }
  state.lists = [];
  state.recipes = [];
  state.events = [];
  show('login');
});

async function loadView(view) {
  const content = $('#content');
  if (view === 'lists') {
    if (!state.loaded.lists) {
      content.innerHTML = loadingPane();
      try {
        state.lists = await api.lists.getAll();
        state.loaded.lists = true;
        if (!state.selectedListId && state.lists.length) {
          state.selectedListId = state.lists[0].identifier;
        }
      } catch (err) {
        return renderError(err);
      }
    }
    renderLists();
  } else if (view === 'recipes') {
    if (!state.loaded.recipes) {
      content.innerHTML = loadingPane();
      try {
        state.recipes = await api.recipes.getAll();
        state.loaded.recipes = true;
      } catch (err) {
        return renderError(err);
      }
    }
    renderRecipes();
  } else if (view === 'mealplan') {
    if (!state.loaded.events) {
      content.innerHTML = loadingPane();
      try {
        const data = await api.events.getAll();
        state.events = data.events;
        state.labels = data.labels;
        state.loaded.events = true;
      } catch (err) {
        return renderError(err);
      }
    }
    renderMealPlan();
  }
}

function loadingPane() {
  return '<div class="empty"><div class="spinner"></div></div>';
}

function renderError(err) {
  $('#content').innerHTML =
    `<div class="empty"><div class="big">⚠️</div><div>${esc(err.message || 'Something went wrong')}</div>
     <button class="btn" onclick="location.reload()">Reload</button></div>`;
}

// ---- Lists view ------------------------------------------------------------

const SORTERS = {
  alphabetical: (a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }),
  manual: (a, b) => {
    const ai = a.sortIndex == null ? Number.MAX_SAFE_INTEGER : a.sortIndex;
    const bi = b.sortIndex == null ? Number.MAX_SAFE_INTEGER : b.sortIndex;
    return ai - bi;
  },
};

function sortItems(list, items) {
  const sorter = SORTERS[(list.settings && list.settings.sortOrder) || 'manual'] || SORTERS.manual;
  // Array.prototype.sort is stable, so ties keep AnyList's original order.
  return items.slice().sort(sorter);
}

// Group unchecked items by their AnyList category, ordered by the list's aisle
// ordering. Uncategorized items fall to the bottom. If the list has categories
// hidden (or has none), returns a single unnamed group.
function groupItemsByCategory(list, items) {
  if (list.hideCategories) {
    return [{ id: null, name: null, items: sortItems(list, items) }];
  }
  const groups = new Map();
  for (const it of items) {
    const key = it.categoryId || '__uncat__';
    if (!groups.has(key)) {
      groups.set(key, { id: it.categoryId || null, name: it.category || null, items: [] });
    }
    groups.get(key).items.push(it);
  }

  // If nothing has a category, don't show a single "Uncategorized" header.
  if (groups.size === 1 && groups.has('__uncat__')) {
    return [{ id: null, name: null, items: sortItems(list, items) }];
  }

  const order = list.categoryOrder || [];
  const rank = (g) => {
    if (!g.id) return Number.MAX_SAFE_INTEGER; // uncategorized last
    const i = order.indexOf(g.id);
    return i === -1 ? Number.MAX_SAFE_INTEGER - 1 : i;
  };
  return Array.from(groups.values())
    .sort((a, b) => {
      const r = rank(a) - rank(b);
      return r !== 0 ? r : (a.name || 'Uncategorized').localeCompare(b.name || 'Uncategorized');
    })
    .map((g) => ({ ...g, name: g.name || 'Uncategorized', items: sortItems(list, g.items) }));
}

const lower = (s) => (s || '').toLowerCase();

// Same rule as the main process: capitalize the first letter of each word and
// leave the rest as typed. Used so suggestions show the name you'll end up with.
function normalizeItemName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function isFavorite(list, name) {
  const n = lower(name);
  return (list.favorites || []).some((f) => lower(f.name) === n);
}

function activeItemNamed(list, name) {
  const n = lower(name);
  return list.items.find((i) => !i.checked && lower(i.name) === n);
}

function currentList() {
  return state.lists.find((l) => l.identifier === state.selectedListId) || state.lists[0];
}

// Run a list mutation, swap in the returned list, and redraw.
async function mutateList(promise, { successMessage } = {}) {
  try {
    const updated = await promise;
    if (updated) replaceList(updated);
    renderLists();
    if (successMessage) toast(successMessage);
    return updated;
  } catch (err) {
    toast(err.message, true);
    return null;
  }
}

function starButton(list, name) {
  if (!list.canFavorite) return '';
  const on = isFavorite(list, name);
  return `<button class="star ${on ? 'on' : ''}" data-act="star" data-name="${esc(name)}"
            title="${on ? 'Remove from favorites' : 'Add to favorites'}">${on ? '★' : '☆'}</button>`;
}

function renderLists() {
  const content = $('#content');
  if (!state.lists.length) {
    content.innerHTML = '<div class="empty"><div class="big">📝</div><div>No lists found.</div></div>';
    return;
  }
  const list = currentList();
  state.selectedListId = list.identifier;
  const tab = state.listTab || 'items';

  const sub = state.lists
    .map(
      (l) => `
    <div class="sublist-item ${l.identifier === list.identifier ? 'active' : ''}" data-list="${esc(l.identifier)}">
      <span>${esc(l.name)}</span>
      <span class="count">${l.items.filter((i) => !i.checked).length}</span>
    </div>`
    )
    .join('');

  const active = list.items.filter((i) => !i.checked);
  const done = sortItems(list, list.items.filter((i) => i.checked));

  const subtitle =
    active.length === 0 && done.length === 0
      ? ''
      : `${active.length} item${active.length === 1 ? '' : 's'}${done.length ? ` · ${done.length} crossed off` : ''}`;

  const tabs = `
    <div class="seg" role="tablist">
      <button class="seg-btn ${tab === 'items' ? 'on' : ''}" data-tab="items">List</button>
      <button class="seg-btn ${tab === 'favorites' ? 'on' : ''}" data-tab="favorites">Favorites${list.favorites.length ? ` <span class="seg-count">${list.favorites.length}</span>` : ''}</button>
      <button class="seg-btn ${tab === 'recent' ? 'on' : ''}" data-tab="recent">Recent${list.recent.length ? ` <span class="seg-count">${list.recent.length}</span>` : ''}</button>
    </div>`;

  let body;
  if (tab === 'favorites') body = renderStarterTab(list, list.favorites, 'favorites');
  else if (tab === 'recent') body = renderStarterTab(list, list.recent, 'recent');
  else body = renderItemsTab(list, active, done);

  content.innerHTML = `
    <aside class="subpane">
      <div class="subpane-header">Lists</div>
      ${sub}
    </aside>
    <div class="main-pane">
      <div class="main-header">
        <div class="header-title">
          <h2>${esc(list.name)}</h2>
          ${subtitle ? `<div class="header-sub">${subtitle}</div>` : ''}
        </div>
        <div class="header-actions">
          <button class="btn btn-icon" id="list-menu-btn" title="List actions and settings" aria-label="List actions and settings">⋯</button>
        </div>
      </div>
      <div class="add-bar">
        <div class="ac-wrap">
          <input id="add-item-name" type="text" placeholder="Add an item…" autocomplete="off" spellcheck="false" />
          <div id="ac-menu" class="ac-menu hidden" role="listbox"></div>
        </div>
        <input id="add-item-qty" class="qty" type="text" placeholder="Qty" />
        <button class="btn btn-primary" id="add-item-btn">Add</button>
      </div>
      <div class="tab-row">${tabs}</div>
      <div class="items">${body}</div>
    </div>`;

  wireListsView(list);
}

function renderItemRow(list, it) {
  return `
    <div class="item-row ${it.checked ? 'done' : ''}" data-item="${esc(it.identifier)}">
      <button class="checkbox ${it.checked ? 'checked' : ''}" data-act="toggle" aria-label="${it.checked ? 'Uncross' : 'Cross off'}">${it.checked ? '✓' : ''}</button>
      <div class="item-main" data-act="edit">
        <div class="item-name">${esc(it.name)}</div>
        ${it.details ? `<div class="item-detail">${esc(it.details)}</div>` : ''}
      </div>
      ${it.quantity ? `<span class="item-qty">${esc(it.quantity)}</span>` : ''}
      ${starButton(list, it.name)}
      <button class="item-remove" data-act="remove" title="Delete item">×</button>
    </div>`;
}

function renderItemsTab(list, active, done) {
  const groups = groupItemsByCategory(list, active);
  const groupsHtml = groups
    .map((g) => {
      const header = g.name
        ? `<div class="cat-header"><span>${esc(g.name)}</span><span class="cat-count">${g.items.length}</span></div>`
        : '';
      return `<div class="cat-group">${header}${g.items.map((it) => renderItemRow(list, it)).join('')}</div>`;
    })
    .join('');

  let doneHtml = '';
  if (done.length && list.hideCompleted) {
    doneHtml = `
      <div class="hidden-note">
        ${done.length} crossed-off item${done.length === 1 ? '' : 's'} hidden
        <button class="link-btn" id="show-crossed-off">Show</button>
      </div>`;
  } else if (done.length) {
    doneHtml = `
      <div class="checked-section">
        <div class="cat-header checked-head"><span>Crossed Off</span><span class="cat-count">${done.length}</span></div>
        ${done.map((it) => renderItemRow(list, it)).join('')}
      </div>`;
  }

  const empty = !list.items.length
    ? '<div class="empty" style="padding:60px;"><div class="big">🛒</div><div>This list is empty.</div><div class="empty-hint">Add your first item above.</div></div>'
    : '';
  return groupsHtml + doneHtml + empty;
}

function renderStarterTab(list, items, kind) {
  if (kind === 'favorites' && !list.canFavorite) {
    return '<div class="empty" style="padding:60px;"><div class="big">☆</div><div>Favorites aren\'t set up for this list.</div><div class="empty-hint">Add a favorite in the AnyList app once, then it will appear here.</div></div>';
  }
  if (!items.length) {
    return kind === 'favorites'
      ? '<div class="empty" style="padding:60px;"><div class="big">☆</div><div>No favorites yet.</div><div class="empty-hint">Tap the ☆ next to any item to save it here.</div></div>'
      : '<div class="empty" style="padding:60px;"><div class="big">🕘</div><div>No recently added items.</div></div>';
  }
  const rows = items
    .map((it) => {
      const onList = activeItemNamed(list, it.name);
      return `
      <div class="item-row starter-row" data-name="${esc(it.name)}">
        <button class="add-chip ${onList ? 'on-list' : ''}" data-act="add-starter" ${onList ? 'disabled' : ''}
                title="${onList ? 'Already on the list' : 'Add to list'}">${onList ? '✓' : '+'}</button>
        <div class="item-main">
          <div class="item-name">${esc(it.name)}</div>
          ${it.details ? `<div class="item-detail">${esc(it.details)}</div>` : ''}
        </div>
        ${it.quantity ? `<span class="item-qty">${esc(it.quantity)}</span>` : ''}
        ${starButton(list, it.name)}
      </div>`;
    })
    .join('');
  const hint = kind === 'favorites'
    ? 'Items you use all the time. Tap + to add one to the list.'
    : 'Things you\'ve added to this list before. Tap + to add one again.';
  return `<div class="tab-hint">${hint}</div><div class="cat-group">${rows}</div>`;
}

function wireListsView(list) {
  const content = $('#content');

  content.querySelectorAll('.sublist-item').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedListId = el.dataset.list;
      renderLists();
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      state.selectedListId = el.dataset.list;
      renderLists();
      openListMenu(currentList(), { x: e.clientX, y: e.clientY });
    });
  });

  content.querySelectorAll('.seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      state.listTab = b.dataset.tab;
      renderLists();
    });
  });

  $('#list-menu-btn').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openListMenu(list, { x: r.right, y: r.bottom + 4, alignRight: true });
  });

  const showBtn = $('#show-crossed-off');
  if (showBtn) {
    showBtn.addEventListener('click', () =>
      mutateList(api.lists.updateSetting(list.identifier, 'hideCompleted', false))
    );
  }

  wireAddBar(list);

  // Item rows (List tab)
  content.querySelectorAll('.item-row[data-item]').forEach((row) => {
    const itemId = row.dataset.item;
    const item = list.items.find((i) => i.identifier === itemId);
    row.querySelector('[data-act="toggle"]').addEventListener('click', () =>
      mutateList(api.items.update(list.identifier, itemId, { checked: !item.checked }))
    );
    row.querySelector('[data-act="remove"]').addEventListener('click', (e) => {
      e.stopPropagation();
      mutateList(api.items.remove(list.identifier, itemId));
    });
    row.querySelector('[data-act="edit"]').addEventListener('click', () => openItemModal(list, item));
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openItemMenu(list, item, { x: e.clientX, y: e.clientY });
    });
  });

  // Favorites / Recent rows
  content.querySelectorAll('.starter-row').forEach((row) => {
    const addBtn = row.querySelector('[data-act="add-starter"]');
    if (addBtn && !addBtn.disabled) {
      addBtn.addEventListener('click', () =>
        mutateList(api.items.add(list.identifier, row.dataset.name, '', ''), {
          successMessage: `Added ${row.dataset.name}`,
        })
      );
    }
  });

  // Stars (any tab)
  content.querySelectorAll('[data-act="star"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = btn.dataset.name;
      const call = isFavorite(list, name)
        ? api.favorites.remove(list.identifier, name)
        : api.favorites.add(list.identifier, name);
      mutateList(call);
    });
  });
}

// ---- Add bar + autocomplete ------------------------------------------------

// Suggestions come from the list's crossed-off items first (re-adding one just
// un-crosses it), then favorites and recent items. Anything already active on
// the list is skipped.
function buildSuggestions(list, query) {
  const q = lower(query.trim());
  if (!q) return [];
  const seen = new Set(list.items.filter((i) => !i.checked).map((i) => lower(i.name)));
  const pools = [
    { source: 'Crossed off', priority: 0, items: list.items.filter((i) => i.checked) },
    { source: 'Favorite', priority: 1, items: list.favorites || [] },
    { source: 'Recent', priority: 2, items: list.recent || [] },
  ];
  const out = [];
  for (const pool of pools) {
    for (const it of pool.items) {
      const name = it.name || '';
      const n = lower(name);
      if (!n || seen.has(n)) continue;
      let score;
      if (n.startsWith(q)) score = 0;
      else if (n.split(/\s+/).some((w) => w.startsWith(q))) score = 1;
      else if (n.includes(q)) score = 2;
      else continue;
      seen.add(n);
      out.push({ name: normalizeItemName(name), source: pool.source, score, priority: pool.priority });
    }
  }
  out.sort((a, b) => a.score - b.score || a.priority - b.priority || a.name.localeCompare(b.name));
  return out.slice(0, 8);
}

function highlightMatch(name, query) {
  const i = lower(name).indexOf(lower(query.trim()));
  if (i < 0 || !query.trim()) return esc(name);
  const end = i + query.trim().length;
  return `${esc(name.slice(0, i))}<mark>${esc(name.slice(i, end))}</mark>${esc(name.slice(end))}`;
}

function wireAddBar(list) {
  const nameEl = $('#add-item-name');
  const qtyEl = $('#add-item-qty');
  const menu = $('#ac-menu');
  let suggestions = [];
  let highlighted = -1;

  const closeMenu = () => {
    menu.classList.add('hidden');
    menu.innerHTML = '';
    suggestions = [];
    highlighted = -1;
  };

  const drawMenu = () => {
    if (!suggestions.length) return closeMenu();
    menu.innerHTML = suggestions
      .map(
        (s, i) => `
        <div class="ac-option ${i === highlighted ? 'hl' : ''}" data-i="${i}" role="option">
          <span class="ac-name">${highlightMatch(s.name, nameEl.value)}</span>
          <span class="ac-source">${esc(s.source)}</span>
        </div>`
      )
      .join('');
    menu.classList.remove('hidden');
    menu.querySelectorAll('.ac-option').forEach((opt) => {
      // mousedown (not click) so the input doesn't blur before we act.
      opt.addEventListener('mousedown', (e) => {
        e.preventDefault();
        submit(suggestions[Number(opt.dataset.i)].name);
      });
    });
  };

  const submit = async (forcedName) => {
    const name = (forcedName || nameEl.value).trim();
    if (!name) return;
    const quantity = qtyEl.value.trim();
    nameEl.value = '';
    qtyEl.value = '';
    closeMenu();
    try {
      const updated = await api.items.add(list.identifier, name, quantity, '');
      replaceList(updated);
      if (state.listTab !== 'items') state.listTab = 'items';
      renderLists();
    } catch (err) {
      toast(err.message, true);
    }
    // renderLists() rebuilds the DOM, so re-focus the fresh input to keep
    // adding items without clicking back into the box.
    const freshName = $('#add-item-name');
    if (freshName) freshName.focus();
  };

  nameEl.addEventListener('input', () => {
    suggestions = buildSuggestions(list, nameEl.value);
    highlighted = -1;
    drawMenu();
  });

  nameEl.addEventListener('keydown', (e) => {
    const open = suggestions.length > 0;
    if (e.key === 'ArrowDown' && open) {
      e.preventDefault();
      highlighted = (highlighted + 1) % suggestions.length;
      drawMenu();
    } else if (e.key === 'ArrowUp' && open) {
      e.preventDefault();
      highlighted = highlighted <= 0 ? suggestions.length - 1 : highlighted - 1;
      drawMenu();
    } else if (e.key === 'Tab' && open && !e.shiftKey) {
      // Complete the text without adding, like a native autocomplete.
      e.preventDefault();
      nameEl.value = suggestions[Math.max(highlighted, 0)].name;
      closeMenu();
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit(open && highlighted >= 0 ? suggestions[highlighted].name : null);
    }
  });

  nameEl.addEventListener('blur', () => setTimeout(closeMenu, 120));
  qtyEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  $('#add-item-btn').addEventListener('click', () => submit());
}

// ---- Item context menu -----------------------------------------------------

function openItemMenu(list, item, pos) {
  const fav = isFavorite(list, item.name);
  const items = [
    { label: 'Edit…', onClick: () => openItemModal(list, item) },
    {
      label: item.checked ? 'Uncross' : 'Cross Off',
      onClick: () => mutateList(api.items.update(list.identifier, item.identifier, { checked: !item.checked })),
    },
  ];
  if (list.canFavorite) {
    items.push({
      label: fav ? 'Remove from Favorites' : 'Add to Favorites',
      onClick: () => mutateList(fav
        ? api.favorites.remove(list.identifier, item.name)
        : api.favorites.add(list.identifier, item.name)),
    });
  }
  if (list.categories.length) {
    items.push({ separator: true }, { header: 'Move to Category' });
    for (const c of list.categories) {
      const current = c.id === item.categoryId;
      items.push({
        label: c.name,
        checked: current,
        disabled: current,
        onClick: () => mutateList(api.items.setCategory(list.identifier, item.identifier, c.id), {
          successMessage: `Moved ${item.name} to ${c.name}`,
        }),
      });
    }
  }
  items.push(
    { separator: true },
    { label: 'Delete', destructive: true, onClick: () => mutateList(api.items.remove(list.identifier, item.identifier)) }
  );
  openMenu(pos, items);
}

// ---- List menu, confirmations, settings ------------------------------------

function openListMenu(list, pos) {
  const checked = list.items.filter((i) => i.checked).length;
  const total = list.items.length;
  openMenu(pos, [
    {
      label: 'Uncheck All Items',
      disabled: checked === 0,
      onClick: () => mutateList(api.lists.uncheckAll(list.identifier)),
    },
    {
      label: list.hideCompleted ? 'Show Crossed-Off Items' : 'Hide Crossed-Off Items',
      onClick: () => mutateList(api.lists.updateSetting(list.identifier, 'hideCompleted', !list.hideCompleted)),
    },
    { separator: true },
    {
      label: `Delete Crossed-Off Items${checked ? ` (${checked})` : ''}`,
      destructive: true,
      disabled: checked === 0,
      onClick: async () => {
        const ok = await confirmDialog({
          title: 'Delete crossed-off items?',
          message: `This permanently removes ${checked} crossed-off item${checked === 1 ? '' : 's'} from “${list.name}” on all your devices.`,
          confirmLabel: 'Delete',
        });
        if (ok) mutateList(api.lists.deleteChecked(list.identifier), { successMessage: 'Crossed-off items deleted' });
      },
    },
    {
      label: `Delete All Items${total ? ` (${total})` : ''}`,
      destructive: true,
      disabled: total === 0,
      onClick: async () => {
        const ok = await confirmDialog({
          title: `Delete all items from “${list.name}”?`,
          message: `This permanently removes all ${total} item${total === 1 ? '' : 's'} from the list on all your devices. The list itself is kept.`,
          confirmLabel: 'Delete All',
        });
        if (ok) mutateList(api.lists.deleteAll(list.identifier), { successMessage: 'All items deleted' });
      },
    },
    { separator: true },
    { label: 'List Settings…', onClick: () => openListSettings(list.identifier) },
  ]);
}

function openListSettings(listId) {
  const list = state.lists.find((l) => l.identifier === listId);
  if (!list) return;
  const s = list.settings;

  const toggle = (key, label, hint, on) => `
    <label class="setting-row">
      <span class="setting-text"><span class="setting-label">${label}</span>${hint ? `<span class="setting-hint">${hint}</span>` : ''}</span>
      <input type="checkbox" class="switch" data-key="${key}" ${on ? 'checked' : ''} />
    </label>`;

  const groupPicker = s.categoryGroups.length > 1
    ? `
      <div class="settings-section">
        <div class="settings-title">Categories</div>
        <label class="setting-row">
          <span class="setting-text"><span class="setting-label">Category set</span><span class="setting-hint">Which set of aisles this list is grouped by.</span></span>
          <select class="setting-select" data-key="categoryGroupId">
            ${s.categoryGroups.map((g) => `<option value="${esc(g.id)}" ${g.id === s.categoryGroupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
          </select>
        </label>
      </div>`
    : '';

  const overlay = openModal({
    title: `${list.name} Settings`,
    saveLabel: 'Done',
    showCancel: false,
    body: `
      <div class="settings-section">
        <div class="settings-title">Display</div>
        ${toggle('hideCategories', 'Hide categories', 'Show one flat list instead of grouping by aisle.', s.hideCategories)}
        ${toggle('hideCompleted', 'Hide crossed-off items', 'Crossed-off items stay on the list but are hidden.', s.hideCompleted)}
      </div>
      <div class="settings-section">
        <div class="settings-title">Sort items</div>
        <div class="seg seg-wide" data-key="sortOrder">
          <button class="seg-btn ${s.sortOrder === 'manual' ? 'on' : ''}" data-value="manual">Manual</button>
          <button class="seg-btn ${s.sortOrder === 'alphabetical' ? 'on' : ''}" data-value="alphabetical">Alphabetical</button>
        </div>
      </div>
      ${groupPicker}
      <div class="settings-section">
        <div class="settings-title">AnyList apps</div>
        ${toggle('groceryAutocomplete', 'Suggest common grocery items', 'Autocomplete from AnyList’s grocery catalog in the phone and web apps.', s.groceryAutocomplete)}
      </div>
      <p class="settings-foot">Changes save to your AnyList account right away and sync to your other devices.</p>
    `,
    onSave: (close) => close(),
  });

  const apply = async (key, value, revert) => {
    try {
      const updated = await api.lists.updateSetting(listId, key, value);
      replaceList(updated);
      if (state.view === 'lists') renderLists();
    } catch (err) {
      revert();
      toast(err.message, true);
    }
  };

  overlay.querySelectorAll('.switch').forEach((sw) => {
    sw.addEventListener('change', () => {
      const v = sw.checked;
      apply(sw.dataset.key, v, () => { sw.checked = !v; });
    });
  });
  overlay.querySelectorAll('.setting-select').forEach((sel) => {
    let prev = sel.value;
    sel.addEventListener('change', () => {
      const v = sel.value;
      apply(sel.dataset.key, v, () => { sel.value = prev; }).then(() => { prev = sel.value; });
    });
  });
  overlay.querySelectorAll('.seg[data-key="sortOrder"] .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const seg = b.parentElement;
      const prevBtn = seg.querySelector('.seg-btn.on');
      if (prevBtn === b) return;
      seg.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('on', x === b));
      apply('sortOrder', b.dataset.value, () => {
        seg.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('on', x === prevBtn));
      });
    });
  });
}

function replaceList(updated) {
  const idx = state.lists.findIndex((l) => l.identifier === updated.identifier);
  if (idx >= 0) state.lists[idx] = updated;
}

function categoryOptions(list, currentId) {
  const known = list.categories.some((c) => c.id === currentId);
  return [
    known ? '' : '<option value="" selected disabled>Choose a category…</option>',
    ...list.categories.map(
      (c) => `<option value="${esc(c.id)}" ${c.id === currentId ? 'selected' : ''}>${esc(c.name)}</option>`
    ),
  ].join('');
}

function openItemModal(list, item) {
  const hasCategories = list.categories.length > 0;
  openModal({
    title: 'Edit Item',
    body: `
      <div class="field"><label>Name</label><input id="m-name" value="${esc(item.name)}" /></div>
      <div class="field-row">
        <div class="field"><label>Quantity</label><input id="m-qty" value="${esc(item.quantity)}" /></div>
        ${hasCategories ? `<div class="field"><label>Category</label><select id="m-category">${categoryOptions(list, item.categoryId)}</select></div>` : ''}
      </div>
      <div class="field"><label>Details</label><textarea id="m-details" rows="2">${esc(item.details)}</textarea></div>
    `,
    extraButtons: [
      {
        label: 'Delete',
        class: 'btn btn-danger',
        onClick: async (close) => {
          try {
            const updated = await api.items.remove(list.identifier, item.identifier);
            replaceList(updated);
            close();
            renderLists();
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
    ],
    onSave: async (close) => {
      const changes = {};
      const name = $('#m-name').value.trim();
      const quantity = $('#m-qty').value.trim();
      const details = $('#m-details').value.trim();
      if (!name) {
        toast('Name is required', true);
        return;
      }
      if (name !== item.name) changes.name = name;
      if (quantity !== (item.quantity || '')) changes.quantity = quantity;
      if (details !== (item.details || '')) changes.details = details;
      const catEl = $('#m-category');
      const categoryId = catEl && catEl.value ? catEl.value : null;
      try {
        let updated = null;
        if (Object.keys(changes).length) {
          updated = await api.items.update(list.identifier, item.identifier, changes);
        }
        if (categoryId && categoryId !== item.categoryId) {
          updated = await api.items.setCategory(list.identifier, item.identifier, categoryId);
        }
        if (updated) replaceList(updated);
        close();
        renderLists();
      } catch (err) {
        toast(err.message, true);
      }
    },
  });
}

// ---- Recipes view ----------------------------------------------------------

function renderRecipes() {
  const content = $('#content');
  if (state.selectedRecipeId) {
    const recipe = state.recipes.find((r) => r.identifier === state.selectedRecipeId);
    if (recipe) return renderRecipeDetail(recipe);
    state.selectedRecipeId = null;
  }

  const cards = state.recipes
    .slice()
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .map((r) => {
      const thumb = r.photoUrls && r.photoUrls.length
        ? `style="background-image:url('${esc(r.photoUrls[0])}')"`
        : '';
      const meta = [minutesToLabel(r.prepTime + r.cookTime), r.servings ? `${esc(r.servings)} servings` : null]
        .filter(Boolean)
        .join(' · ');
      return `
      <div class="recipe-card" data-recipe="${esc(r.identifier)}">
        <div class="recipe-thumb" ${thumb}>${r.photoUrls && r.photoUrls.length ? '' : '🍲'}</div>
        <div class="recipe-card-body">
          <div class="recipe-card-title">${esc(r.name || 'Untitled')}</div>
          <div class="recipe-card-meta">${esc(meta) || '&nbsp;'}</div>
        </div>
      </div>`;
    })
    .join('');

  content.innerHTML = `
    <div class="full-view">
      <div class="main-header">
        <h2>Recipes</h2>
        <div class="header-actions">
          <button class="btn btn-primary" id="new-recipe">New Recipe</button>
        </div>
      </div>
      ${state.recipes.length
        ? `<div class="recipe-grid">${cards}</div>`
        : '<div class="empty"><div class="big">📖</div><div>No recipes yet.</div></div>'}
    </div>`;

  $('#new-recipe').addEventListener('click', () => openRecipeModal(null));
  content.querySelectorAll('.recipe-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedRecipeId = card.dataset.recipe;
      renderRecipes();
    });
  });
}

function renderRecipeDetail(r) {
  const content = $('#content');
  const totalTime = minutesToLabel((r.prepTime || 0) + (r.cookTime || 0));
  const meta = [
    r.prepTime ? `Prep ${minutesToLabel(r.prepTime)}` : null,
    r.cookTime ? `Cook ${minutesToLabel(r.cookTime)}` : null,
    totalTime ? `Total ${totalTime}` : null,
    r.servings ? `${esc(r.servings)} servings` : null,
  ].filter(Boolean);

  const ingredients = r.ingredients
    .map((i) => {
      const text = i.rawIngredient || [i.quantity, i.name].filter(Boolean).join(' ');
      const note = i.note ? ` <span class="item-detail">(${esc(i.note)})</span>` : '';
      return `<li>${esc(text)}${note}</li>`;
    })
    .join('');

  const steps = r.preparationSteps.map((s) => `<li>${esc(s)}</li>`).join('');

  content.innerHTML = `
    <div class="full-view">
      <div class="main-header" style="padding-bottom:4px;">
        <button class="back-link" id="back-recipes">‹ Recipes</button>
        <div class="header-actions">
          <button class="btn btn-sm" id="edit-recipe">Edit</button>
          <button class="btn btn-sm btn-danger" id="delete-recipe">Delete</button>
        </div>
      </div>
      <div class="recipe-detail">
        <h2>${esc(r.name || 'Untitled')}</h2>
        <div class="meta-row">
          ${meta.map((m) => `<span>${m}</span>`).join('')}
          ${r.rating ? `<span class="rating">${'★'.repeat(r.rating)}${'☆'.repeat(Math.max(0, 5 - r.rating))}</span>` : ''}
        </div>
        ${r.sourceName || r.sourceUrl
          ? `<div class="item-detail" style="margin-bottom:12px;">Source: ${
              r.sourceUrl ? `<a href="${esc(r.sourceUrl)}" target="_blank">${esc(r.sourceName || r.sourceUrl)}</a>` : esc(r.sourceName)
            }</div>`
          : ''}
        ${r.note ? `<div class="note">${esc(r.note)}</div>` : ''}
        ${ingredients ? `<h3>Ingredients</h3><ul>${ingredients}</ul>` : ''}
        ${steps ? `<h3>Instructions</h3><ol>${steps}</ol>` : ''}
        ${r.nutritionalInfo ? `<h3>Nutrition</h3><div class="note">${esc(r.nutritionalInfo)}</div>` : ''}
      </div>
    </div>`;

  $('#back-recipes').addEventListener('click', () => {
    state.selectedRecipeId = null;
    renderRecipes();
  });
  $('#edit-recipe').addEventListener('click', () => openRecipeModal(r));
  $('#delete-recipe').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `Delete “${r.name}”?`,
      message: 'This permanently removes the recipe from your AnyList account on all your devices.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    try {
      await api.recipes.delete(r.identifier);
      state.recipes = state.recipes.filter((x) => x.identifier !== r.identifier);
      state.selectedRecipeId = null;
      toast('Recipe deleted');
      renderRecipes();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

function openRecipeModal(existing) {
  const r = existing || {};
  openModal({
    title: existing ? 'Edit Recipe' : 'New Recipe',
    wide: true,
    body: `
      <div class="field"><label>Name</label><input id="r-name" value="${esc(r.name || '')}" /></div>
      <div class="field-row">
        <div class="field"><label>Servings</label><input id="r-servings" value="${esc(r.servings || '')}" /></div>
        <div class="field"><label>Prep (min)</label><input id="r-prep" type="number" value="${r.prepTime ? Math.round(r.prepTime / 60) : ''}" /></div>
        <div class="field"><label>Cook (min)</label><input id="r-cook" type="number" value="${r.cookTime ? Math.round(r.cookTime / 60) : ''}" /></div>
      </div>
      <div class="field"><label>Source Name</label><input id="r-source" value="${esc(r.sourceName || '')}" /></div>
      <div class="field"><label>Source URL</label><input id="r-url" value="${esc(r.sourceUrl || '')}" /></div>
      <div class="field"><label>Ingredients (one per line)</label>
        <textarea id="r-ingredients" rows="5">${esc((r.ingredients || []).map((i) => i.rawIngredient || [i.quantity, i.name].filter(Boolean).join(' ')).join('\n'))}</textarea></div>
      <div class="field"><label>Instructions (one step per line)</label>
        <textarea id="r-steps" rows="5">${esc((r.preparationSteps || []).join('\n'))}</textarea></div>
      <div class="field"><label>Note</label><textarea id="r-note" rows="2">${esc(r.note || '')}</textarea></div>
    `,
    onSave: async (close) => {
      const prep = parseInt($('#r-prep').value, 10);
      const cook = parseInt($('#r-cook').value, 10);
      const dto = {
        identifier: existing ? existing.identifier : undefined,
        name: $('#r-name').value.trim(),
        servings: $('#r-servings').value.trim(),
        prepTime: Number.isNaN(prep) ? 0 : prep * 60,
        cookTime: Number.isNaN(cook) ? 0 : cook * 60,
        sourceName: $('#r-source').value.trim(),
        sourceUrl: $('#r-url').value.trim(),
        note: $('#r-note').value.trim(),
        preparationSteps: $('#r-steps').value.split('\n').map((s) => s.trim()).filter(Boolean),
        ingredients: $('#r-ingredients').value
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((line) => ({ rawIngredient: line, name: line })),
      };
      if (!dto.name) {
        toast('Name is required', true);
        return;
      }
      try {
        const saved = await api.recipes.save(dto);
        const idx = state.recipes.findIndex((x) => x.identifier === saved.identifier);
        if (idx >= 0) state.recipes[idx] = saved;
        else state.recipes.push(saved);
        state.selectedRecipeId = saved.identifier;
        close();
        toast('Recipe saved');
        renderRecipes();
      } catch (err) {
        toast(err.message, true);
      }
    },
  });
}

// ---- Meal plan view --------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function renderMealPlan() {
  const content = $('#content');
  const month = state.calMonth;
  const first = startOfMonth(month);
  const startDay = first.getDay();
  const gridStart = new Date(first);
  gridStart.setDate(first.getDate() - startDay);

  const todayStr = fmtDate(new Date());
  const eventsByDate = {};
  for (const ev of state.events) {
    (eventsByDate[ev.date] = eventsByDate[ev.date] || []).push(ev);
  }

  let cells = DOW.map((d) => `<div class="cal-dow">${d}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    const ds = fmtDate(d);
    const otherMonth = d.getMonth() !== month.getMonth();
    const dayEvents = eventsByDate[ds] || [];
    const evHtml = dayEvents
      .map((ev) => {
        const color = ev.labelColor ? `style="background:${esc(ev.labelColor)}22;color:${esc(ev.labelColor)}"` : '';
        const title = ev.title || ev.recipeName || 'Event';
        return `<div class="cal-event" data-event="${esc(ev.identifier)}" ${color}>${esc(title)}</div>`;
      })
      .join('');
    cells += `
      <div class="cal-cell ${otherMonth ? 'other-month' : ''} ${ds === todayStr ? 'today' : ''}" data-date="${ds}">
        <div class="cal-daynum">${d.getDate()}</div>
        ${evHtml}
      </div>`;
  }

  content.innerHTML = `
    <div class="calendar-wrap">
      <div class="cal-header">
        <h2>${MONTHS[month.getMonth()]} ${month.getFullYear()}</h2>
        <div class="cal-nav">
          <button id="cal-prev">‹</button>
          <button id="cal-today">Today</button>
          <button id="cal-next">›</button>
        </div>
        <div style="flex:1"></div>
        <div class="header-actions"><button class="btn btn-primary" id="new-event">Add Meal</button></div>
      </div>
      <div class="cal-grid">${cells}</div>
    </div>`;

  $('#cal-prev').addEventListener('click', () => {
    state.calMonth = new Date(month.getFullYear(), month.getMonth() - 1, 1);
    renderMealPlan();
  });
  $('#cal-next').addEventListener('click', () => {
    state.calMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    renderMealPlan();
  });
  $('#cal-today').addEventListener('click', () => {
    state.calMonth = startOfMonth(new Date());
    renderMealPlan();
  });
  $('#new-event').addEventListener('click', () => openEventModal(null, todayStr));

  content.querySelectorAll('.cal-cell').forEach((cell) => {
    cell.addEventListener('click', (e) => {
      if (e.target.closest('.cal-event')) return;
      openEventModal(null, cell.dataset.date);
    });
  });
  content.querySelectorAll('.cal-event').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const ev = state.events.find((x) => x.identifier === el.dataset.event);
      if (ev) openEventModal(ev, ev.date);
    });
  });
}

function openEventModal(existing, dateStr) {
  const ev = existing || {};
  const recipeOptions = ['<option value="">— None —</option>']
    .concat(
      state.recipes
        .slice()
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
        .map((r) => `<option value="${esc(r.identifier)}" ${ev.recipeId === r.identifier ? 'selected' : ''}>${esc(r.name)}</option>`)
    )
    .join('');
  const labelOptions = ['<option value="">— No label —</option>']
    .concat(
      state.labels.map(
        (l) => `<option value="${esc(l.identifier)}" ${ev.labelId === l.identifier ? 'selected' : ''}>${esc(l.name)}</option>`
      )
    )
    .join('');

  openModal({
    title: existing ? 'Edit Meal' : 'Add Meal',
    body: `
      <div class="field"><label>Date</label><input id="e-date" type="date" value="${esc(ev.date || dateStr)}" /></div>
      <div class="field"><label>Title</label><input id="e-title" value="${esc(ev.title || '')}" placeholder="e.g. Dinner" /></div>
      <div class="field"><label>Recipe</label><select id="e-recipe">${recipeOptions}</select></div>
      ${state.labels.length ? `<div class="field"><label>Label</label><select id="e-label">${labelOptions}</select></div>` : ''}
      <div class="field"><label>Notes</label><textarea id="e-details" rows="2">${esc(ev.details || '')}</textarea></div>
    `,
    extraButtons: existing
      ? [
          {
            label: 'Delete',
            class: 'btn btn-danger',
            onClick: async (close) => {
              try {
                await api.events.delete(existing.identifier);
                state.events = state.events.filter((x) => x.identifier !== existing.identifier);
                close();
                toast('Meal removed');
                renderMealPlan();
              } catch (err) {
                toast(err.message, true);
              }
            },
          },
        ]
      : [],
    onSave: async (close) => {
      const recipeId = $('#e-recipe').value || null;
      const dto = {
        identifier: existing ? existing.identifier : undefined,
        date: $('#e-date').value,
        title: $('#e-title').value.trim(),
        details: $('#e-details').value.trim(),
        recipeId,
        labelId: state.labels.length ? ($('#e-label').value || null) : (ev.labelId || null),
      };
      if (!dto.date) {
        toast('Date is required', true);
        return;
      }
      if (!dto.title && !dto.recipeId) {
        toast('Add a title or pick a recipe', true);
        return;
      }
      try {
        const saved = await api.events.save(dto);
        const idx = state.events.findIndex((x) => x.identifier === saved.identifier);
        if (idx >= 0) state.events[idx] = saved;
        else state.events.push(saved);
        close();
        toast('Meal saved');
        renderMealPlan();
      } catch (err) {
        toast(err.message, true);
      }
    },
  });
}

// ---- Modal, confirm, popup menu --------------------------------------------

function openModal({
  title, body, onSave, extraButtons = [], wide = false,
  saveLabel = 'Save', showCancel = true, saveClass = 'btn btn-primary', onClose = null,
}) {
  const root = $('#modal-root');
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" style="${wide ? 'width:600px' : ''}" role="dialog" aria-modal="true">
      <h3>${esc(title)}</h3>
      <div class="modal-body">${body}</div>
      <div class="modal-actions">
        <div style="flex:1">${extraButtons.map((b, i) => `<button class="${b.class}" data-extra="${i}">${esc(b.label)}</button>`).join('')}</div>
        ${showCancel ? '<button class="btn" data-act="cancel">Cancel</button>' : ''}
        <button class="${saveClass}" data-act="save">${esc(saveLabel)}</button>
      </div>
    </div>`;
  root.appendChild(overlay);

  let closed = false;
  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onEsc);
    overlay.remove();
    if (onClose) onClose();
  }
  document.addEventListener('keydown', onEsc);

  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });
  const cancelBtn = overlay.querySelector('[data-act="cancel"]');
  if (cancelBtn) cancelBtn.addEventListener('click', close);
  overlay.querySelector('[data-act="save"]').addEventListener('click', () => onSave(close));
  extraButtons.forEach((btn, i) => {
    overlay.querySelector(`[data-extra="${i}"]`).addEventListener('click', () => btn.onClick(close));
  });
  const firstInput = overlay.querySelector('input:not([type="checkbox"]), textarea, select');
  if (firstInput) setTimeout(() => firstInput.focus(), 50);
  return overlay;
}

/** Styled replacement for window.confirm(). Resolves true if confirmed. */
function confirmDialog({ title, message, confirmLabel = 'OK', destructive = true }) {
  return new Promise((resolve) => {
    let answered = false;
    const overlay = openModal({
      title,
      body: `<p class="confirm-msg">${esc(message)}</p>`,
      saveLabel: confirmLabel,
      saveClass: destructive ? 'btn btn-destructive' : 'btn btn-primary',
      onSave: (close) => {
        answered = true;
        close();
        resolve(true);
      },
      onClose: () => {
        if (!answered) resolve(false);
      },
    });
    // Like macOS: for destructive actions the safe choice (Cancel) gets focus,
    // so a stray Return can't delete anything.
    const btn = overlay.querySelector(destructive ? '[data-act="cancel"]' : '[data-act="save"]');
    if (btn) setTimeout(() => btn.focus(), 50);
  });
}

/**
 * Small macOS-style popup menu. items: {label, onClick, disabled, destructive}
 * or {separator: true}. pos: {x, y, alignRight?}.
 */
function openMenu(pos, items) {
  closeMenus();
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = items
    .map((it, i) => {
      if (it.separator) return '<div class="menu-sep"></div>';
      if (it.header) return `<div class="menu-header">${esc(it.header)}</div>`;
      return `<button class="menu-item ${it.destructive ? 'destructive' : ''} ${it.checked ? 'checked' : ''}" data-i="${i}" role="menuitem" ${it.disabled ? 'disabled' : ''}>${it.checked ? '<span class="menu-check">✓</span>' : ''}${esc(it.label)}</button>`;
    })
    .join('');
  document.body.appendChild(menu);

  const { innerWidth: vw, innerHeight: vh } = window;
  const r = menu.getBoundingClientRect();
  let left = pos.alignRight ? pos.x - r.width : pos.x;
  let top = pos.y;
  left = Math.max(8, Math.min(left, vw - r.width - 8));
  if (top + r.height > vh - 8) top = Math.max(8, pos.y - r.height);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  menu.querySelectorAll('.menu-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = items[Number(btn.dataset.i)];
      closeMenus();
      if (item && item.onClick) item.onClick();
    });
  });

  // Defer so the click that opened the menu doesn't immediately close it.
  setTimeout(() => {
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', closeMenus);
    window.addEventListener('resize', closeMenus);
  }, 0);
  function outside(e) {
    if (!menu.contains(e.target)) closeMenus();
  }
  function onKey(e) {
    if (e.key === 'Escape') closeMenus();
  }
  menu._cleanup = () => {
    document.removeEventListener('mousedown', outside);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('blur', closeMenus);
    window.removeEventListener('resize', closeMenus);
  };
}

function closeMenus() {
  document.querySelectorAll('.menu').forEach((m) => {
    if (m._cleanup) m._cleanup();
    m.remove();
  });
}

// ---- Live sync -------------------------------------------------------------

api.on('sync:lists-update', (lists) => {
  state.lists = lists;
  state.loaded.lists = true;
  flashSync();
  if (state.view === 'lists') renderLists();
});

api.on('auth:logged-out', () => {
  show('login');
});

api.on('app:refresh', () => {
  state.loaded = { lists: false, recipes: false, events: false };
  loadView(state.view);
});

function flashSync() {
  const dot = $('#sync-dot');
  if (!dot) return;
  dot.classList.add('on');
  setTimeout(() => dot.classList.remove('on'), 1200);
}

// ---- Go --------------------------------------------------------------------

init();
