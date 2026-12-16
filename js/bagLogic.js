import { getCharDef } from './scriptLoader.js';
import { isFabledActive, isLoricActive } from './engine.js';

export const BASE_DISTRIBUTIONS = {
  5:  { townsfolk: 3, outsider: 0, minion: 1, demon: 1 },
  6:  { townsfolk: 3, outsider: 1, minion: 1, demon: 1 },
  7:  { townsfolk: 5, outsider: 0, minion: 1, demon: 1 },
  8:  { townsfolk: 5, outsider: 1, minion: 1, demon: 1 },
  9:  { townsfolk: 5, outsider: 2, minion: 1, demon: 1 },
  10: { townsfolk: 7, outsider: 0, minion: 2, demon: 1 },
  11: { townsfolk: 7, outsider: 1, minion: 2, demon: 1 },
  12: { townsfolk: 7, outsider: 2, minion: 2, demon: 1 },
  13: { townsfolk: 9, outsider: 0, minion: 3, demon: 1 },
  14: { townsfolk: 9, outsider: 1, minion: 3, demon: 1 },
  15: { townsfolk: 9, outsider: 2, minion: 3, demon: 1 }
};

export function getBaseDistribution(nonTravellerCount) {
  const n = Math.max(5, Math.min(15, nonTravellerCount));
  return { ...BASE_DISTRIBUTIONS[n] };
}

export function validateBagSetup(state) {
  const nonTravs = state.seats.filter((s) => !s.isTraveller);
  const N = nonTravs.length;
  const counts = state.bagConfig?.counts || {};
  const warnings = [];

  if (N < 5) {
    warnings.push(`Need at least 5 non-Traveller players (currently ${N}).`);
  }

  const base = getBaseDistribution(N);
  let minO = base.outsider;
  let maxO = base.outsider;
  let minM = base.minion;
  let maxM = base.minion;
  let minD = base.demon;
  let maxD = base.demon;
  let noEvil = false;
  let arbitraryO = false;
  let allowGoodDup = isLoricActive(state, 'pope');

  const selectedIds = Object.keys(counts).filter((id) => counts[id] > 0);
  const hasId = (id) => (counts[id] || 0) > 0;

  // Check Alchemist/Boffin setup pre-picks
  const extraSetupIds = [];
  if (hasId('alchemist') && state.bagConfig.alchemistMinionId) extraSetupIds.push(state.bagConfig.alchemistMinionId);
  if (hasId('boffin') && state.bagConfig.boffinGoodId) extraSetupIds.push(state.bagConfig.boffinGoodId);

  const activeSetupIds = [...selectedIds, ...extraSetupIds];

  for (const id of activeSetupIds) {
    if (id === 'baron') { minO += 2; maxO += 2; }
    if (id === 'fanggu') { minO += 1; maxO += 1; }
    if (id === 'vigormortis') { minO -= 1; maxO -= 1; }
    if (id === 'godfather') { minO -= 1; maxO += 1; }
    if (id === 'balloonist') { maxO += 1; }
    if (id === 'hermit') { minO -= 1; }
    if (id === 'xaan' || id === 'kazali' || id === 'lordoftyphon') { arbitraryO = true; }
    if (id === 'lilmonsta') { minM += 1; maxM += 1; minD = 0; maxD = 0; }
    if (id === 'summoner') { minD = 0; maxD = 0; }
    if (id === 'kazali' || id === 'lordoftyphon') {
      if (id === 'lordoftyphon') { minM += 1; maxM += 1; }
      minM = 0; // Minions assigned Night 1 instead of drawn from bag
    }
    if (id === 'atheist') { noEvil = true; allowGoodDup = true; minM = 0; maxM = 0; minD = 0; maxD = 0; }
    if (id === 'legion') { minM = 0; maxM = 0; minD = Math.ceil(N * 0.51); maxD = N - 1; }
    if (id === 'huntsman' && !hasId('damsel')) warnings.push('Huntsman is selected: [+the Damsel] should be included.');
    if (id === 'choirboy' && !hasId('king')) warnings.push('Choirboy is selected: [+the King] should be included.');
  }

  // Hermit on script can remove itself (-1 O)
  if ((state.script?.charIds || []).includes('hermit') && !hasId('hermit')) {
    minO -= 1;
  }

  if (isFabledActive(state, 'sentinel')) { minO -= 1; maxO += 1; }

  minO = Math.max(0, minO);
  maxO = Math.max(minO, Math.min(N - minM - minD, maxO));

  // Tally selected characters by team
  let selT = 0, selO = 0, selM = 0, selD = 0, total = 0;
  for (const [id, qty] of Object.entries(counts)) {
    if (!qty) continue;
    const def = getCharDef(state.script, id);
    if (!def) continue;
    total += qty;
    if (def.team === 'townsfolk') selT += qty;
    else if (def.team === 'outsider') selO += qty;
    else if (def.team === 'minion') selM += qty;
    else if (def.team === 'demon') selD += qty;

    if (qty > 1) {
      if (id === 'villageidiot' && qty > 3 && !allowGoodDup) {
        warnings.push(`Too many Village Idiots selected (${qty}/3 max without Pope/Atheist).`);
      } else if (id !== 'villageidiot' && id !== 'legion' && id !== 'riot' && id !== 'actor' && !allowGoodDup) {
        warnings.push(`Duplicate character "${def.name}" selected without Pope/Atheist.`);
      }
    }
  }

  // Heretic single-jinxed-in-play warning
  if (hasId('heretic')) {
    for (const jId of ['baron', 'godfather', 'lleech', 'pithag', 'spy', 'widow']) {
      if (hasId(jId)) warnings.push(`Djinn Jinx: Only 1 of Heretic and ${getCharDef(state.script, jId)?.name} can be in play!`);
    }
  }

  if (total !== N) warnings.push(`Total selected (${total}) does not match non-Traveller players (${N}).`);
  if (!arbitraryO && (selO < minO || selO > maxO)) {
    warnings.push(`Outsiders: selected ${selO}, expected ${minO === maxO ? minO : `${minO}–${maxO}`}.`);
  }
  if (selM < minM || selM > maxM) {
    warnings.push(`Minions: selected ${selM}, expected ${minM === maxM ? minM : `${minM}–${maxM}`}.`);
  }
  if (selD < minD || selD > maxD) {
    warnings.push(`Demons: selected ${selD}, expected ${minD === maxD ? minD : `${minD}–${maxD}`}.`);
  }
  if (noEvil && (selM + selD > 0)) {
    warnings.push('Atheist in play: Evil characters should be 0.');
  }

  return {
    nonTravellerCount: N,
    expected: { minO, maxO, minM, maxM, minD, maxD, arbitraryO, noEvil },
    selected: { townsfolk: selT, outsider: selO, minion: selM, demon: selD, total },
    warnings
  };
}

