'use strict';

const api = window.anylist;

const state = {
  view: 'lists',
  lists: [],
  selectedListId: null,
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

// Group unchecked items by their AnyList category, ordered by the list's aisle
// ordering. Uncategorized items fall to the bottom. If the list has categories
// hidden (or has none), returns a single unnamed group.
function groupItemsByCategory(list, items) {
  if (list.hideCategories) {
    return [{ id: null, name: null, items }];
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
    return [{ id: null, name: null, items }];
  }

  const order = list.categoryOrder || [];
  const rank = (g) => {
    if (!g.id) return Number.MAX_SAFE_INTEGER; // uncategorized last
    const i = order.indexOf(g.id);
    return i === -1 ? Number.MAX_SAFE_INTEGER - 1 : i;
  };
  return Array.from(groups.values()).sort((a, b) => {
    const r = rank(a) - rank(b);
    return r !== 0 ? r : (a.name || 'Uncategorized').localeCompare(b.name || 'Uncategorized');
  }).map((g) => ({ ...g, name: g.name || 'Uncategorized' }));
}

function renderLists() {
  const content = $('#content');
  if (!state.lists.length) {
    content.innerHTML = '<div class="empty"><div class="big">📝</div><div>No lists found.</div></div>';
    return;
  }
  const list = state.lists.find((l) => l.identifier === state.selectedListId) || state.lists[0];
  state.selectedListId = list.identifier;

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
  const done = list.items.filter((i) => i.checked);
  const groups = groupItemsByCategory(list, active);

  const renderItem = (it) => `
    <div class="item-row ${it.checked ? 'done' : ''}" data-item="${esc(it.identifier)}">
      <button class="checkbox ${it.checked ? 'checked' : ''}" data-act="toggle">${it.checked ? '✓' : ''}</button>
      <div class="item-main" data-act="edit">
        <div class="item-name">${esc(it.name)}</div>
        ${it.details ? `<div class="item-detail">${esc(it.details)}</div>` : ''}
      </div>
      ${it.quantity ? `<span class="item-qty">${esc(it.quantity)}</span>` : ''}
      <button class="item-remove" data-act="remove" title="Remove">×</button>
    </div>`;

  const groupsHtml = groups
    .map((g) => {
      const header = g.name
        ? `<div class="cat-header"><span>${esc(g.name)}</span><span class="cat-count">${g.items.length}</span></div>`
        : '';
      return `<div class="cat-group">${header}${g.items.map(renderItem).join('')}</div>`;
    })
    .join('');

  const subtitle =
    active.length === 0 && done.length === 0
      ? ''
      : `${active.length} item${active.length === 1 ? '' : 's'}${done.length ? ` · ${done.length} checked` : ''}`;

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
          ${done.length ? '<button class="btn btn-sm" id="uncheck-all">Uncheck All</button>' : ''}
        </div>
      </div>
      <div class="add-bar">
        <input id="add-item-name" type="text" placeholder="Add an item…" />
        <input id="add-item-qty" class="qty" type="text" placeholder="Qty" />
        <button class="btn btn-primary" id="add-item-btn">Add</button>
      </div>
      <div class="items">
        ${groupsHtml}
        ${done.length ? `
          <div class="checked-section">
            <div class="cat-header checked-head"><span>Checked</span><span class="cat-count">${done.length}</span></div>
            ${done.map(renderItem).join('')}
          </div>` : ''}
        ${!list.items.length ? '<div class="empty" style="padding:60px;"><div class="big">🛒</div><div>This list is empty.</div><div class="empty-hint">Add your first item above.</div></div>' : ''}
      </div>
    </div>`;

  // Wire list selection
  content.querySelectorAll('.sublist-item').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedListId = el.dataset.list;
      renderLists();
    });
  });

  // Add item
  const addItem = async () => {
    const nameEl = $('#add-item-name');
    const qtyEl = $('#add-item-qty');
    const name = nameEl.value.trim();
    if (!name) return;
    const quantity = qtyEl.value.trim();
    nameEl.value = '';
    qtyEl.value = '';
    try {
      const updated = await api.items.add(list.identifier, name, quantity, '');
      replaceList(updated);
      renderLists();
    } catch (err) {
      toast(err.message, true);
    }
    // renderLists() rebuilds the DOM, so re-focus the fresh input to keep
    // adding items without clicking back into the box.
    const freshName = $('#add-item-name');
    if (freshName) freshName.focus();
  };
  $('#add-item-btn').addEventListener('click', addItem);
  $('#add-item-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addItem();
  });
  $('#add-item-qty').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addItem();
  });

  const uncheckBtn = $('#uncheck-all');
  if (uncheckBtn) {
    uncheckBtn.addEventListener('click', async () => {
      try {
        const updated = await api.lists.uncheckAll(list.identifier);
        replaceList(updated);
        renderLists();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  // Item actions
  content.querySelectorAll('.item-row').forEach((row) => {
    const itemId = row.dataset.item;
    const item = list.items.find((i) => i.identifier === itemId);
    row.querySelector('[data-act="toggle"]').addEventListener('click', async () => {
      try {
        const updated = await api.items.update(list.identifier, itemId, { checked: !item.checked });
        replaceList(updated);
        renderLists();
      } catch (err) {
        toast(err.message, true);
      }
    });
    row.querySelector('[data-act="remove"]').addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        const updated = await api.items.remove(list.identifier, itemId);
        replaceList(updated);
        renderLists();
      } catch (err) {
        toast(err.message, true);
      }
    });
    const editArea = row.querySelector('[data-act="edit"]');
    if (editArea) editArea.addEventListener('click', () => openItemModal(list, item));
  });
}

function replaceList(updated) {
  const idx = state.lists.findIndex((l) => l.identifier === updated.identifier);
  if (idx >= 0) state.lists[idx] = updated;
}

function openItemModal(list, item) {
  openModal({
    title: 'Edit Item',
    body: `
      <div class="field"><label>Name</label><input id="m-name" value="${esc(item.name)}" /></div>
      <div class="field-row">
        <div class="field"><label>Quantity</label><input id="m-qty" value="${esc(item.quantity)}" /></div>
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
      try {
        const updated = await api.items.update(list.identifier, item.identifier, {
          name: $('#m-name').value.trim(),
          quantity: $('#m-qty').value.trim(),
          details: $('#m-details').value.trim(),
        });
        replaceList(updated);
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
    if (!confirm(`Delete "${r.name}"?`)) return;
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

// ---- Modal -----------------------------------------------------------------

function openModal({ title, body, onSave, extraButtons = [], wide = false }) {
  const root = $('#modal-root');
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" style="${wide ? 'width:600px' : ''}">
      <h3>${esc(title)}</h3>
      <div class="modal-body">${body}</div>
      <div class="modal-actions">
        <div style="flex:1">${extraButtons.map((_, i) => `<button class="${extraButtons[i].class}" data-extra="${i}">${esc(extraButtons[i].label)}</button>`).join('')}</div>
        <button class="btn" data-act="cancel">Cancel</button>
        <button class="btn btn-primary" data-act="save">Save</button>
      </div>
    </div>`;
  root.appendChild(overlay);

  const close = () => overlay.remove();
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector('[data-act="cancel"]').addEventListener('click', close);
  overlay.querySelector('[data-act="save"]').addEventListener('click', () => onSave(close));
  extraButtons.forEach((btn, i) => {
    overlay.querySelector(`[data-extra="${i}"]`).addEventListener('click', () => btn.onClick(close));
  });
  const firstInput = overlay.querySelector('input, textarea, select');
  if (firstInput) setTimeout(() => firstInput.focus(), 50);
  document.addEventListener('keydown', function onEsc(e) {
    if (e.key === 'Escape') {
      close();
      document.removeEventListener('keydown', onEsc);
    }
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
