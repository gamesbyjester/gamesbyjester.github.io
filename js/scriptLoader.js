import { OFFICIAL_CHARACTERS } from './data/characters.js';
import { FIRST_NIGHT_ORDER, OTHER_NIGHT_ORDER, getCanonicalWeight } from './data/nightsheet.js';
import { getActiveScriptJinxes } from './data/jinxes.js';
import { normalizeIconId } from './icons.js';

// Legacy numeric anchor estimates (for scripts using Bloodstar/old numeric firstNight/otherNight like 3, 4, 37)
const LEGACY_FIRST_SCALE = 1.45; // scales 1..65 roughly across 0..100
const LEGACY_OTHER_SCALE = 1.25;

export function parseScriptJson(rawInput, fallbackName = 'Custom Script') {
  const arr = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
  if (!Array.isArray(arr)) {
    throw new Error('Script JSON must be an array.');
  }

  let meta = {
    name: fallbackName,
    author: '',
    logo: '',
    background: '',
    almanac: '',
    hideTitle: false,
    bootlegger: [],
    firstNight: null,
    otherNight: null
  };

  const charIds = [];
  const customChars = {};
  const autoFabledSet = new Set();
  const autoLoricSet = new Set();
  const customJinxPairs = [];

  for (const item of arr) {
    if (typeof item === 'string') {
      const id = normalizeIconId(item);
      const def = OFFICIAL_CHARACTERS[id];
      if (!def) continue;
      if (def.team === 'fabled') autoFabledSet.add(id);
      else if (def.team === 'loric') autoLoricSet.add(id);
      else if (!charIds.includes(id)) charIds.push(id);
      continue;
    }

    if (!item || typeof item !== 'object') continue;

    if (item.id === '_meta') {
      meta = {
        ...meta,
        ...item,
        bootlegger: Array.isArray(item.bootlegger) ? item.bootlegger.filter(Boolean) : []
      };
      continue;
    }

    const id = normalizeIconId(item.id);
    if (!id) continue;

    // Deprecated { id: "washerwoman" } shorthand with no full fields
    if (!item.name && !item.ability && OFFICIAL_CHARACTERS[id]) {
      const def = OFFICIAL_CHARACTERS[id];
      if (def.team === 'fabled') autoFabledSet.add(id);
      else if (def.team === 'loric') autoLoricSet.add(id);
      else if (!charIds.includes(id)) charIds.push(id);
      continue;
    }

    // Full homebrew or overridden character object (e.g., Actor / Truman in Truboy Show.json)
    const base = OFFICIAL_CHARACTERS[id] || {};
    const team = (item.team || base.team || 'townsfolk').toLowerCase();

    const reminders = Array.isArray(item.reminders)
      ? item.reminders.map((r) => (typeof r === 'string' ? { text: r, expires: 'permanent', maxCount: 2 } : r))
      : (base.reminders || []);

    const normalized = {
      ...base,
      id,
      name: item.name || base.name || id,
      team,
      edition: item.edition || base.edition || 'homebrew',
      ability: item.ability || base.ability || '',
      flavor: item.flavor || base.flavor || '',
      image: item.image || base.image || null,
      firstNight: typeof item.firstNight === 'number' ? item.firstNight : 0,
      otherNight: typeof item.otherNight === 'number' ? item.otherNight : 0,
      firstNightReminder: item.firstNightReminder || base.firstNightReminder || '',
      otherNightReminder: item.otherNightReminder || base.otherNightReminder || '',
      reminders,
      remindersGlobal: Array.isArray(item.remindersGlobal) ? item.remindersGlobal : (base.remindersGlobal || []),
      setup: Boolean(item.setup ?? base.setup),
      setupModifier: base.setupModifier || null,
      special: Array.isArray(item.special) ? item.special : (base.special || []),
      isHomebrew: !OFFICIAL_CHARACTERS[id]
    };

    customChars[id] = normalized;

    if (Array.isArray(item.jinxes)) {
      for (const j of item.jinxes) {
        if (j?.id && j?.reason) {
          customJinxPairs.push({ a: id, b: normalizeIconId(j.id), reason: j.reason, hook: 'CUSTOM' });
        }
      }
    }

    if (team === 'fabled') autoFabledSet.add(id);
    else if (team === 'loric') autoLoricSet.add(id);
    else if (!charIds.includes(id)) charIds.push(id);
  }

  if (meta.bootlegger.length > 0) {
    autoLoricSet.add('bootlegger');
  }

  const allRelevantForJinx = [...charIds, ...autoFabledSet, ...autoLoricSet];
  const activeJinxes = getActiveScriptJinxes(allRelevantForJinx, customJinxPairs);
  if (activeJinxes.length > 0) {
    autoFabledSet.add('djinn');
  }

  const script = {
    id: normalizeIconId(meta.name) || 'customscript',
    name: meta.name || fallbackName,
    author: meta.author || '',
    logo: meta.logo || '',
    background: meta.background || '',
    almanac: meta.almanac || '',
    bootlegger: meta.bootlegger,
    charIds,
    customChars,
    autoFabledIds: Array.from(autoFabledSet),
    autoLoricIds: Array.from(autoLoricSet),
    activeJinxes,
    explicitFirstNight: Array.isArray(meta.firstNight) ? meta.firstNight.map(normalizeIconId) : null,
    explicitOtherNight: Array.isArray(meta.otherNight) ? meta.otherNight.map(normalizeIconId) : null,
    firstNightOrder: [],
    otherNightOrder: []
  };

  script.firstNightOrder = buildScriptNightOrder(script, true);
  script.otherNightOrder = buildScriptNightOrder(script, false);
  return script;
}

