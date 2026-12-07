'use strict';

const path = require('path');
const { app } = require('electron');
const AnyList = require('anylist');

/**
 * Thin wrapper around the `anylist` library that owns a single authenticated
 * session and exposes serializable data to the IPC layer.
 */
class AnyListService {
  constructor() {
    this.any = null;
    this.onListsUpdate = null; // set by main.js to push live-sync events
  }

  get isLoggedIn() {
    return this.any !== null;
  }

  tokenFile() {
    return path.join(app.getPath('userData'), '.anylist_credentials');
  }

  async login({ email, password }) {
    // Tear down any previous session first.
    await this.logout();

    const any = new AnyList({
      email,
      password,
      credentialsFile: this.tokenFile(),
    });

    await any.login();
    this.any = any;

    // Prime caches so getListById / recipes / events work for mutations.
    await any.getLists();

    any.on('lists-update', () => {
      if (typeof this.onListsUpdate === 'function') {
        this.onListsUpdate(this._enrichLists());
      }
    });

    return true;
  }

  async logout() {
    if (this.any) {
      try {
        this.any.teardown();
      } catch (err) {
        console.error('Error during teardown:', err.message);
      }
      this.any = null;
    }
  }

  _ensure() {
    if (!this.any) {
      throw new Error('Not logged in.');
    }
    return this.any;
  }

  // ---- Lists & items -------------------------------------------------------

  async getLists() {
    const any = this._ensure();
    await any.getLists();
    return this._enrichLists();
  }

  /**
   * Build serialized lists from the library's wrapper objects, enriched with
   * category metadata read from the raw decoded user-data (which the wrapper
   * classes discard).
   */
  _enrichLists() {
    const any = this.any;
    const meta = buildCategoryMeta(any._userData);
    return (any.lists || []).map((list) => enrichList(list, meta[list.identifier]));
  }

  _enrichOne(listId) {
    return this._enrichLists().find((l) => l.identifier === listId);
  }

  async addItem({ listId, name, quantity, details }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');

    // Normalize the name the way the official apps do (capitalize each word).
    name = normalizeItemName(name);

    // Mirror official clients: reuse an existing item if present (case-insensitive).
    const existing = list.items.find(
      (i) => (i.name || '').toLowerCase() === name.toLowerCase()
    );
    if (existing) {
      let changed = false;
      if (existing.checked) {
        existing.checked = false;
        changed = true;
      }
      if (quantity !== undefined && quantity !== '' && existing.quantity !== quantity) {
        existing.quantity = quantity;
        changed = true;
      }
      if (details !== undefined && details !== '' && existing.details !== details) {
        existing.details = details;
        changed = true;
      }
      if (changed) await existing.save();
      return this._enrichOne(list.identifier);
    }

    const item = any.createItem({ name, quantity, details });
    await list.addItem(item);
    return this._enrichOne(list.identifier);
  }

  async updateItem({ listId, itemId, changes }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');
    const item = list.getItemById(itemId);
    if (!item) throw new Error('Item not found.');

    if (changes.name !== undefined) item.name = changes.name;
    if (changes.quantity !== undefined) item.quantity = changes.quantity;
    if (changes.details !== undefined) item.details = changes.details;
    if (changes.checked !== undefined) item.checked = Boolean(changes.checked);

    await item.save();
    return this._enrichOne(list.identifier);
  }

  async removeItem({ listId, itemId }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');
    const item = list.getItemById(itemId);
    if (!item) throw new Error('Item not found.');
    await list.removeItem(item);
    return this._enrichOne(list.identifier);
  }

  async uncheckAll({ listId }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');
    await list.uncheckAll();
    // Reflect locally.
    for (const item of list.items) {
      if (item.checked) {
        item._checked = false;
      }
    }
    return this._enrichOne(list.identifier);
  }

  // ---- Recipes -------------------------------------------------------------

  async getRecipes() {
    const any = this._ensure();
    const recipes = await any.getRecipes();
    return recipes.map((r) => serializeRecipe(r));
  }

  async saveRecipe(dto) {
    const any = this._ensure();
    const recipe = await any.createRecipe(cleanRecipeDto(dto));
    await recipe.save();
    return serializeRecipe(recipe);
  }

