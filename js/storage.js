const DB_NAME = 'botc_companion_db';
const DB_VERSION = 1;
const STORES = ['players', 'scripts', 'templates', 'saves', 'gameHistory', 'customReminders', 'kv'];
const FALLBACK_PREFIX = 'botc_fb_v1_';

let dbPromise = null;
let useFallback = false;

function readFallback(storeName) {
  try {
    const raw = localStorage.getItem(FALLBACK_PREFIX + storeName);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeFallback(storeName, items) {
  try {
    localStorage.setItem(FALLBACK_PREFIX + storeName, JSON.stringify(items));
  } catch (e) {
    console.warn('Storage fallback write failed:', e);
  }
}

function getKeyField(storeName) {
  return storeName === 'kv' ? 'key' : 'id';
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (!('indexedDB' in window)) {
      useFallback = true;
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: getKeyField(name) });
          }
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = () => {
        useFallback = true;
        resolve(null);
      };
    } catch {
      useFallback = true;
      resolve(null);
    }
  });
  return dbPromise;
}

async function dbGetAll(storeName) {
  const db = await openDB();
  if (useFallback || !db) return readFallback(storeName);
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve(readFallback(storeName));
  });
}

async function dbGet(storeName, key) {
  const db = await openDB();
  if (useFallback || !db) {
    const kField = getKeyField(storeName);
    return readFallback(storeName).find((item) => item[kField] === key) || null;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

async function dbPut(storeName, item) {
  const db = await openDB();
  if (useFallback || !db) {
    const kField = getKeyField(storeName);
    const items = readFallback(storeName).filter((x) => x[kField] !== item[kField]);
    items.push(item);
    writeFallback(storeName, items);
    return item;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve(item);
    tx.onerror = () => reject(tx.error);
  });
}

async function dbDelete(storeName, key) {
  const db = await openDB();
  if (useFallback || !db) {
    const kField = getKeyField(storeName);
    writeFallback(storeName, readFallback(storeName).filter((x) => x[kField] !== key));
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function dbClear(storeName) {
  const db = await openDB();
  if (useFallback || !db) {
    writeFallback(storeName, []);
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// ---------- Settings & Active Session ----------
export const DEFAULT_SETTINGS = {
  timers: { private: 300, public: 180, nomination: 180 },
  keepAwake: true,
  soundEnabled: true,
  vibrateEnabled: true,
  oledNight: true
};

export async function getSettings() {
  const rec = await dbGet('kv', 'settings');
  return { ...DEFAULT_SETTINGS, ...(rec?.value || {}), timers: { ...DEFAULT_SETTINGS.timers, ...(rec?.value?.timers || {}) } };
}

export async function saveSettings(settings) {
  return dbPut('kv', { key: 'settings', value: settings });
}

export async function saveActiveSession(compactState) {
  return dbPut('kv', { key: 'activeSession', value: compactState, updatedAt: Date.now() });
}

export async function getActiveSession() {
  const rec = await dbGet('kv', 'activeSession');
  return rec?.value || null;
}

export async function clearActiveSession() {
  return dbDelete('kv', 'activeSession');
}

// ---------- Saves (Manual + Night Boundary Auto-Saves) ----------
export async function listSaves() {
  const all = await dbGetAll('saves');
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function saveGameSlot(saveRecord) {
  await dbPut('saves', saveRecord);
  if (saveRecord.kind !== 'manual') {
    const all = await listSaves();
    const autos = all.filter((s) => s.kind !== 'manual');
    for (let i = 24; i < autos.length; i++) {
      await dbDelete('saves', autos[i].id);
    }
  }
  return saveRecord;
}

export async function deleteSaveSlot(saveId) {
  return dbDelete('saves', saveId);
}

// ---------- Player Registry, Deduplication, Fuzzy Match & Deletion ----------
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export async function listPlayers() {
  const all = await dbGetAll('players');
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export async function ensurePlayer(rawName) {
  const clean = String(rawName || '').trim();
  if (!clean) throw new Error('Player name cannot be empty.');
  const players = await listPlayers();
  const existing = players.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const created = { id: uid('plr'), name: clean, createdAt: Date.now(), updatedAt: Date.now() };
  await dbPut('players', created);
  return created;
}

export async function getPlayerUsageCount(playerId) {
  const [games, templates] = await Promise.all([listGameHistory(), listTemplates()]);
  const gameCount = games.filter((g) => (g.seats || []).some((s) => s.playerId === playerId)).length;
  const templateCount = templates.filter((t) => (t.seats || []).some((s) => s.playerId === playerId)).length;
  return { games: gameCount, templates: templateCount };
}

export async function deletePlayer(playerId) {
  await dbDelete('players', playerId);
  const templates = await listTemplates();
  for (const t of templates) {
    const filtered = (t.seats || []).filter((s) => s.playerId !== playerId);
    if (filtered.length !== (t.seats || []).length) {
      t.seats = filtered;
      await dbPut('templates', t);
    }
  }
}

export async function suggestPlayers(query, excludeNames = []) {
  const q = String(query || '').trim().toLowerCase();
  const excludeSet = new Set(excludeNames.map((n) => n.toLowerCase()));
  const players = (await listPlayers()).filter((p) => !excludeSet.has(p.name.toLowerCase()));
  if (!q) return players.slice(0, 10);

  const scored = [];
  for (const p of players) {
    const lower = p.name.toLowerCase();
    if (lower === q) {
      scored.push({ player: p, score: 0 });
    } else if (lower.startsWith(q)) {
      scored.push({ player: p, score: 1 });
    } else if (lower.includes(q)) {
      scored.push({ player: p, score: 2 });
    } else {
      const dist = levenshtein(q, lower.slice(0, Math.max(q.length + 2, lower.length)));
      const fullDist = levenshtein(q, lower);
      const best = Math.min(dist, fullDist);
      const threshold = Math.max(2, Math.ceil(q.length * 0.45));
      if (best <= threshold) scored.push({ player: p, score: 3 + best });
    }
  }
  scored.sort((a, b) => a.score - b.score || a.player.name.localeCompare(b.player.name));
  return scored.slice(0, 8).map((s) => s.player);
}

export async function renamePlayer(playerId, newName) {
  const clean = String(newName || '').trim();
  if (!clean) throw new Error('Name cannot be empty.');
  const players = await listPlayers();
  const target = players.find((p) => p.id === playerId);
  if (!target) throw new Error('Player not found.');
  const conflict = players.find((p) => p.id !== playerId && p.name.toLowerCase() === clean.toLowerCase());
  if (conflict) {
    throw new Error(`A player named "${conflict.name}" already exists. Use Merge instead.`);
  }
  target.name = clean;
  target.updatedAt = Date.now();
  await dbPut('players', target);

  const templates = await listTemplates();
  for (const t of templates) {
    let changed = false;
    for (const s of t.seats || []) {
      if (s.playerId === playerId) {
        s.name = clean;
        changed = true;
      }
    }
    if (changed) await dbPut('templates', t);
  }
  const games = await listGameHistory();
  for (const g of games) {
    let changed = false;
    for (const s of g.seats || []) {
      if (s.playerId === playerId) {
        s.name = clean;
        changed = true;
      }
    }
    if (changed) await dbPut('gameHistory', g);
  }
  return target;
}

export async function mergePlayers(sourceId, targetId) {
  if (sourceId === targetId) return;
  const players = await listPlayers();
  const target = players.find((p) => p.id === targetId);
  if (!target) throw new Error('Target player not found.');

  const templates = await listTemplates();
  for (const t of templates) {
    let changed = false;
    for (const s of t.seats || []) {
      if (s.playerId === sourceId) {
        s.playerId = targetId;
        s.name = target.name;
        changed = true;
      }
    }
    if (changed) await dbPut('templates', t);
  }
  const games = await listGameHistory();
  for (const g of games) {
    let changed = false;
    for (const s of g.seats || []) {
      if (s.playerId === sourceId) {
        s.playerId = targetId;
        s.name = target.name;
        changed = true;
      }
    }
    if (changed) await dbPut('gameHistory', g);
  }
  await dbDelete('players', sourceId);
}

// ---------- Scripts, Templates, Custom Reminders, Game History ----------
export async function listSavedScripts() {
  const all = await dbGetAll('scripts');
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function saveScriptTemplate(scriptRec) {
  const rec = { ...scriptRec, id: scriptRec.id || uid('scr'), updatedAt: Date.now() };
  return dbPut('scripts', rec);
}

export async function deleteScriptTemplate(id) {
  return dbDelete('scripts', id);
}

export async function listTemplates() {
  const all = await dbGetAll('templates');
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function savePlayerTemplate(tpl) {
  const rec = { ...tpl, id: tpl.id || uid('tpl'), updatedAt: Date.now() };
  return dbPut('templates', rec);
}

export async function deletePlayerTemplate(id) {
  return dbDelete('templates', id);
}

export async function listCustomReminders() {
  const all = await dbGetAll('customReminders');
  return all.sort((a, b) => a.text.localeCompare(b.text));
}

export async function saveCustomReminderPreset(preset) {
  const rec = { ...preset, id: preset.id || uid('rem'), updatedAt: Date.now() };
  return dbPut('customReminders', rec);
}

export async function deleteCustomReminderPreset(id) {
  return dbDelete('customReminders', id);
}

export async function listGameHistory() {
  const all = await dbGetAll('gameHistory');
  return all.sort((a, b) => (b.date || 0) - (a.date || 0));
}

export async function saveGameHistoryRecord(record) {
  const rec = { ...record, id: record.id || uid('game') };
  return dbPut('gameHistory', rec);
}

export async function deleteGameHistoryRecord(id) {
  return dbDelete('gameHistory', id);
}

// ---------- Full Export & Import ----------
export async function exportAllData() {
  const [players, scripts, templates, saves, gameHistory, customReminders, settings] = await Promise.all([
    dbGetAll('players'),
    dbGetAll('scripts'),
    dbGetAll('templates'),
    dbGetAll('saves'),
    dbGetAll('gameHistory'),
    dbGetAll('customReminders'),
    getSettings()
  ]);
  return {
    schemaVersion: 1,
    app: 'ClocktowerGrimoireAssistant',
    exportedAt: new Date().toISOString(),
    players,
    scripts,
    templates,
    saves,
    gameHistory,
    customReminders,
    settings
  };
}

export async function importAllData(rawInput, mode = 'merge') {
  const data = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
  if (!data || typeof data !== 'object' || !data.schemaVersion) {
    throw new Error('Invalid backup JSON format.');
  }

  if (mode === 'replace') {
    await Promise.all(['players', 'scripts', 'templates', 'saves', 'gameHistory', 'customReminders'].map(dbClear));
  }

  const putAll = async (store, list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (item && item.id) await dbPut(store, item);
    }
  };

  await putAll('players', data.players);
  await putAll('scripts', data.scripts);
  await putAll('templates', data.templates);
  await putAll('saves', data.saves);
  await putAll('gameHistory', data.gameHistory);
  await putAll('customReminders', data.customReminders);
  if (data.settings) await saveSettings(data.settings);
}