export function getCharDef(script, charId) {
  if (!charId || charId === 'unknown') {
    return { id: 'unknown', name: 'Unknown', team: 'townsfolk', ability: '', reminders: [], remindersGlobal: [], special: [] };
  }
  const clean = normalizeIconId(charId);
  return script?.customChars?.[clean] || OFFICIAL_CHARACTERS[clean] || null;
}

export function buildScriptNightOrder(script, isFirstNight) {
  const explicit = isFirstNight ? script.explicitFirstNight : script.explicitOtherNight;
  if (explicit && explicit.length > 0) {
    return explicit;
  }

  const baseOrder = isFirstNight ? FIRST_NIGHT_ORDER : OTHER_NIGHT_ORDER;
  const scale = isFirstNight ? LEGACY_FIRST_SCALE : LEGACY_OTHER_SCALE;

  const entries = [];
  const seen = new Set();

  const addEntry = (id, weight) => {
    if (seen.has(id)) return;
    seen.add(id);
    entries.push({ id, weight });
  };

  // Structural anchors
  for (const sysId of isFirstNight ? ['dusk', 'minioninfo', 'demoninfo', 'dawn'] : ['dusk', 'dawn']) {
    addEntry(sysId, getCanonicalWeight(sysId, isFirstNight));
  }

  // Script characters + auto-fabled/loric
  const allIds = [...script.charIds, ...script.autoFabledIds, ...script.autoLoricIds];
  for (const id of allIds) {
    const custom = script.customChars?.[id];
    const legacyNum = custom ? (isFirstNight ? custom.firstNight : custom.otherNight) : 0;
    const canonWeight = getCanonicalWeight(id, isFirstNight);

    if (canonWeight !== null) {
      addEntry(id, canonWeight);
    } else if (legacyNum && legacyNum > 0) {
      // Interleave legacy numeric priority (e.g., Truman=3 -> ~4.35, Actor=4 -> ~5.8, right after dusk!)
      addEntry(id, Math.min(98, legacyNum * scale));
    }
  }

  // Also ensure any official role added later via "All Characters" has a valid sort helper via baseOrder
  entries.sort((a, b) => a.weight - b.weight);
  return entries.map((e) => e.id);
}