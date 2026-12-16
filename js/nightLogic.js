import { getCharDef } from './scriptLoader.js';
import { getCanonicalWeight } from './data/nightsheet.js';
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
  getAliveNeighbors,
  getRegistersAliveTotal
} from './engine.js';

export function getSlotHolders(state, slotId) {
  const holders = [];
  for (const seat of state.seats) {
    if (seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette' || seat.trueCharacterId === 'lunatic') {
      if (seat.perceivedCharacterId === slotId) {
        holders.push({ seat, isSimulated: true });
      }
      continue;
    }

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
  if (slotId === 'poppygrower') return true;
  if (!isFirstNight) {
    if (slotId === 'undertaker' && (ns.executedAndDiedToday || []).length === 0) return true;
    if (slotId === 'godfather' && !ns.outsiderDiedToday) return true;
    if (slotId === 'zombuul' && ns.diedToday) return true;
    if (slotId === 'scarletwoman' && state.seats.filter((s) => !s.isTraveller && isActuallyAlive(s)).length < 5) return true;
    if (slotId === 'witch' && getRegistersAliveTotal(state).length <= 3) return true;
    if (slotId === 'king') {
      const deadCount = state.seats.filter((s) => !registersAsAlive(s)).length;
      const aliveCount = state.seats.filter((s) => registersAsAlive(s)).length;
      const levOrRiot = state.seats.some((s) => (s.trueCharacterId === 'leviathan' || s.trueCharacterId === 'riot') && isActuallyAlive(s));
      if (!(deadCount >= aliveCount || (levOrRiot && deadCount >= 1))) return true;
    }
    if (['sweetheart', 'barber', 'hatter', 'plaguedoctor', 'moonchild'].includes(slotId)) {
      const pending = state.seats.some((s) => s.pendingNightDeathTrigger && (s.pendingTriggerAbilities || [s.trueCharacterId]).includes(slotId));
      if (!pending) return true;
    }
    if (['ravenkeeper', 'sage', 'farmer', 'banshee'].includes(slotId)) {
      const levOrRiot = state.seats.some((s) => (s.trueCharacterId === 'leviathan' || s.trueCharacterId === 'riot') && isActuallyAlive(s));
      const diedTonight = state.seats.some((s) => s.pendingNightDeathTrigger && (s.pendingTriggerAbilities || [s.trueCharacterId]).includes(slotId));
      if (!levOrRiot && !diedTonight) return true;
    }
    if (slotId === 'choirboy' && !ns.kingKilledByDemonTonight) return true;
    if (slotId === 'bountyhunter' && !ns.bountyHunterKnownDied) {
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

  // Dynamically insert any active Fabled, Loric, or out-of-script ("All Characters") roles into night order
  const dynamicExtraIds = new Set([...(state.fabledIds || []), ...(state.loricIds || [])]);
  for (const s of state.seats) {
    if (s.trueCharacterId && s.trueCharacterId !== 'unknown') dynamicExtraIds.add(s.trueCharacterId);
    if (s.perceivedCharacterId && s.perceivedCharacterId !== 'unknown') dynamicExtraIds.add(s.perceivedCharacterId);
    for (const g of s.gainedAbilityIds || []) dynamicExtraIds.add(g);
    if (s.boffinGrantedAbilityId) dynamicExtraIds.add(s.boffinGrantedAbilityId);
  }
  for (const id of dynamicExtraIds) {
    if (order.includes(id)) continue;
    const w = getCanonicalWeight(id, isFirst);
    if (w === null) continue;
    let insertAt = order.length;
    for (let i = 0; i < order.length; i++) {
      const ow = getCanonicalWeight(order[i], isFirst);
      if (ow !== null && ow > w) {
        insertAt = i;
        break;
      }
    }
    order.splice(insertAt, 0, id);
  }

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
      if (!isFirst && state.nightState.poppyGrowerDiedPendingEvilInfo && !atheistOn && !torOn && (!isTeensy || toymakerOn)) {
        queue.push({ type: 'minioninfo', slotId: 'minioninfo', title: 'Poppy Grower Died — Minion Info', reminderText: 'Minions (excluding Marionette) wake to learn each other & Demon.', wraithAlert: wraithActive });
        queue.push({ type: 'demoninfo', slotId: 'demoninfo', title: 'Poppy Grower Died — Demon Info', reminderText: 'Demon wakes to learn Minions.', wraithAlert: wraithActive });
      }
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

    if (def.team === 'fabled' && !isFabledActive(state, slotId)) continue;
    if (def.team === 'loric' && !isLoricActive(state, slotId)) continue;
    if (def.team === 'fabled' || def.team === 'loric') {
      const rTxt = isFirst ? def.firstNightReminder : def.otherNightReminder;
      if (rTxt) queue.push({ type: 'fabled', slotId, title: def.name, reminderText: rTxt });
      continue;
    }

    const holders = getSlotHolders(state, slotId);
    const activeHolders = holders.filter(({ seat, isSimulated }) => {
      if (isUnawareEvil(seat) && !isSimulated) return false;
      if (slotId === 'poppygrower' || slotId === 'scarletwoman') return false;
      if (slotId === 'godfather') {
        return (isFirst || Boolean(state.nightState.outsiderDiedToday)) && (isActuallyAlive(seat) || (seat.reminders || []).some((r) => r.text === 'Has Ability'));
      }
      if (slotId === 'undertaker') {
        return !isFirst && (state.nightState.executedAndDiedToday || []).length > 0 && (isActuallyAlive(seat) || (seat.reminders || []).some((r) => r.text === 'Has Ability'));
      }
      if (slotId === 'zombuul') {
        return !isFirst && !state.nightState.diedToday && isActuallyAlive(seat);
      }
      if (slotId === 'juggler') {
        return state.nightNumber === 2 && (isActuallyAlive(seat) || (seat.reminders || []).some((r) => r.text === 'Has Ability'));
      }
      if (isSimulated) return isActuallyAlive(seat);
      if (['sweetheart', 'barber', 'hatter', 'plaguedoctor', 'moonchild', 'ravenkeeper', 'sage', 'farmer', 'banshee'].includes(slotId)) {
        return seat.pendingNightDeathTrigger && (seat.pendingTriggerAbilities || [seat.trueCharacterId]).includes(slotId);
      }
      if (slotId === 'choirboy') {
        return isActuallyAlive(seat) && Boolean(state.nightState.kingKilledByDemonTonight);
      }
      if (slotId === 'king') {
        const deadCount = state.seats.filter((s) => !registersAsAlive(s)).length;
        const aliveCount = state.seats.filter((s) => registersAsAlive(s)).length;
        const levOrRiot = state.seats.some((s) => (s.trueCharacterId === 'leviathan' || s.trueCharacterId === 'riot') && isActuallyAlive(s));
        return isActuallyAlive(seat) && (deadCount >= aliveCount || (levOrRiot && deadCount >= 1));
      }
      if (slotId === 'witch') {
        return isActuallyAlive(seat) && getRegistersAliveTotal(state).length > 3;
      }
      if (slotId === 'bountyhunter') {
        if (!isActuallyAlive(seat)) return false;
        return isFirst || Boolean(state.nightState.bountyHunterKnownDied);
      }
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

export function computeInfoOptions(state, seat, roleId, pickedSeats = []) {
  const trueDef = getCharDef(state.script, seat.trueCharacterId);
  const isTrueTownsfolk = trueDef?.team === 'townsfolk';
  const droisoned = isDroisoned(state, seat) || seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette';
  const baristaSober = (seat.reminders || []).some((r) => r.text === 'Sober & Healthy');
  const vortoxActive = state.seats.some((s) => s.trueCharacterId === 'vortox' && isActuallyAlive(s) && hasAbility(state, s)) && !baristaSober;

  const vortoxMustBeFalse = vortoxActive && isTrueTownsfolk;
  const unrestricted = droisoned || vortoxMustBeFalse;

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

  if (roleId === 'chef') return makeNumericResult(computeChefPairs(state), 0, Math.max(1, state.seats.length - 1));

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

  if (roleId === 'clockmaker') return makeNumericResult(computeClockmakerDistances(state), 1, Math.max(1, Math.floor(state.seats.length / 2)));

  if (roleId === 'oracle') {
    const deadSeats = state.seats.filter((s) => !registersAsAlive(s));
    return makeNumericResult(computeSumOfAlignments(state, deadSeats, 'evil'), 0, Math.max(0, deadSeats.length));
  }

  if (roleId === 'chambermaid') return makeNumericResult([pickedSeats.filter((p) => p.wokeDueToOwnAbility).length], 0, 2);

  if (roleId === 'mathematician') {
    const abnormalCount = state.seats.filter((s) => s.seatIndex !== seat.seatIndex && s.malfunctionedTonight).length;
    return makeNumericResult([abnormalCount], 0, Math.max(0, state.seats.length - 1));
  }

  if (roleId === 'juggler') {
    const guesses = state.dayState.jugglerGuesses || [];
    let minC = 0, maxC = 0;
    for (const g of guesses) {
      const target = state.seats[g.seatIndex];
      if (!target) continue;
      const regs = getPossibleRegistrations(state, target);
      const exact = target.trueCharacterId === g.charId;
      const misreg = regs.misregisteredTeams.has(getCharDef(state.script, g.charId)?.team);
      if (exact) { minC++; maxC++; }
      else if (misreg) { maxC++; }
    }
    const vals = [];
    for (let x = minC; x <= maxC; x++) vals.push(x);
    return makeNumericResult(vals, 0, Math.min(5, Math.max(0, guesses.length)));
  }

  if (['flowergirl', 'towncrier', 'fortuneteller', 'seamstress', 'villageidiot'].includes(roleId)) {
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
    } else if (roleId === 'villageidiot' && pickedSeats.length === 1) {
      const regs = getPossibleRegistrations(state, pickedSeats[0]);
      trueSet = new Set();
      if (regs.alignments.has('good')) trueSet.add('Good');
      if (regs.alignments.has('evil')) trueSet.add('Evil');
      const opts = ['Good', 'Evil'].map((v) => ({
        value: v,
        label: vortoxMustBeFalse && trueSet.has(v) ? `${v} (TRUE — Forbidden by Vortox)` : v,
        isTrue: trueSet.has(v),
        forbidden: vortoxMustBeFalse && trueSet.has(v)
      }));
      return { kind: 'alignment', options: unrestricted ? opts : opts.filter((o) => o.isTrue), vortoxMustBeFalse, droisoned, allowOverride: true };
    }

    const options = ['Yes', 'No'].map((v) => ({
      value: v,
      label: vortoxMustBeFalse && trueSet.has(v) ? `${v} (TRUE — Forbidden by Vortox)` : v,
      isTrue: trueSet.has(v),
      forbidden: vortoxMustBeFalse && trueSet.has(v)
    }));
    return { kind: 'yesno', options: unrestricted ? options : options.filter((o) => o.isTrue), vortoxMustBeFalse, droisoned, allowOverride: true };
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

  const validRoleTeams = roleId === 'washerwoman'
    ? new Set(['townsfolk'])
    : roleId === 'librarian'
    ? new Set(['outsider'])
    : roleId === 'investigator'
    ? new Set(['minion'])
    : null;

  const validSeatHints = {};
  if (roleId === 'steward') {
    for (const s of state.seats) validSeatHints[s.seatIndex] = getPossibleRegistrations(state, s).alignments.has('good');
  } else if (roleId === 'bountyhunter') {
    for (const s of state.seats) validSeatHints[s.seatIndex] = getPossibleRegistrations(state, s).alignments.has('evil');
  } else if (roleId === 'knight') {
    for (const s of state.seats) validSeatHints[s.seatIndex] = !getPossibleRegistrations(state, s).teams.has('demon');
  } else if (roleId === 'balloonist') {
    for (const s of state.seats) {
      const t = getCharDef(state.script, s.trueCharacterId)?.team;
      validSeatHints[s.seatIndex] = !seat.balloonistLastType || t !== seat.balloonistLastType;
    }
  }

  const scriptRoleOptions = (state.script?.charIds || [])
    .filter((cid) => !validRoleTeams || validRoleTeams.has(getCharDef(state.script, cid)?.team))
    .map((cid) => {
      const cdef = getCharDef(state.script, cid);
      const reason = bluffReasonMap.get(cid) || accusedReasonMap.get(cid) || null;
      let isTrue = false;
      if (pickedSeats.length >= 1) {
        isTrue = pickedSeats.some((t) => {
          const regs = getPossibleRegistrations(state, t);
          if (t.trueCharacterId === cid) return true;
          if (t.trueCharacterId === 'hermit' && cdef?.team === 'outsider' && roleId === 'librarian') return true;
          if (regs.misregisteredTeams.has(cdef?.team)) return true;
          return false;
        });
      } else if (roleId === 'undertaker') {
        isTrue = (state.nightState.executedAndDiedToday || []).some((idx) => state.seats[idx]?.trueCharacterId === cid);
      } else if (validRoleTeams) {
        isTrue = state.seats.some((t) => {
          const regs = getPossibleRegistrations(state, t);
          return t.trueCharacterId === cid || (t.trueCharacterId === 'hermit' && cdef?.team === 'outsider') || regs.misregisteredTeams.has(cdef?.team);
        });
      }
      return {
        value: cid,
        label: `${cdef?.name || cid}${isTrue ? ' ★' : ''}${reason ? ` (${reason})` : ''}`,
        team: cdef?.team,
        isTrue,
        recommendedReason: !isTrue ? reason : null
      };
    });

  if (roleId === 'librarian') {
    const zeroOutsiders = !state.seats.some((s) => getPossibleRegistrations(state, s).teams.has('outsider'));
    if (unrestricted || zeroOutsiders) {
      scriptRoleOptions.unshift({
        value: 'zero_outsiders',
        label: zeroOutsiders && vortoxMustBeFalse ? '0 Outsiders (TRUE — Forbidden by Vortox)' : '0 Outsiders',
        team: 'outsider',
        isTrue: zeroOutsiders,
        forbidden: zeroOutsiders && vortoxMustBeFalse
      });
    }
  }

  return {
    kind: 'role_or_multi',
    roleOptions: scriptRoleOptions,
    validSeatHints,
    vortoxMustBeFalse,
    droisoned,
    allowOverride: true
  };
}

function computeChefPairs(state) {
  const n = state.seats.length;
  const results = new Set();
  const perSeatRegs = state.seats.map((s) => getPossibleRegistrations(state, s));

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
      if (!regs.alignments.has(targetAlign) || regs.alignments.size > 1) next.add(cur);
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