// Shuffle / Random Bag Generator (respects pinned roles & distribution modifiers)
export function generateRandomBag(state) {
  const N = state.seats.filter((s) => !s.isTraveller).length;
  const pinned = new Set(state.bagConfig?.pinnedIds || []);
  const byTeam = { townsfolk: [], outsider: [], minion: [], demon: [] };

  for (const id of state.script.charIds) {
    const def = getCharDef(state.script, id);
    if (def && byTeam[def.team]) byTeam[def.team].push(id);
  }

  const pick = (arr, excludeSet) => {
    const pool = arr.filter((id) => !excludeSet.has(id));
    if (pool.length === 0) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  };

  const counts = {};
  const chosen = new Set();
  for (const pid of pinned) {
    counts[pid] = (counts[pid] || 0) + 1;
    chosen.add(pid);
  }

  const base = getBaseDistribution(N);
  let targetD = base.demon;
  let targetM = base.minion;
  let targetO = base.outsider;

  // Pick Demon first if not pinned
  const currentD = [...chosen].filter((id) => getCharDef(state.script, id)?.team === 'demon').length;
  if (!chosen.has('atheist') && !chosen.has('summoner') && !chosen.has('lilmonsta') && currentD < targetD) {
    const d = pick(byTeam.demon, chosen);
    if (d) { counts[d] = 1; chosen.add(d); }
  }

  if (chosen.has('lilmonsta')) { targetD = 0; targetM += 1; }
  if (chosen.has('summoner')) { targetD = 0; }
  if (chosen.has('kazali') || chosen.has('lordoftyphon')) { targetM = 0; }
  if (chosen.has('atheist')) { targetD = 0; targetM = 0; }

  // Pick Minions
  while ([...chosen].filter((id) => getCharDef(state.script, id)?.team === 'minion').length < targetM) {
    const m = pick(byTeam.minion, chosen);
    if (!m) break;
    counts[m] = 1;
    chosen.add(m);
  }

  // Apply setup modifiers on Outsiders
  if (chosen.has('baron')) targetO += 2;
  if (chosen.has('fanggu')) targetO += 1;
  if (chosen.has('vigormortis')) targetO -= 1;
  if (chosen.has('godfather')) targetO += Math.random() < 0.5 ? -1 : 1;
  if (chosen.has('balloonist') && Math.random() < 0.5) targetO += 1;
  if (isFabledActive(state, 'sentinel')) targetO += [-1, 0, 1][Math.floor(Math.random() * 3)];
  targetO = Math.max(0, Math.min(N - targetM - targetD, targetO));

  // Huntsman / Choirboy required inclusions
  if (chosen.has('huntsman') && !chosen.has('damsel') && byTeam.outsider.includes('damsel')) {
    counts.damsel = 1; chosen.add('damsel');
  }
  if (chosen.has('choirboy') && !chosen.has('king') && byTeam.townsfolk.includes('king')) {
    counts.king = 1; chosen.add('king');
  }

  // Pick Outsiders
  while ([...chosen].filter((id) => getCharDef(state.script, id)?.team === 'outsider').length < targetO) {
    const o = pick(byTeam.outsider, chosen);
    if (!o) break;
    counts[o] = 1;
    chosen.add(o);
  }

  // Fill remaining with Townsfolk
  const totalSoFar = () => Object.values(counts).reduce((a, b) => a + b, 0);
  while (totalSoFar() < N) {
    const t = pick(byTeam.townsfolk, chosen);
    if (!t) break;
    counts[t] = 1;
    chosen.add(t);
  }

  return counts;
}

