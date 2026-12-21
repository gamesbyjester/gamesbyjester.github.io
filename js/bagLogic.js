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
  const lilMonstaActive = Boolean(state.bagConfig?.lilMonstaActive || (counts.lilmonsta || 0) > 0);
  const warnings = [];

  if (N < 5) {
    warnings.push(`Need at least 5 non-Traveller players (currently ${N}).`);
  }

  const base = getBaseDistribution(N);
  let minO = base.outsider;
  let maxO = base.outsider;
  let minM = base.minion;
  let maxM = base.minion;
  let inPlayMinions = base.minion;
  let minD = base.demon;
  let maxD = base.demon;
  let noEvil = false;
  let arbitraryO = false;
  let allowGoodDup = isLoricActive(state, 'pope');

  const selectedIds = Object.keys(counts).filter((id) => counts[id] > 0);
  const hasId = (id) => (counts[id] || 0) > 0;

  const extraSetupIds = [];
  if (hasId('alchemist') && state.bagConfig.alchemistMinionId) extraSetupIds.push(state.bagConfig.alchemistMinionId);
  if (hasId('boffin') && state.bagConfig.boffinGoodId) extraSetupIds.push(state.bagConfig.boffinGoodId);

  const activeSetupIds = [...selectedIds, ...extraSetupIds];

  if (lilMonstaActive) {
    minM += 1;
    maxM += 1;
    inPlayMinions += 1;
    minD = 0;
    maxD = 0;
  }

  for (const id of activeSetupIds) {
    if (id === 'baron') { minO += 2; maxO += 2; }
    if (id === 'fanggu') { minO += 1; maxO += 1; }
    if (id === 'vigormortis') { minO -= 1; maxO -= 1; }
    if (id === 'godfather') { minO -= 1; maxO += 1; }
    if (id === 'balloonist') { maxO += 1; }
    if (id === 'hermit') { minO -= 1; }
    if (id === 'xaan' || id === 'kazali' || id === 'lordoftyphon') { arbitraryO = true; }
    if (id === 'summoner') { minD = 0; maxD = 0; }
    if (id === 'kazali') {
      minM = 0;
      maxM = 0;
    }
    if (id === 'lordoftyphon') {
      inPlayMinions += 1;
      minM = 0;
      maxM = 0;
    }
    if (id === 'atheist') { noEvil = true; allowGoodDup = true; minM = 0; maxM = 0; inPlayMinions = 0; minD = 0; maxD = 0; }
    if (id === 'legion') { minM = 0; maxM = 0; inPlayMinions = 0; minD = Math.ceil(N * 0.51); maxD = N - 1; }
    if (id === 'huntsman' && !hasId('damsel')) warnings.push('Huntsman is selected: [+the Damsel] should be included.');
    if (id === 'choirboy' && !hasId('king')) warnings.push('Choirboy is selected: [+the King] should be included.');
  }

  if ((state.script?.charIds || []).includes('hermit') && !hasId('hermit')) {
    minO -= 1;
  }

  if (isFabledActive(state, 'sentinel')) { minO -= 1; maxO += 1; }

  minO = Math.max(0, minO);
  maxO = Math.max(minO, Math.min(N - minM - minD, maxO));

  let selT = 0, selO = 0, selM = 0, selD = 0, total = 0;
  for (const [id, qty] of Object.entries(counts)) {
    if (!qty) continue;
    if (id === 'lilmonsta') continue;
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
    warnings.push(`Minions in bag: selected ${selM}, expected ${minM === maxM ? minM : `${minM}–${maxM}`}.`);
  }
  if (selD < minD || selD > maxD) {
    warnings.push(`Demons in bag: selected ${selD}, expected ${minD === maxD ? minD : `${minD}–${maxD}`}.`);
  }
  if (noEvil && (selM + selD > 0)) {
    warnings.push('Atheist in play: Evil characters should be 0.');
  }

  return {
    nonTravellerCount: N,
    expected: { minO, maxO, minM, maxM, inPlayMinions, minD, maxD, arbitraryO, noEvil, lilMonstaActive },
    selected: { townsfolk: selT, outsider: selO, minion: selM, demon: selD, total },
    warnings
  };
}

