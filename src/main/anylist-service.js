'use strict';

const crypto = require('crypto');
const FormData = require('form-data');
const AnyList = require('anylist');
const uuid = require('anylist/lib/uuid');

/** A resumed session whose tokens AnyList no longer accepts. */
class SessionExpiredError extends Error {
  constructor() {
    super('Your AnyList session has expired. Please sign in again.');
    this.name = 'SessionExpiredError';
  }
}

/** got may wrap errors thrown inside its hooks; find a SessionExpiredError. */
function unwrapSessionError(err) {
  for (let e = err, depth = 0; e && depth < 5; e = e.originalError || e.cause, depth++) {
    if (e instanceof SessionExpiredError) return e;
  }
  return err;
}

const SORT_MANUAL = 'ALListItemSortOrderManual';
const SORT_ALPHABETICAL = 'ALListItemSortOrderAlphabetical';

/**
 * Per-list settings this app can change, mapped to the PBListSettings field
 * and the official handler ID the AnyList clients use for it. Handler IDs and
 * the sort-order values are cross-checked against independent open-source
 * AnyList clients (aioanylist, cosgroveb/al, printing-press anylist).
 */
const bool = (v) => Boolean(v);
const LIST_SETTING_FIELDS = {
  hideCategories: { field: 'shouldHideCategories', handler: 'set-should-hide-categories', toProto: bool },
  hideCompleted: { field: 'shouldHideCompletedItems', handler: 'set-should-hide-completed-items', toProto: bool },
  groceryAutocomplete: {
    field: 'genericGroceryAutocompleteEnabled',
    handler: 'set-generic-grocery-autocomplete-enabled',
    toProto: bool,
  },
  sortOrder: {
    field: 'listItemSortOrder',
    handler: 'set-list-item-sort-order',
    toProto: (v) => {
      if (v === 'alphabetical') return SORT_ALPHABETICAL;
      if (v === 'manual') return SORT_MANUAL;
      throw new Error(`Unsupported sort order: ${v}`);
    },
  },
  categoryGroupId: {
    field: 'listCategoryGroupId',
    handler: 'set-list-category-group-id',
    toProto: (v) => {
      if (!v || typeof v !== 'string') throw new Error('A category set is required.');
      return v;
    },
  },
};

// Namespace the official clients use to derive an item's per-category-group
// assignment ID: uuid5(namespace, categoryGroupId), as compact hex. Cross-checked
// against aioanylist and cosgroveb/al.
const CATEGORY_ASSIGNMENT_NAMESPACE = '08e5c5bdcd694454a1ffd611b6d9abc0';

/** RFC 4122 UUIDv5 as 32 lowercase hex chars (AnyList's compact form). */
function uuid5Hex(name, namespaceHex) {
  const hash = crypto.createHash('sha1')
    .update(Buffer.from(namespaceHex, 'hex'))
    .update(String(name), 'utf8')
    .digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50; // version 5
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  return b.toString('hex');
}