// Build Virtual Bag Tokens + Marionette Adjacency Constraint Solver
export function buildVirtualBagTokens(state) {
  const counts = state.bagConfig?.counts || {};
  const nonTravSeats = state.seats.filter((s) => !s.isTraveller);

  // Build logical character assignments first
  const tokens = [];
  let drunkQueue = [...(state.bagConfig?.drunkPerceivedIds || [])];

  for (const [id, qty] of Object.entries(counts)) {
    for (let i = 0; i < qty; i++) {
      if (id === 'drunk') {
        const fakeTf = drunkQueue.shift() || state.script.charIds.find((c) => getCharDef(state.script, c)?.team === 'townsfolk');
        tokens.push({ trueId: 'drunk', perceivedId: fakeTf, alignment: 'good' });
      } else if (id === 'lunatic') {
        const fakeDemon = state.bagConfig?.lunaticDemonId || state.script.charIds.find((c) => getCharDef(state.script, c)?.team === 'demon');
        tokens.push({ trueId: 'lunatic', perceivedId: fakeDemon, alignment: 'good' });
      } else if (id === 'marionette') {
        const fakeGood = state.bagConfig?.marionettePerceivedId || state.script.charIds.find((c) => getCharDef(state.script, c)?.team === 'townsfolk');
        tokens.push({ trueId: 'marionette', perceivedId: fakeGood, alignment: 'evil' });
      } else {
        const def = getCharDef(state.script, id);
        const align = def?.team === 'minion' || def?.team === 'demon' ? 'evil' : 'good';
        tokens.push({ trueId: id, perceivedId: id, alignment: align });
      }
    }
  }

  // Shuffle randomly
  for (let i = tokens.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [tokens[i], tokens[j]] = [tokens[j], tokens[i]];
  }

  // Smart constraint-cheating for Marionette: guarantee Marionette lands adjacent to a Demon!
  const marioIdx = tokens.findIndex((t) => t.trueId === 'marionette');
  const demonIdx = tokens.findIndex((t) => getCharDef(state.script, t.trueId)?.team === 'demon');
  if (marioIdx >= 0 && demonIdx >= 0 && nonTravSeats.length >= 3) {
    const n = nonTravSeats.length;
    const neighborPos = Math.random() < 0.5 ? (demonIdx + 1) % n : (demonIdx - 1 + n) % n;
    [tokens[marioIdx], tokens[neighborPos]] = [tokens[neighborPos], tokens[marioIdx]];
  }

  // Assign hidden target token per non-Traveller seat; displayed bag items remain shuffled visually
  const seatAssignments = {};
  nonTravSeats.forEach((s, idx) => {
    if (tokens[idx]) seatAssignments[s.seatIndex] = tokens[idx];
  });

  return { nonTravSeats, seatAssignments };
}

export function getValidDemonBluffs(state) {
  const allowDupes = isLoricActive(state, 'pope');
  // Characters genuinely in play (Drunk/Marionette's PERCEIVED roles are technically NOT in play!)
  const inPlayTrue = new Set(state.seats.map((s) => s.trueCharacterId).filter(Boolean));
  return (state.script?.charIds || []).filter((id) => {
    const def = getCharDef(state.script, id);
    if (!def) return false;
    if (def.team !== 'townsfolk' && def.team !== 'outsider') return false;
    if (!allowDupes && inPlayTrue.has(id)) return false;
    return true;
  });
}