  async deleteRecipe(identifier) {
    const any = this._ensure();
    const recipe = await any.createRecipe({ identifier });
    await recipe.delete();
    return true;
  }

  // ---- Meal planning calendar ---------------------------------------------

  async getEvents() {
    const any = this._ensure();
    const events = await any.getMealPlanningCalendarEvents();
    const labels = (any.mealPlanningCalendarEventLabels || []).map(serializeLabel);
    return {
      events: events.map((e) => serializeEvent(e)),
      labels,
    };
  }

  async saveEvent(dto) {
    const any = this._ensure();
    const payload = { ...dto };
    if (payload.date) payload.date = new Date(payload.date);
    const event = await any.createEvent(payload);
    await event.save();
    return serializeEvent(event);
  }

  async deleteEvent(identifier) {
    const any = this._ensure();
    const event = await any.createEvent({ identifier });
    await event.delete();
    return true;
  }
}

// ---- Helpers ---------------------------------------------------------------

// Capitalize the first letter of each word, like the AnyList mobile apps do when
// you add an item (e.g. "cream cheese" -> "Cream Cheese"). The rest of each word
// is left as typed so acronyms/units (UHT, 2%) are preserved.
function normalizeItemName(name) {
  if (!name) return name;
  return String(name)
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

// ---- Serialization helpers -------------------------------------------------

function serializeItem(item) {
  return {
    identifier: item.identifier,
    listId: item.listId,
    name: item.name,
    details: item.details || '',
    quantity: item.quantity || '',
    checked: Boolean(item.checked),
  };
}

function prettySystemCategory(s) {
  if (!s) return 'Other';
  // System categories can arrive as "PBSystemCategory-Produce" etc.
  const cleaned = String(s).replace(/^.*?-/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  return cleaned || 'Other';
}

/**
 * Build per-list category metadata from the raw decoded user-data response.
 * Returns: { [listId]: { itemCategory: {itemId: {id,name}}, order: [catId],
 *            hideCategories, hideCompleted } }
 */
function buildCategoryMeta(raw) {
  const result = {};
  if (!raw) return result;

  const settingsByList = {};
  for (const s of (raw.listSettingsResponse && raw.listSettingsResponse.settings) || []) {
    settingsByList[s.listId] = s;
  }

  const respByList = {};
  for (const r of (raw.shoppingListsResponse && raw.shoppingListsResponse.listResponses) || []) {
    respByList[r.listId] = r;
  }

  const userCatByMatch = {};
  for (const c of (raw.userCategoriesResponse && raw.userCategoriesResponse.categories) || []) {
    if (c.categoryMatchId) userCatByMatch[c.categoryMatchId] = c;
  }

  for (const list of (raw.shoppingListsResponse && raw.shoppingListsResponse.newLists) || []) {
    const settings = settingsByList[list.identifier];
    const resp = respByList[list.identifier];
    const groups = ((resp && resp.categoryGroupResponses) || [])
      .map((g) => g.categoryGroup)
      .filter(Boolean);

    const activeGroupId = settings && settings.listCategoryGroupId;
    const group = groups.find((g) => g.identifier === activeGroupId) || groups[0];

    const categoriesById = {};
    let order = [];
    if (group) {
      for (const cat of group.categories || []) {
        categoriesById[cat.identifier] = {
          id: cat.identifier,
          name: cat.name || prettySystemCategory(cat.systemCategory),
          sortIndex: typeof cat.sortIndex === 'number' ? cat.sortIndex : 0,
        };
      }
      const orderingId = settings && settings.selectedCategoryOrdering;
      const orderings = (settings && settings.categoryOrderings) || [];
      const ordering =
        orderings.find((o) => o.identifier === orderingId) ||
        orderings.find((o) => o.identifier === (group && group.identifier));
      if (ordering && ordering.categories && ordering.categories.length) {
        order = ordering.categories.slice();
      } else {
        order = Object.values(categoriesById)
          .sort((a, b) => a.sortIndex - b.sortIndex)
          .map((c) => c.id);
      }
    }

    const itemCategory = {};
    for (const item of list.items || []) {
      itemCategory[item.identifier] = resolveItemCategory(item, activeGroupId, categoriesById, userCatByMatch);
    }

    result[list.identifier] = {
      itemCategory,
      order,
      hideCategories: Boolean(settings && settings.shouldHideCategories),
      hideCompleted: Boolean(settings && settings.shouldHideCompletedItems),
    };
  }

  return result;
}

function resolveItemCategory(item, activeGroupId, categoriesById, userCatByMatch) {
  // 1. Modern path: explicit category assignment within the active group.
  const assigns = item.categoryAssignments || [];
  let assign = assigns.find((a) => a.categoryGroupId === activeGroupId && a.categoryId);
  if (!assign) assign = assigns.find((a) => a.categoryId);
  if (assign && categoriesById[assign.categoryId]) {
    const c = categoriesById[assign.categoryId];
    return { id: c.id, name: c.name };
  }

  // 2. Legacy free-text category string.
  if (item.category) {
    return { id: 'legacy:' + item.category, name: item.category };
  }

  // 3. Legacy categoryMatchId -> user category.
  if (item.categoryMatchId && userCatByMatch[item.categoryMatchId]) {
    const uc = userCatByMatch[item.categoryMatchId];
    return { id: 'uc:' + item.categoryMatchId, name: uc.name || prettySystemCategory(uc.systemCategory) };
  }

  return null; // uncategorized
}

function enrichList(list, meta) {
  const m = meta || {};
  const itemCategory = m.itemCategory || {};
  const items = (list.items || []).map((it) => {
    const cat = itemCategory[it.identifier] || null;
    return {
      ...serializeItem(it),
      categoryId: cat ? cat.id : null,
      category: cat ? cat.name : null,
    };
  });
  return {
    identifier: list.identifier,
    name: list.name,
    items,
    categoryOrder: m.order || [],
    hideCategories: Boolean(m.hideCategories),
    hideCompleted: Boolean(m.hideCompleted),
  };
}

function serializeRecipe(r) {
  return {
    identifier: r.identifier,
    name: r.name || '',
    note: r.note || '',
    sourceName: r.sourceName || '',
    sourceUrl: r.sourceUrl || '',
    servings: r.servings || '',
    rating: r.rating || 0,
    cookTime: r.cookTime || 0,
    prepTime: r.prepTime || 0,
    nutritionalInfo: r.nutritionalInfo || '',
    preparationSteps: r.preparationSteps || [],
    photoUrls: r.photoUrls || [],
    ingredients: (r.ingredients || []).map((i) => ({
      rawIngredient: i.rawIngredient || '',
      name: i.name || '',
      quantity: i.quantity || '',
      note: i.note || '',
    })),
  };
}

function cleanRecipeDto(dto) {
  const out = { ...dto };
  if (Array.isArray(out.ingredients)) {
    out.ingredients = out.ingredients
      .filter((i) => (i.rawIngredient || i.name || '').trim() !== '')
      .map((i) => ({
        rawIngredient: i.rawIngredient || i.name || '',
        name: i.name || '',
        quantity: i.quantity || '',
        note: i.note || '',
      }));
  }
  if (Array.isArray(out.preparationSteps)) {
    out.preparationSteps = out.preparationSteps
      .map((s) => (s || '').trim())
      .filter((s) => s !== '');
  }
  return out;
}

function toDateString(date) {
  if (!date) return '';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  // Local date, yyyy-mm-dd.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function serializeEvent(e) {
  return {
    identifier: e.identifier,
    date: toDateString(e.date),
    title: e.title || '',
    details: e.details || '',
    labelId: e.labelId || null,
    labelName: e.label ? e.label.name : null,
    labelColor: e.label ? e.label.hexColor : null,
    recipeId: e.recipeId || null,
    recipeName: e.recipe ? e.recipe.name : null,
    recipeScaleFactor: e.recipeScaleFactor || null,
  };
}

function serializeLabel(l) {
  return {
    identifier: l.identifier,
    name: l.name || '',
    hexColor: l.hexColor || '',
  };
}

module.exports = { AnyListService };