export function generateRandomBag(state) {
  const N = state.seats.filter((s) => !s.isTraveller).length;
  const pinned = new Set(state.bagConfig?.pinnedIds || []);
  const lilMonstaActive = Boolean(state.bagConfig?.lilMonstaActive);
  const allowPopeDupes = isLoricActive(state, 'pope');
  const byTeam = { townsfolk: [], outsider: [], minion: [], demon: [] };

  for (const id of state.script.charIds) {
    if (id === 'lilmonsta') continue;
    const def = getCharDef(state.script, id);
    if (def && byTeam[def.team]) byTeam[def.team].push(id);
  }

  const pick = (arr, excludeSet, allowDupes = false) => {
    const pool = allowDupes ? arr : arr.filter((id) => !excludeSet.has(id));
    if (pool.length === 0) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  };

  const counts = {};
  const chosen = new Set();
  for (const pid of pinned) {
    if (pid === 'lilmonsta') continue;
    counts[pid] = (counts[pid] || 0) + 1;
    chosen.add(pid);
  }

  const base = getBaseDistribution(N);
  let targetD = (lilMonstaActive || state.bagConfig?.alchemistMinionId === 'summoner') ? 0 : base.demon;
  let targetM = lilMonstaActive ? base.minion + 1 : base.minion;
  let targetO = base.outsider;

  const currentD = [...chosen].filter((id) => getCharDef(state.script, id)?.team === 'demon').length;
  if (!lilMonstaActive && !chosen.has('atheist') && !chosen.has('summoner') && state.bagConfig?.alchemistMinionId !== 'summoner' && currentD < targetD) {
    const d = pick(byTeam.demon, chosen);
    if (d) { counts[d] = 1; chosen.add(d); }
  }

  if (chosen.has('summoner')) { targetD = 0; }
  if (chosen.has('kazali') || chosen.has('lordoftyphon')) { targetM = 0; }
  if (chosen.has('atheist')) { targetD = 0; targetM = 0; }
  if (chosen.has('legion')) {
    targetM = 0;
    counts.legion = Math.max(Math.ceil(N * 0.55), N - 3);
  }

  while ([...chosen].filter((id) => getCharDef(state.script, id)?.team === 'minion').length < targetM) {
    const m = pick(byTeam.minion, chosen);
    if (!m) break;
    counts[m] = 1;
    chosen.add(m);
  }

  if (chosen.has('baron')) targetO += 2;
  if (chosen.has('fanggu')) targetO += 1;
  if (chosen.has('vigormortis')) targetO -= 1;
  if (chosen.has('godfather')) targetO += Math.random() < 0.5 ? -1 : 1;
  if (chosen.has('balloonist') && Math.random() < 0.5) targetO += 1;
  if (isFabledActive(state, 'sentinel')) targetO += [-1, 0, 1][Math.floor(Math.random() * 3)];
  targetO = Math.max(0, Math.min(N - targetM - (counts.legion || targetD), targetO));

  if (chosen.has('huntsman') && !chosen.has('damsel') && byTeam.outsider.includes('damsel')) {
    counts.damsel = 1; chosen.add('damsel');
  }
  if (chosen.has('choirboy') && !chosen.has('king') && byTeam.townsfolk.includes('king')) {
    counts.king = 1; chosen.add('king');
  }

  const allowGoodDups = allowPopeDupes || chosen.has('atheist');

  while (Object.entries(counts).filter(([id]) => getCharDef(state.script, id)?.team === 'outsider').reduce((a, [, q]) => a + q, 0) < targetO) {
    const o = pick(byTeam.outsider, chosen, allowGoodDups);
    if (!o) break;
    counts[o] = (counts[o] || 0) + 1;
    chosen.add(o);
  }

  const totalSoFar = () => Object.values(counts).reduce((a, b) => a + b, 0);

  const addTownsfolk = (t) => {
    if (!t) return;
    if (t === 'villageidiot' && !counts.villageidiot) {
      const remaining = N - totalSoFar();
      const copies = Math.min(remaining, [1, 2, 3][Math.floor(Math.random() * 3)]);
      counts.villageidiot = Math.max(1, copies);
      chosen.add('villageidiot');
    } else {
      counts[t] = (counts[t] || 0) + 1;
      chosen.add(t);
    }
  };

  if (counts.villageidiot && counts.villageidiot === 1 && !pinned.has('villageidiot') && totalSoFar() < N) {
    const extra = Math.min(N - totalSoFar(), Math.floor(Math.random() * 3));
    counts.villageidiot += extra;
  }

  let guard = 0;
  while (totalSoFar() < N && guard++ < 60) {
    const canDupTownsfolk = allowGoodDups || (byTeam.townsfolk.includes('villageidiot') && (counts.villageidiot || 0) > 0 && (counts.villageidiot || 0) < 3);
    let pool = byTeam.townsfolk.filter((id) => {
      if (id === 'villageidiot') return (counts.villageidiot || 0) < (allowGoodDups ? 99 : 3);
      return allowGoodDups || !chosen.has(id);
    });
    if (pool.length === 0 && canDupTownsfolk && (counts.villageidiot || 0) < 3) {
      pool = ['villageidiot'];
    }
    const t = pool[Math.floor(Math.random() * pool.length)];
    if (!t) break;
    addTownsfolk(t);
  }

  return counts;
}

