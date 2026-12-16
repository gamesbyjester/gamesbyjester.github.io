import { getCharDef } from './scriptLoader.js';
import {
  isActuallyAlive,
  registersAsAlive,
  hasAbility,
  isDroisoned,
  isUnawareEvil,
  isDemonSeat,
  hasJinx,
  isFabledActive,
  isLoricActive,
  getSeatAbilities,
  getPossibleRegistrations,
  getAliveNeighbors
} from './engine.js';

// Returns ALL seats that hold or simulate slotId tonight (multi-holder safe!)
export function getSlotHolders(state, slotId) {
  const holders = [];
  for (const seat of state.seats) {
    // Drunk / Marionette / Lunatic wake at their PERCEIVED character slot!
    if (seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette' || seat.trueCharacterId === 'lunatic') {
      if (seat.perceivedCharacterId === slotId) {
        holders.push({ seat, isSimulated: true });
      }
      continue;
    }

    // Hermit with Drunk acts at perceived character AND still holds other Outsiders
    if (seat.trueCharacterId === 'hermit' && getSeatAbilities(state, seat).includes('drunk')) {
      if (seat.perceivedCharacterId === slotId) {
        holders.push({ seat, isSimulated: true });
        continue;
      }
    }

    const abilities = getSeatAbilities(state, seat);
    if (abilities.includes(slotId)) {
      holders.push({ seat, isSimulated: false });
    }
  }
  return holders;
}

export function isLogicallyImpossiblePad(state, slotId, isFirstNight) {
  const ns = state.nightState;
  if (!isFirstNight) {
    if (slotId === 'undertaker' && (ns.executedAndDiedToday || []).length === 0) return true;
    if (slotId === 'godfather' && !ns.outsiderDiedToday) return true;
    if (slotId === 'zombuul' && ns.diedToday) return true;
    if (slotId === 'poppygrower' && !ns.poppyGrowerDiedPendingEvilInfo) return true;
    if (slotId === 'scarletwoman' && state.seats.filter((s) => !s.isTraveller && isActuallyAlive(s)).length < 5) return true;
    if (['sweetheart', 'barber', 'hatter', 'plaguedoctor', 'moonchild'].includes(slotId)) {
      const pending = state.seats.some((s) => s.trueCharacterId === slotId && s.pendingNightDeathTrigger);
      if (!pending) return true;
    }
    if (['ravenkeeper', 'sage', 'farmer', 'banshee'].includes(slotId)) {
      const levOrRiot = state.seats.some((s) => (s.trueCharacterId === 'leviathan' || s.trueCharacterId === 'riot') && isActuallyAlive(s));
      const diedTonight = state.seats.some((s) => s.trueCharacterId === slotId && s.pendingNightDeathTrigger);
      if (!levOrRiot && !diedTonight) return true;
    }
    if (slotId === 'choirboy') {
      const kingDied = state.seats.some((s) => s.trueCharacterId === 'king' && s.pendingNightDeathTrigger);
      if (!kingDied) return true;
    }
    if (slotId === 'bountyhunter') {
      const known = state.seats.find((s) => (s.reminders || []).some((r) => r.text === 'Known'));
      if (known && isActuallyAlive(known)) return true;
    }
    if (slotId === 'juggler' && state.nightNumber !== 2) return true;
  }
  return false;
}

