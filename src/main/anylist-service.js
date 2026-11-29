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

    any.on('lists-update', (lists) => {
      if (typeof this.onListsUpdate === 'function') {
        this.onListsUpdate(lists.map((l) => serializeList(l)));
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
    const lists = await any.getLists();
    return lists.map((l) => serializeList(l));
  }

  async addItem({ listId, name, quantity, details }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');

    // Mirror official clients: reuse an existing (checked-off) item if present.
    const existing = list.getItemByName(name);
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
      return serializeList(list);
    }

    const item = any.createItem({ name, quantity, details });
    await list.addItem(item);
    return serializeList(list);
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
    return serializeList(list);
  }

  async removeItem({ listId, itemId }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');
    const item = list.getItemById(itemId);
    if (!item) throw new Error('Item not found.');
    await list.removeItem(item);
    return serializeList(list);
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
    return serializeList(list);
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

function serializeList(list) {
  return {
    identifier: list.identifier,
    name: list.name,
    items: (list.items || []).map(serializeItem),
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