export function buildVirtualBagTokens(state) {
  const counts = state.bagConfig?.counts || {};
  const nonTravSeats = state.seats.filter((s) => !s.isTraveller);
  const scriptChars = state.script?.charIds || [];

  const tokens = [];
  const drunkQueue = [...(state.bagConfig?.drunkPerceivedIds || [])];
  const usedPerceived = new Set();

  const pickUnusedTownsfolk = () => {
    const unused = scriptChars.find(
      (c) => getCharDef(state.script, c)?.team === 'townsfolk' && !(counts[c] > 0) && !usedPerceived.has(c)
    );
    if (unused) return unused;
    return (
      scriptChars.find((c) => getCharDef(state.script, c)?.team === 'townsfolk') ||
      scriptChars.find((c) => getCharDef(state.script, c)?.team === 'outsider') ||
      scriptChars[0] ||
      'washerwoman'
    );
  };

  for (const [id, qty] of Object.entries(counts)) {
    if (id === 'lilmonsta') continue;
    for (let i = 0; i < qty; i++) {
      if (id === 'drunk') {
        const fakeTf = drunkQueue.shift() || pickUnusedTownsfolk();
        usedPerceived.add(fakeTf);
        tokens.push({ trueId: 'drunk', perceivedId: fakeTf, alignment: 'good' });
      } else if (id === 'lunatic') {
        const fakeDemon =
          state.bagConfig?.lunaticDemonId ||
          scriptChars.find((c) => getCharDef(state.script, c)?.team === 'demon') ||
          scriptChars[0] ||
          'imp';
        tokens.push({ trueId: 'lunatic', perceivedId: fakeDemon, alignment: 'good' });
      } else if (id === 'marionette') {
        const fakeGood = state.bagConfig?.marionettePerceivedId || pickUnusedTownsfolk();
        usedPerceived.add(fakeGood);
        tokens.push({ trueId: 'marionette', perceivedId: fakeGood, alignment: 'evil' });
      } else {
        const def = getCharDef(state.script, id);
        const align = def?.team === 'minion' || def?.team === 'demon' ? 'evil' : 'good';
        tokens.push({ trueId: id, perceivedId: id, alignment: align });
      }
    }
  }

  // Bounty Hunter setup rule: 1 Townsfolk starts Evil (unless Kazali handles Minion picks first, or Spirit of Ivory blocks)
  if ((counts.bountyhunter || 0) > 0 && !(counts.kazali > 0) && !isFabledActive(state, 'spiritofivory')) {
    const tfIndices = tokens
      .map((t, idx) => (getCharDef(state.script, t.trueId)?.team === 'townsfolk' && t.alignment === 'good' ? idx : -1))
      .filter((i) => i >= 0);
    if (tfIndices.length > 0) {
      const pickIdx = tfIndices[Math.floor(Math.random() * tfIndices.length)];
      tokens[pickIdx].alignment = 'evil';
      tokens[pickIdx].bountyHunterEvil = true;
    }
  }

  for (let i = tokens.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [tokens[i], tokens[j]] = [tokens[j], tokens[i]];
  }

  const bagTokens = tokens.map((t, idx) => ({ ...t, dotId: idx }));

  // Precompute valid seatAssignments preview / fallback check (for tests & Marionette adjacency)
  const preview = [...tokens];
  const marioIdx = preview.findIndex((t) => t.trueId === 'marionette');
  const demonIdx = preview.findIndex((t) => getCharDef(state.script, t.trueId)?.team === 'demon');
  let needsMinionSwapFallback = false;

  if (marioIdx >= 0 && demonIdx >= 0 && nonTravSeats.length >= 3) {
    const n = nonTravSeats.length;
    const cw = (demonIdx + 1) % n;
    const ccw = (demonIdx - 1 + n) % n;
    const isGoodTok = (t) => t && t.alignment === 'good';
    if (isGoodTok(preview[cw])) {
      [preview[marioIdx], preview[cw]] = [preview[cw], preview[marioIdx]];
    } else if (isGoodTok(preview[ccw])) {
      [preview[marioIdx], preview[ccw]] = [preview[ccw], preview[marioIdx]];
    } else {
      needsMinionSwapFallback = true;
    }
  }

  const seatAssignments = {};
  nonTravSeats.forEach((s, idx) => {
    if (preview[idx]) seatAssignments[s.seatIndex] = preview[idx];
  });

  return { nonTravSeats, bagTokens, seatAssignments, needsMinionSwapFallback };
}

export function getValidDemonBluffs(state) {
  const allowDupes = isLoricActive(state, 'pope');
  const inPlayTrue = new Set(state.seats.map((s) => s.trueCharacterId).filter(Boolean));
  return (state.script?.charIds || []).filter((id) => {
    const def = getCharDef(state.script, id);
    if (!def) return false;
    if (def.team !== 'townsfolk' && def.team !== 'outsider') return false;
    if (!allowDupes && inPlayTrue.has(id)) return false;
    return true;
  });
}