export function buildNightQueue(state) {
  const isFirst = state.nightNumber === 1;
  const order = [...(isFirst ? state.script.firstNightOrder : state.script.otherNightOrder)];
  const queue = [];
  const wraithActive = state.seats.some((s) => s.trueCharacterId === 'wraith' && isActuallyAlive(s) && hasAbility(state, s));

  // Merge custom Night timing overrides (Amnesiac / Wizard / Homebrew)
  const customEntries = Object.entries(state.customNightConfig || {});
  for (const [cid, cfg] of customEntries) {
    if (cfg.wakeMode === 'never') {
      const idx = order.indexOf(cid);
      if (idx >= 0) order.splice(idx, 1);
    } else if (
      (cfg.wakeMode === 'all') ||
      (cfg.wakeMode === 'first' && isFirst) ||
      (cfg.wakeMode === 'other' && !isFirst)
    ) {
      if (!order.includes(cid)) {
        const targetPos = isFirst ? (cfg.firstPos ?? order.length - 1) : (cfg.otherPos ?? order.length - 1);
        order.splice(Math.max(1, Math.min(order.length - 1, targetPos)), 0, cid);
      }
    }
  }

  const isTeensy = state.seats.filter((s) => !s.isTraveller).length <= 6;
  const toymakerOn = isFabledActive(state, 'toymaker');
  const poppyGrowerOn = state.seats.some((s) => s.trueCharacterId === 'poppygrower' && isActuallyAlive(s) && hasAbility(state, s));
  const torOn = isLoricActive(state, 'tor');
  const atheistOn = state.seats.some((s) => s.trueCharacterId === 'atheist' && isActuallyAlive(s));

  for (const slotId of order) {
    if (slotId === 'dusk') {
      queue.push({ type: 'system', slotId: 'dusk', title: `Night ${state.nightNumber} — Dusk`, reminderText: 'All players close eyes.' });
      continue;
    }
    if (slotId === 'dawn') {
      queue.push({ type: 'system', slotId: 'dawn', title: `Night ${state.nightNumber} — Dawn`, reminderText: 'Resolve night deaths & wake the town.' });
      continue;
    }
    if (slotId === 'minioninfo') {
      if (isFirst && !atheistOn && !torOn && !poppyGrowerOn && (!isTeensy || toymakerOn)) {
        queue.push({ type: 'minioninfo', slotId: 'minioninfo', title: 'Minion Info', reminderText: 'Wake Minions (excluding Marionette) to learn each other & Demon (plus Magician/Damsel if applicable).', wraithAlert: wraithActive });
      }
      continue;
    }
    if (slotId === 'demoninfo') {
      if (isFirst && !atheistOn && !torOn && !poppyGrowerOn && (!isTeensy || toymakerOn)) {
        queue.push({ type: 'demoninfo', slotId: 'demoninfo', title: 'Demon Info', reminderText: 'Wake Demon to learn Minions, Magician, King, & 3 Bluffs.', wraithAlert: wraithActive });
      }
      continue;
    }

    const def = getCharDef(state.script, slotId);
    if (!def) continue;

    // Check Fabled/Loric activation
    if (def.team === 'fabled' && !isFabledActive(state, slotId)) continue;
    if (def.team === 'loric' && !isLoricActive(state, slotId)) continue;
    if (def.team === 'fabled' || def.team === 'loric') {
      const rTxt = isFirst ? def.firstNightReminder : def.otherNightReminder;
      if (rTxt) queue.push({ type: 'fabled', slotId, title: def.name, reminderText: rTxt });
      continue;
    }

    const holders = getSlotHolders(state, slotId);
    const activeHolders = holders.filter(({ seat, isSimulated }) => {
      if (isSimulated) return isActuallyAlive(seat);
      if (['sweetheart', 'barber', 'hatter', 'plaguedoctor', 'moonchild', 'ravenkeeper', 'sage', 'farmer', 'banshee', 'choirboy'].includes(slotId)) {
        return seat.pendingNightDeathTrigger || (slotId === 'banshee' && seat.pendingNightDeathTrigger);
      }
      if (slotId === 'scarletwoman') return false; // triggers passively on Demon death
      return isActuallyAlive(seat) || (seat.reminders || []).some((r) => r.text === 'Has Ability');
    });

    if (activeHolders.length === 0) {
      if (!isLogicallyImpossiblePad(state, slotId, isFirst)) {
        queue.push({
          type: 'pad',
          slotId,
          title: `Leave some time for ${def.name}`,
          reminderText: 'Pause briefly so players cannot meta whether this character is in play.'
        });
      }
      continue;
    }

    for (const { seat, isSimulated } of activeHolders) {
      const cNote = state.customNightConfig?.[slotId]?.notes || '';
      const rText = (isFirst ? def.firstNightReminder : def.otherNightReminder) || cNote || def.ability;
      const isEvil = seat.alignment === 'evil';
      const baristasTwice = (seat.reminders || []).some((r) => r.text === 'Acts Twice');

      const step = {
        type: 'wake',
        slotId,
        seatIndex: seat.seatIndex,
        isSimulated,
        title: `Wake the ${def.name}, ${seat.name}`,
        reminderText: rText,
        customNotes: cNote,
        wraithAlert: wraithActive && isEvil && seat.trueCharacterId !== 'wraith' && !isUnawareEvil(seat),
        baristasTwice
      };
      queue.push(step);
      if (baristasTwice) {
        queue.push({ ...step, title: `${step.title} (Barista: 2nd Action!)` });
      }
    }
  }

  return queue;
}