/** POST an encoded *OperationList to an AnyList data endpoint. */
async function postOperations(any, endpoint, operationList) {
  const form = new FormData();
  form.append('operations', operationList.toBuffer());
  await any.client.post(endpoint, { body: form });
}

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

  /**
   * Sign in with a password, or resume a saved session (tokens, no password).
   * `onSession` receives {email, clientId, accessToken, refreshToken} whenever
   * the library obtains new tokens, so the caller can persist them.
   */
  async login({ email, password = null, session = null, onSession = null }) {
    // Tear down any previous session first.
    await this.logout();

    // credentialsFile: null keeps the library from writing its own
    // password-encrypted token cache; we persist tokens via onSession instead.
    const any = new AnyList({ email, password, credentialsFile: null });
    if (session) {
      any.clientId = session.clientId;
      any.accessToken = session.accessToken;
      any.refreshToken = session.refreshToken;
    }

    let closed = false;
    any._storeCredentials = async () => {
      if (closed || typeof onSession !== 'function') return;
      if (!any.clientId || !any.accessToken || !any.refreshToken) return;
      try {
        onSession({
          email,
          clientId: any.clientId,
          accessToken: any.accessToken,
          refreshToken: any.refreshToken,
        });
      } catch (err) {
        console.error('Failed to save session:', err.message);
      }
    };
    if (!password) {
      // Resumed session: if the refresh token is rejected, we can't fall back
      // to the password, so ask the user to sign in again.
      any._fetchTokens = async () => {
        throw new SessionExpiredError();
      };
    }
    this._closeSession = () => { closed = true; };

    try {
      await any.login();
      // Prime caches so getListById / recipes / events work for mutations.
      // (Also validates resumed tokens, refreshing them if needed.)
      await any.getLists();
    } catch (err) {
      closed = true;
      try { any.teardown(); } catch (_) { /* ignore */ }
      throw unwrapSessionError(err);
    }
    this.any = any;

    any.on('lists-update', () => {
      if (typeof this.onListsUpdate === 'function') {
        this.onListsUpdate(this._enrichLists());
      }
    });

    return true;
  }

  async logout() {
    if (this._closeSession) {
      this._closeSession();
      this._closeSession = null;
    }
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
    return (any.lists || []).map((list) =>
      enrichList(list, meta[list.identifier], {
        favorites: any.getFavoriteItemsByListId(list.identifier),
        recent: any.getRecentItemsByListId(list.identifier),
      })
    );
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
      // The existing item may have been added un-normalized (e.g. "pizza dough"
      // from another device). Capitalize its own name rather than copying what
      // was typed, so we never lose casing like "UHT" -> "Uht".
      const normalizedExisting = normalizeItemName(existing.name);
      if (normalizedExisting && normalizedExisting !== existing.name) {
        existing.name = normalizedExisting;
        changed = true;
      }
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

  /**
   * Delete items in bulk, the way the official apps do it: one
   * `bulk-remove-list-items` operation carrying every item to remove.
   * @param {'checked'|'all'} which
   */
  async deleteItems({ listId, which }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');

    const doomed = which === 'all' ? list.items.slice() : list.items.filter((i) => i.checked);
    if (!doomed.length) return this._enrichOne(listId);

    const userId = this._currentUserId();
    const op = new any.protobuf.PBListOperation({
      metadata: { operationId: uuid(), handlerId: 'bulk-remove-list-items', userId },
      listId,
      list: new any.protobuf.ShoppingList({
        identifier: listId,
        items: doomed.map((i) => i._encode()),
      }),
    });
    await postOperations(any, 'data/shopping-lists/update',
      new any.protobuf.PBListOperationList({ operations: [op] }));

    const gone = new Set(doomed.map((i) => i.identifier));
    list.items = list.items.filter((i) => !gone.has(i.identifier));
    return this._enrichOne(listId);
  }

  // ---- Item category -------------------------------------------------------

  /**
   * Move an item to a category in the list's active category set, using the
   * official `update-list-item-category-assignment` operation. Like the
   * official clients, it sends the complete item; we start from AnyList's own
   * full record (so fields this app doesn't model, like prices or photos,
   * aren't wiped) and overlay any local edits.
   */
  async setItemCategory({ listId, itemId, categoryId }) {
    const any = this._ensure();
    const list = any.getListById(listId);
    if (!list) throw new Error('List not found.');
    const item = list.getItemById(itemId);
    if (!item) throw new Error('Item not found.');

    const group = this._activeCategoryGroup(listId);
    if (!group) throw new Error("This list doesn't use categories.");
    if (!(group.categories || []).some((c) => c.identifier === categoryId)) {
      throw new Error('That category is not in this list’s category set.');
    }

    const pb = any.protobuf;
    const rawList = this._rawList(listId);
    const rawItem = rawList && (rawList.items || []).find((i) => i.identifier === itemId);

    // Start from the full server record when we have it, else from the item.
    const full = rawItem ? pb.ListItem.decode(rawItem.toBuffer()) : pb.ListItem.decode(item._encode().toBuffer());

    // Overlay fields this app may have changed since the record was fetched.
    // (protobufjs needs null, not undefined, for an empty optional field.)
    full.name = item.name ?? full.name ?? null;
    full.details = item.details ?? null;
    full.checked = Boolean(item.checked);
    const rawQty = full.quantityPb?.amount ?? full.deprecatedQuantity ?? null;
    if (item.quantity && String(item.quantity) !== String(rawQty)) {
      full.quantityPb = new pb.PBItemQuantity({ amount: String(item.quantity) });
    }

    const assignmentId = uuid5Hex(group.identifier, CATEGORY_ASSIGNMENT_NAMESPACE);
    // One assignment per category set: drop anything already filed under this
    // set (whatever its ID), keep assignments for the list's other sets.
    const others = (full.categoryAssignments || []).filter(
      (a) => a.identifier !== assignmentId && a.categoryGroupId !== group.identifier
    );
    full.categoryAssignments = [
      ...others,
      new pb.PBListItemCategoryAssignment({
        identifier: assignmentId,
        categoryGroupId: group.identifier,
        categoryId,
      }),
    ];

    const op = new pb.PBListOperation({
      metadata: { operationId: uuid(), handlerId: 'update-list-item-category-assignment', userId: this._currentUserId() },
      listId,
      listItemId: itemId,
      listItem: full,
    });
    await postOperations(any, 'data/shopping-lists/update',
      new pb.PBListOperationList({ operations: [op] }));

    // Mirror into the cached record so the item regroups immediately.
    if (rawItem) {
      rawItem.categoryAssignments = full.categoryAssignments;
    } else if (rawList) {
      rawList.items = [...(rawList.items || []), full];
    }
    return this._enrichOne(listId);
  }

  _rawList(listId) {
    const lists = this.any?._userData?.shoppingListsResponse?.newLists || [];
    return lists.find((l) => l.identifier === listId);
  }

  /** The category group the list currently displays (saved choice, else first). */
  _activeCategoryGroup(listId) {
    const raw = this.any._userData;
    const resp = (raw?.shoppingListsResponse?.listResponses || []).find((r) => r.listId === listId);
    const groups = ((resp && resp.categoryGroupResponses) || []).map((g) => g.categoryGroup).filter(Boolean);
    const settings = (raw?.listSettingsResponse?.settings || []).find((s) => s.listId === listId);
    const saved = settings && settings.listCategoryGroupId;
    return groups.find((g) => g.identifier === saved) || groups[0] || null;
  }

  // ---- Favorites -----------------------------------------------------------
  // Each shopping list has a companion "favorites" starter list. Writes go
  // through the library's own favorites path (`add-item` / `remove-item` on
  // data/starter-lists/update), which matches the official web client.

  _favoritesList(listId) {
    const fav = this.any.getFavoriteItemsByListId(listId);
    if (!fav) throw new Error('This list has no favorites yet — add one in the AnyList app first.');
    return fav;
  }

  async addFavorite({ listId, name }) {
    const any = this._ensure();
    if (!any.getListById(listId)) throw new Error('List not found.');
    const fav = this._favoritesList(listId);
    const clean = normalizeItemName(name);
    if (!clean) throw new Error('Item name is required.');
    const exists = fav.items.some((i) => (i.name || '').toLowerCase() === clean.toLowerCase());
    if (!exists) {
      await fav.addItem(any.createItem({ name: clean }), true);
    }
    return this._enrichOne(listId);
  }

  async removeFavorite({ listId, name }) {
    const any = this._ensure();
    if (!any.getListById(listId)) throw new Error('List not found.');
    const fav = this._favoritesList(listId);
    const target = (name || '').toLowerCase();
    const matches = fav.items.filter((i) => (i.name || '').toLowerCase() === target);
    for (const item of matches) {
      await fav.removeItem(item, true);
    }
    return this._enrichOne(listId);
  }

  // ---- List settings -------------------------------------------------------

  /**
   * Change one per-list setting. Sends a partial PBListSettings (identity +
   * timestamp + the changed field) with the field's official handler, then
   * mirrors the change into the cached user-data so the UI reflects it.
   */
  async updateListSetting({ listId, key, value }) {
    const any = this._ensure();
    const spec = LIST_SETTING_FIELDS[key];
    if (!spec) throw new Error(`Unknown list setting: ${key}`);
    if (!any.getListById(listId)) throw new Error('List not found.');

    const protoValue = spec.toProto(value);
    const settings = this._ensureListSettings(listId);

    const partial = {
      identifier: settings.identifier,
      userId: settings.userId,
      listId: settings.listId || listId,
      [spec.field]: protoValue,
    };
    if (settings.timestamp != null) partial.timestamp = settings.timestamp;

    const op = new any.protobuf.PBListSettingsOperation({
      metadata: { operationId: uuid(), handlerId: spec.handler, userId: settings.userId },
      updatedSettings: new any.protobuf.PBListSettings(partial),
    });
    await postOperations(any, 'data/list-settings/update',
      new any.protobuf.PBListSettingsOperationList({ operations: [op] }));

    settings[spec.field] = protoValue;
    return this._enrichOne(listId);
  }

  /** The signed-in user's ID, taken from their own per-list settings records. */
  _currentUserId() {
    const all = this.any?._userData?.listSettingsResponse?.settings || [];
    const withUser = all.find((s) => s.userId);
    return withUser ? withUser.userId : undefined;
  }

  /**
   * Return the cached settings record for a list, creating one (locally) if the
   * account doesn't have one yet. New records use the official client's
   * identifier scheme: md5(userId + "-" + listId).
   */
  _ensureListSettings(listId) {
    const raw = this.any._userData;
    if (!raw.listSettingsResponse) raw.listSettingsResponse = { settings: [] };
    if (!raw.listSettingsResponse.settings) raw.listSettingsResponse.settings = [];
    const all = raw.listSettingsResponse.settings;

    let settings = all.find((s) => s.listId === listId);
    if (settings) return settings;

    const userId = this._currentUserId();
    if (!userId) {
      throw new Error("Couldn't determine your AnyList user ID to save this setting.");
    }
    settings = {
      identifier: crypto.createHash('md5').update(`${userId}-${listId}`).digest('hex'),
      userId,
      listId,
      timestamp: null,
    };
    all.push(settings);
    return settings;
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
    sortIndex: typeof item.manualSortIndex === 'number' ? item.manualSortIndex : null,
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

    const savedGroupId = settings && settings.listCategoryGroupId;
    const group = groups.find((g) => g.identifier === savedGroupId) || groups[0];
    const activeGroupId = group ? group.identifier : null;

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
      settings: {
        hideCategories: Boolean(settings && settings.shouldHideCategories),
        hideCompleted: Boolean(settings && settings.shouldHideCompletedItems),
        sortOrder: settings && settings.listItemSortOrder === SORT_ALPHABETICAL ? 'alphabetical' : 'manual',
        groceryAutocomplete: Boolean(settings && settings.genericGroceryAutocompleteEnabled),
        categoryGroupId: activeGroupId,
        categoryGroups: groups.map((g) => ({ id: g.identifier, name: g.name || 'Categories' })),
      },
      // Categories of the active set, in aisle order (for "move to category").
      categories: [
        ...order.filter((cid) => categoriesById[cid]).map((cid) => categoriesById[cid]),
        ...Object.values(categoriesById)
          .filter((c) => !order.includes(c.id))
          .sort((a, b) => a.sortIndex - b.sortIndex),
      ].map((c) => ({ id: c.id, name: c.name })),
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

function serializeStarterItem(item) {
  return {
    identifier: item.identifier,
    name: item.name || '',
    quantity: item.quantity || '',
    details: item.details || '',
  };
}

const RECENT_LIMIT = 40;

function enrichList(list, meta, extras = {}) {
  const m = meta || {};
  const favList = extras.favorites;
  const favorites = favList
    ? favList.items.filter((i) => i.name).map(serializeStarterItem)
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  // Keep AnyList's own order for recent items; drop blanks and repeated names.
  const seen = new Set();
  const recent = [];
  for (const it of extras.recent || []) {
    const key = (it.name || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    recent.push(serializeStarterItem(it));
    if (recent.length >= RECENT_LIMIT) break;
  }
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
    favorites,
    recent,
    canFavorite: Boolean(favList),
    categories: m.categories || [],
    settings: m.settings || {
      hideCategories: false,
      hideCompleted: false,
      sortOrder: 'manual',
      groceryAutocomplete: false,
      categoryGroupId: null,
      categoryGroups: [],
    },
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

module.exports = { AnyListService, SessionExpiredError, unwrapSessionError };