// ---------- Automated Info Solver (Blue True / Green Recommended / Vortox Rule) ----------
export function computeInfoOptions(state, seat, roleId, pickedSeats = []) {
  const def = getCharDef(state.script, roleId);
  const trueDef = getCharDef(state.script, seat.trueCharacterId);
  const isTrueTownsfolk = trueDef?.team === 'townsfolk';
  const droisoned = isDroisoned(state, seat) || seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette';
  const vortoxActive = state.seats.some((s) => s.trueCharacterId === 'vortox' && isActuallyAlive(s) && hasAbility(state, s)) &&
    !(seat.reminders || []).some((r) => r.text === 'Sober & Healthy'); // Barista Mode 1 overrides Vortox!

  // Vortox forces ALL true Townsfolk (even poisoned/drunk Townsfolk!) to get false info; Drunk/Marionette are exempt!
  const vortoxMustBeFalse = vortoxActive && isTrueTownsfolk;
  const unrestricted = droisoned || vortoxMustBeFalse;

  // Gather bluff & accusation recommendations
  const bluffReasonMap = new Map();
  const accusedReasonMap = new Map();
  for (const s of state.seats) {
    for (const b of s.bluffs || []) {
      bluffReasonMap.set(b, `${s.name} bluffing as ${getCharDef(state.script, b)?.name || b}`);
    }
    for (const a of s.accusedOf || []) {
      accusedReasonMap.set(a, `${s.name} accused of ${getCharDef(state.script, a)?.name || a}`);
    }
  }

  // Compute exact numeric true sets for numeric roles
  const makeNumericResult = (trueVals, minV, maxV) => {
    const trueSet = new Set(trueVals);
    const options = [];
    for (let v = minV; v <= maxV; v++) {
      const isTrue = trueSet.has(v);
      if (!unrestricted && !isTrue) continue;
      if (vortoxMustBeFalse && isTrue) {
        options.push({ value: String(v), label: `${v} (TRUE — Forbidden by Vortox)`, isTrue: true, forbidden: true });
      } else {
        options.push({ value: String(v), label: `${v}`, isTrue, recommendedReason: !isTrue && unrestricted ? 'False option' : null });
      }
    }
    return { kind: 'number', options, vortoxMustBeFalse, droisoned, allowOverride: true };
  };

  if (roleId === 'chef') {
    const trueVals = computeChefPairs(state);
    return makeNumericResult(trueVals, 0, Math.max(1, state.seats.length - 1));
  }

  if (roleId === 'empath') {
    const neighbors = getAliveNeighbors(state, seat.seatIndex);
    const vals = new Set([0]);
    for (const n of neighbors) {
      const regs = getPossibleRegistrations(state, n);
      const next = new Set();
      for (const base of vals) {
        if (regs.alignments.has('good')) next.add(base);
        if (regs.alignments.has('evil')) next.add(base + 1);
      }
      vals.clear();
      next.forEach((x) => vals.add(x));
    }
    return makeNumericResult(Array.from(vals), 0, 2);
  }

  if (roleId === 'clockmaker') {
    const vals = computeClockmakerDistances(state);
    return makeNumericResult(vals, 1, Math.max(1, Math.floor(state.seats.length / 2)));
  }

  if (roleId === 'oracle') {
    const deadSeats = state.seats.filter((s) => !registersAsAlive(s));
    const vals = computeSumOfAlignments(state, deadSeats, 'evil');
    return makeNumericResult(vals, 0, Math.max(0, deadSeats.length));
  }

  if (roleId === 'chambermaid') {
    const vals = [pickedSeats.filter((p) => p.wokeDueToOwnAbility).length];
    return makeNumericResult(vals, 0, 2);
  }

  if (roleId === 'mathematician') {
    const abnormalCount = state.seats.filter((s) => s.seatIndex !== seat.seatIndex && s.malfunctionedTonight).length;
    return makeNumericResult([abnormalCount], 0, Math.max(0, state.seats.length - 1));
  }

  if (roleId === 'flowergirl' || roleId === 'towncrier' || roleId === 'fortuneteller' || roleId === 'seamstress') {
    let trueSet = new Set(['Yes', 'No']);
    if (roleId === 'fortuneteller' && pickedSeats.length === 2) {
      trueSet = computeFortuneTellerTruth(state, pickedSeats);
    } else if (roleId === 'seamstress' && pickedSeats.length === 2) {
      trueSet = computeSeamstressTruth(state, pickedSeats);
    } else if (roleId === 'flowergirl') {
      const voted = state.dayState.nominationsToday.some((n) => n.demonVoted);
      trueSet = new Set([voted ? 'Yes' : 'No']);
    } else if (roleId === 'towncrier') {
      const nommed = state.dayState.nominationsToday.some((n) => n.minionNominated);
      trueSet = new Set([nommed ? 'Yes' : 'No']);
    }
    const options = ['Yes', 'No'].map((v) => ({
      value: v,
      label: vortoxMustBeFalse && trueSet.has(v) ? `${v} (TRUE — Forbidden by Vortox)` : v,
      isTrue: trueSet.has(v),
      forbidden: vortoxMustBeFalse && trueSet.has(v)
    }));
    return {
      kind: 'yesno',
      options: unrestricted ? options : options.filter((o) => o.isTrue),
      vortoxMustBeFalse,
      droisoned,
      allowOverride: true
    };
  }

  if (roleId === 'shugenja') {
    const dirs = computeShugenjaDirections(state, seat);
    const options = ['Clockwise', 'Anti-Clockwise'].map((d) => ({
      value: d,
      label: vortoxMustBeFalse && dirs.has(d) ? `${d} (TRUE — Forbidden by Vortox)` : d,
      isTrue: dirs.has(d),
      forbidden: vortoxMustBeFalse && dirs.has(d)
    }));
    return { kind: 'direction', options: unrestricted ? options : options.filter((o) => o.isTrue), vortoxMustBeFalse, droisoned, allowOverride: true };
  }

  if (roleId === 'general') {
    return {
      kind: 'general',
      options: [
        { value: 'Good', label: 'Good is winning (Thumbs Up)', isTrue: false },
        { value: 'Evil', label: 'Evil is winning (Thumbs Down)', isTrue: false },
        { value: 'Neither', label: 'Neither / Even (Thumb Sideways)', isTrue: false }
      ],
      vortoxMustBeFalse,
      droisoned,
      allowOverride: true
    };
  }

  // Multi-dropdown Character/Player pairing helpers (Washerwoman, Librarian, Investigator, Dreamer, Undertaker, Ravenkeeper, etc.)
  const scriptRoleOptions = (state.script?.charIds || []).map((cid) => {
    const cdef = getCharDef(state.script, cid);
    const reason = bluffReasonMap.get(cid) || accusedReasonMap.get(cid) || null;
    let isTrue = false;
    if (pickedSeats.length === 1) {
      const t = pickedSeats[0];
      const regs = getPossibleRegistrations(state, t);
      isTrue = t.trueCharacterId === cid || (regs.teams.has(cdef.team) && t.trueCharacterId !== cid);
    } else if (roleId === 'undertaker') {
      isTrue = (state.nightState.executedAndDiedToday || []).some((idx) => state.seats[idx]?.trueCharacterId === cid);
    }
    return {
      value: cid,
      label: `${cdef?.name || cid}${isTrue ? ' ★' : ''}${reason ? ` (${reason})` : ''}`,
      team: cdef?.team,
      isTrue,
      recommendedReason: !isTrue ? reason : null
    };
  });

  return {
    kind: 'role_or_multi',
    roleOptions: scriptRoleOptions,
    vortoxMustBeFalse,
    droisoned,
    allowOverride: true
  };
}

function computeChefPairs(state) {
  const n = state.seats.length;
  let results = new Set([0]);
  const perSeatRegs = state.seats.map((s) => getPossibleRegistrations(state, s));

  // Enumerate combinations if misregistration exists (typically 1-2 seats like Recluse/Spy)
  const combos = [];
  const buildCombos = (idx, curr) => {
    if (idx === n) {
      combos.push(curr);
      return;
    }
    const al = perSeatRegs[idx].alignments;
    if (al.has('good')) buildCombos(idx + 1, [...curr, 'good']);
    if (al.has('evil')) buildCombos(idx + 1, [...curr, 'evil']);
  };
  buildCombos(0, []);

  results.clear();
  for (const arr of combos) {
    let pairs = 0;
    for (let i = 0; i < n; i++) {
      if (arr[i] === 'evil' && arr[(i + 1) % n] === 'evil') pairs++;
    }
    results.add(pairs);
  }
  return Array.from(results);
}

function computeClockmakerDistances(state) {
  const n = state.seats.length;
  const demons = state.seats.filter((s) => getPossibleRegistrations(state, s, 'clockmaker').teams.has('demon'));
  const minions = state.seats.filter((s) => getPossibleRegistrations(state, s).teams.has('minion'));
  const vals = new Set();
  for (const d of demons) {
    for (const m of minions) {
      if (d.seatIndex === m.seatIndex) continue;
      const diff = Math.abs(d.seatIndex - m.seatIndex);
      vals.add(Math.min(diff, n - diff));
    }
  }
  return vals.size ? Array.from(vals) : [1];
}

function computeSumOfAlignments(state, seatList, targetAlign) {
  let set = new Set([0]);
  for (const s of seatList) {
    const regs = getPossibleRegistrations(state, s);
    const next = new Set();
    for (const cur of set) {
      if (regs.alignments.has(targetAlign)) next.add(cur + 1);
      if (regs.alignments.has(targetAlign === 'evil' ? 'good' : 'evil') || regs.alignments.size > 1) {
        if (!regs.alignments.has(targetAlign) || regs.alignments.size > 1) next.add(cur);
      }
    }
    set = next;
  }
  return Array.from(set);
}

function computeFortuneTellerTruth(state, pickedSeats) {
  const out = new Set();
  const anyPossibleYes = pickedSeats.some((s) => {
    const isRedHerring = (s.reminders || []).some((r) => r.text === 'Red Herring');
    const regs = getPossibleRegistrations(state, s);
    return isRedHerring || regs.teams.has('demon');
  });
  const anyDefiniteYes = pickedSeats.some((s) => {
    const isRedHerring = (s.reminders || []).some((r) => r.text === 'Red Herring');
    return isRedHerring || isDemonSeat(state, s);
  });
  if (anyPossibleYes) out.add('Yes');
  if (!anyDefiniteYes) out.add('No');
  return out;
}

function computeSeamstressTruth(state, [a, b]) {
  const rA = getPossibleRegistrations(state, a).alignments;
  const rB = getPossibleRegistrations(state, b).alignments;
  const out = new Set();
  for (const x of rA) {
    for (const y of rB) {
      out.add(x === y ? 'Yes' : 'No');
    }
  }
  return out;
}

function computeShugenjaDirections(state, seat) {
  const n = state.seats.length;
  let cwDist = Infinity;
  let ccwDist = Infinity;
  for (let d = 1; d < n; d++) {
    const cwSeat = state.seats[(seat.seatIndex + d) % n];
    const ccwSeat = state.seats[(seat.seatIndex - d + n * 2) % n];
    if (cwDist === Infinity && getPossibleRegistrations(state, cwSeat).alignments.has('evil')) cwDist = d;
    if (ccwDist === Infinity && getPossibleRegistrations(state, ccwSeat).alignments.has('evil')) ccwDist = d;
  }
  const out = new Set();
  if (cwDist <= ccwDist) out.add('Clockwise');
  if (ccwDist <= cwDist) out.add('Anti-Clockwise');
  return out;
}

// ---------- Spy / Widow Grim Builder (with Magician & Poppy Grower Jinxes) ----------
export function buildSpyGrimSnapshot(state, useFakeIfAvailable = false) {
  const pgActive = state.seats.some((s) => s.trueCharacterId === 'poppygrower' && isActuallyAlive(s) && hasAbility(state, s));
  if (pgActive) {
    return { blockedByPoppyGrower: true, seats: [] };
  }

  const baseSeats = useFakeIfAvailable && state.spyFakeGrim ? state.spyFakeGrim : state.seats;
  const stripDemonAndMagician = hasJinx(state, 'magician', 'spy') || hasJinx(state, 'magician', 'widow');

  const filtered = baseSeats.map((s) => {
    const copy = JSON.parse(JSON.stringify(s));
    if (stripDemonAndMagician && (isDemonSeat(state, s) || s.trueCharacterId === 'magician')) {
      copy.trueCharacterId = 'unknown';
      copy.perceivedCharacterId = 'unknown';
    }
    return copy;
  });

  return { blockedByPoppyGrower: false, seats: filtered };
}