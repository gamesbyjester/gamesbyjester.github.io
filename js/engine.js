import { getCharDef } from './scriptLoader.js';
import { getActiveScriptJinxes, jinxPairKey } from './data/jinxes.js';

// ---------- Life & Registration Checks (Zombuul Dual Flags) ----------
export function isActuallyAlive(seat) {
  return Boolean(seat && !seat.isDead);
}

export function registersAsAlive(seat) {
  return Boolean(seat && !seat.isDead && !seat.registersAsDead);
}

export function getAliveNonTravellers(state) {
  return state.seats.filter((s) => !s.isTraveller && isActuallyAlive(s));
}

export function getRegistersAliveTotal(state) {
  return state.seats.filter((s) => registersAsAlive(s));
}

export function isUnawareEvil(seat) {
  return Boolean(seat && seat.trueCharacterId === 'marionette');
}

export function hasJinx(state, idA, idB) {
  const key = jinxPairKey(idA, idB);
  return (state.script?.activeJinxes || []).some((j) => jinxPairKey(j.a, j.b) === key);
}

export function isFabledActive(state, id) {
  return (state.fabledIds || []).includes(id);
}

export function isLoricActive(state, id) {
  return (state.loricIds || []).includes(id);
}

// ---------- Effective Abilities (incl. Hermit & Gained Abilities) ----------
export function getScriptOutsidersExceptHermit(state) {
  return (state.script?.charIds || []).filter((id) => {
    if (id === 'hermit') return false;
    const def = getCharDef(state.script, id);
    return def?.team === 'outsider';
  });
}

export function getSeatAbilities(state, seat) {
  if (!seat) return [];
  const out = new Set();
  if (seat.trueCharacterId && seat.trueCharacterId !== 'unknown') {
    out.add(seat.trueCharacterId);
    if (seat.trueCharacterId === 'hermit') {
      for (const oid of getScriptOutsidersExceptHermit(state)) {
        out.add(oid);
      }
    }
  }
  for (const gid of seat.gainedAbilityIds || []) {
    out.add(gid);
  }
  if (seat.boffinGrantedAbilityId) {
    out.add(seat.boffinGrantedAbilityId);
  }
  return Array.from(out);
}

export function seatHasCharacterOrAbility(state, seat, abilityId) {
  return getSeatAbilities(state, seat).includes(abilityId);
}

// ---------- Droisoning Stack & Boffin Self-Droison Isolation ----------
const DEAD_ABILITY_CHARS = new Set(['recluse', 'spy', 'heretic', 'zombuul', 'sweetheart', 'barber', 'hatter', 'plaguedoctor', 'moonchild', 'ravenkeeper', 'sage', 'farmer', 'banshee', 'puzzlemaster', 'politician']);

export function isBaristaSober(seat) {
  return (seat.reminders || []).some((r) => r.text === 'Sober & Healthy');
}

export function isDroisoned(state, seat, { checkingBoffinBonus = false } = {}) {
  if (!seat) return false;
  if (isBaristaSober(seat)) return false;
  if (seat.trueCharacterId === 'beggar') return false; // Beggar is always sober & healthy
  if (seat.trueCharacterId === 'ogre' && !checkingBoffinBonus) {
    // Ogre alignment choice works even if droisoned
  }

  for (const src of seat.droisonSources || []) {
    if (src.boffinBonusOnly && !checkingBoffinBonus) continue;
    if (src.sourceSeatIndex != null && src.endsOnSourceLoss) {
      const owner = state.seats[src.sourceSeatIndex];
      if (!owner || owner.isDead) continue;
      // Avoid infinite recursion: check owner's raw droison excluding self-cycle
      if ((owner.droisonSources || []).some((s) => !s.boffinBonusOnly && s.sourceSeatIndex !== seat.seatIndex)) {
        continue;
      }
    }
    return true;
  }

  // Boffin granted ability is disabled if Boffin itself is dead/droisoned,
  // whereas Demon's own droison does NOT disable Boffin-granted ability!
  if (checkingBoffinBonus) {
    const boffinSeat = state.seats.find((s) => s.trueCharacterId === 'boffin');
    if (!boffinSeat || boffinSeat.isDead || isDroisoned(state, boffinSeat)) {
      return true;
    }
    return false;
  }

  return false;
}

export function hasAbility(state, seat, abilityId = null) {
  if (!seat) return false;
  if (seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette' || seat.trueCharacterId === 'lunatic') {
    // Hermit with Drunk keeps OTHER Outsider abilities!
    if (seat.trueCharacterId !== 'hermit') return false;
  }
  const hasVigormortisKeep = (seat.reminders || []).some((r) => r.text === 'Has Ability');
  const allowsDead =
    hasVigormortisKeep ||
    (abilityId && DEAD_ABILITY_CHARS.has(abilityId)) ||
    (!abilityId && DEAD_ABILITY_CHARS.has(seat.trueCharacterId));

  if (seat.isDead && !allowsDead) return false;

  // Check if Preacher silenced Minion
  if ((seat.reminders || []).some((r) => r.text === 'At A Sermon')) return false;

  const isBoffinBonus = Boolean(abilityId && seat.boffinGrantedAbilityId === abilityId && seat.trueCharacterId !== abilityId);
  if (isBoffinBonus) {
    return !isDroisoned(state, seat, { checkingBoffinBonus: true });
  }
  // If Demon is droisoned, Demon loses main Demon ability, while Boffin bonus stays active!
  return !isDroisoned(state, seat, { checkingBoffinBonus: false });
}

export function isDemonSeat(state, seat) {
  if (!seat) return false;
  const def = getCharDef(state.script, seat.trueCharacterId);
  if (def?.team === 'demon') return true;
  if ((seat.reminders || []).some((r) => r.text === 'Is The Demon')) return true;
  return false;
}

// ---------- Continuous Passive Auras ----------
export function recomputeAuras(state) {
  // 1. Dynamic Philosopher drunkenness (catches roles created later by Pit-Hag!)
  const phils = state.seats.filter((s) => s.trueCharacterId === 'philosopher' && s.gainedAbilityIds?.length > 0 && hasAbility(state, s));
  for (const seat of state.seats) {
    seat.droisonSources = (seat.droisonSources || []).filter((d) => d.sourceChar !== 'philosopher');
  }
  for (const phil of phils) {
    const chosenId = phil.gainedAbilityIds[0];
    for (const target of state.seats) {
      if (target.seatIndex !== phil.seatIndex && target.trueCharacterId === chosenId) {
        target.droisonSources.push({
          id: `phil_${phil.seatIndex}`,
          sourceSeatIndex: phil.seatIndex,
          sourceChar: 'philosopher',
          type: 'drunk',
          expires: 'permanent',
          endsOnSourceLoss: true
        });
      }
    }
  }

  // 2. No Dashii passive 2 Townsfolk neighbors (skipping Drunk, Outsiders, Minions, Demons, Travellers)
  for (const seat of state.seats) {
    seat.droisonSources = (seat.droisonSources || []).filter((d) => d.sourceChar !== 'nodashii');
  }
  const ndSeats = state.seats.filter((s) => s.trueCharacterId === 'nodashii' && isActuallyAlive(s) && hasAbility(state, s));
  for (const nd of ndSeats) {
    const cw = findNearestMatchingSeat(state, nd.seatIndex, 1, (s) => getCharDef(state.script, s.trueCharacterId)?.team === 'townsfolk');
    const ccw = findNearestMatchingSeat(state, nd.seatIndex, -1, (s) => getCharDef(state.script, s.trueCharacterId)?.team === 'townsfolk');
    for (const t of [cw, ccw].filter(Boolean)) {
      if (!t.droisonSources.some((d) => d.sourceChar === 'nodashii' && d.sourceSeatIndex === nd.seatIndex)) {
        t.droisonSources.push({
          id: `nd_${nd.seatIndex}`,
          sourceSeatIndex: nd.seatIndex,
          sourceChar: 'nodashii',
          type: 'poison',
          expires: 'permanent',
          endsOnSourceLoss: true
        });
      }
    }
  }

  // 3. Spy/Widow + Damsel jinx poison
  const spyOrWidowEver = state.seats.some((s) => s.trueCharacterId === 'spy' || s.trueCharacterId === 'widow') ||
    (state.timeline || []).some((e) => e.meta?.charId === 'spy' || e.meta?.charId === 'widow');
  for (const seat of state.seats) {
    seat.droisonSources = (seat.droisonSources || []).filter((d) => d.sourceChar !== 'damsel_jinx');
    if (spyOrWidowEver && seatHasCharacterOrAbility(state, seat, 'damsel')) {
      seat.droisonSources.push({
        id: 'damsel_spy_widow_jinx',
        sourceSeatIndex: null,
        sourceChar: 'damsel_jinx',
        type: 'poison',
        expires: 'permanent',
        endsOnSourceLoss: false
      });
    }
  }
}

export function findNearestMatchingSeat(state, startIdx, stepDir /* 1 or -1 */, predicate) {
  const n = state.seats.length;
  if (n <= 1) return null;
  for (let offset = 1; offset < n; offset++) {
    const idx = (startIdx + offset * stepDir + n * 4) % n;
    const candidate = state.seats[idx];
    if (predicate(candidate)) return candidate;
  }
  return null;
}

export function getAliveNeighbors(state, seatIndex) {
  const cw = findNearestMatchingSeat(state, seatIndex, 1, (s) => registersAsAlive(s));
  const ccw = findNearestMatchingSeat(state, seatIndex, -1, (s) => registersAsAlive(s));
  if (!cw) return [];
  if (!ccw || cw.seatIndex === ccw.seatIndex) return [cw];
  return [cw, ccw];
}

// ---------- Misregistration Resolver ----------
export function getPossibleRegistrations(state, seat, context = 'general') {
  const def = getCharDef(state.script, seat.trueCharacterId);
  const baseTeam = def?.team || 'townsfolk';
  const align = seat.alignment || 'good';
  const alignments = new Set([align]);
  const teams = new Set([baseTeam]);
  const charIds = new Set([seat.trueCharacterId]);

  const activeAbilities = getSeatAbilities(state, seat);

  // Recluse (even if dead)
  if (activeAbilities.includes('recluse') && hasAbility(state, seat, 'recluse')) {
    alignments.add('evil');
    teams.add('minion');
    teams.add('demon');
    if (context === 'ogre' && hasJinx(state, 'recluse', 'ogre')) alignments.add('evil');
  }

  // Spy (even if dead)
  if (activeAbilities.includes('spy') && hasAbility(state, seat, 'spy')) {
    alignments.add('good');
    teams.add('townsfolk');
    teams.add('outsider');
    if (context === 'ogre' && hasJinx(state, 'spy', 'ogre')) {
      alignments.delete('good');
      alignments.add('evil');
    }
  }

  // Faux Paw (Lycanthrope alive & has ability)
  const lycan = state.seats.find((s) => s.trueCharacterId === 'lycanthrope' && isActuallyAlive(s) && hasAbility(state, s));
  if (lycan && (seat.reminders || []).some((r) => r.text === 'Faux Paw')) {
    alignments.add('evil');
  }

  // Legion counts as Minion too
  if (seat.trueCharacterId === 'legion') {
    teams.add('minion');
  }

  // Summoner / Clockmaker jinx
  if (context === 'clockmaker' && seat.trueCharacterId === 'summoner' && hasJinx(state, 'summoner', 'clockmaker')) {
    teams.add('demon');
  }

  // Politician / Zealot with Vizier or Legion
  if ((context === 'vizier' || context === 'legion') && (seat.trueCharacterId === 'politician' || seat.trueCharacterId === 'zealot')) {
    alignments.add('evil');
  }

  // Zombuul registers as dead, not alignment-flipped
  return { alignments, teams, charIds, baseAlignment: align, baseTeam };
}

// ---------- Alignment Change & Spirit of Ivory ----------
export function countExtraEvil(state) {
  return state.seats.filter((s) => {
    if (s.alignment !== 'evil') return false;
    const def = getCharDef(state.script, s.trueCharacterId);
    return def?.team !== 'minion' && def?.team !== 'demon';
  }).length;
}

export function applyAlignmentChange(state, seat, newAlign, { sourceChar = null, overrideSpiritOfIvory = false } = {}) {
  if (seat.alignment === newAlign) return { changed: false };

  // Pit-Hag / Boffin jinx: cannot turn good via Cult Leader / Goon / Ogre / Politician
  if (newAlign === 'good' && sourceChar && ['cultleader', 'goon', 'ogre', 'politician'].includes(sourceChar)) {
    // Allow check if evil-turned character gained it from Pit-Hag/Boffin
    if (seat.boffinGrantedAbilityId === sourceChar || (seat.characterHistory || []).some((h) => h.includes('Pit-Hag'))) {
      return { changed: false, blockedBy: 'Jinx: Cannot turn good via this ability.' };
    }
  }

  if (newAlign === 'evil' && isFabledActive(state, 'spiritofivory') && !overrideSpiritOfIvory) {
    const def = getCharDef(state.script, seat.trueCharacterId);
    if (def?.team !== 'minion' && def?.team !== 'demon' && countExtraEvil(state) >= 1) {
      return { changed: false, blockedBy: 'Spirit of Ivory prevented an extra evil player!' };
    }
  }

  seat.alignment = newAlign;
  seat.characterHistory.push(`Turned ${newAlign.toUpperCase()} (${sourceChar || 'ST'}) on Night ${state.nightNumber}/Day ${state.dayNumber}`);
  return { changed: true };
}

// ---------- Character Change (Pit-Hag, Cacklejack, Barber, Fang Gu, Imp) ----------
export function applyCharacterChange(state, seat, newCharId, { sourceChar = 'ST', allowTravellerCross = false } = {}) {
  const oldId = seat.trueCharacterId;
  const newDef = getCharDef(state.script, newCharId);
  if (!newDef) return { ok: false, error: 'Unknown character.' };

  if (!allowTravellerCross && (newDef.team === 'traveller') !== Boolean(seat.isTraveller)) {
    return { ok: false, error: 'Travellers cannot normally become non-Travellers or vice versa (use Override or Hindu).' };
  }

  const oldWasDrunkOrMario = oldId === 'drunk' || oldId === 'marionette';
  const newIsSilent = newCharId === 'drunk' || newCharId === 'marionette';

  seat.trueCharacterId = newCharId;
  if (!newIsSilent) {
    seat.perceivedCharacterId = newCharId;
  } else if (!seat.perceivedCharacterId || seat.perceivedCharacterId === 'drunk' || seat.perceivedCharacterId === 'marionette') {
    // Keep their prior perceived character!
    seat.perceivedCharacterId = oldId || 'washerwoman';
  }

  seat.characterHistory.push(`Changed ${oldId || 'none'} -> ${newCharId} (${sourceChar})`);
  recomputeAuras(state);

  return {
    ok: true,
    silentConversion: newIsSilent,
    wasDrunkToNormal: oldWasDrunkOrMario && !newIsSilent
  };
}

// ---------- Night Target Hook (Goon & Acrobat) ----------
export function onPlayerTargeted(state, chooserSeat, targetSeat, { isPlayerChoice = true } = {}) {
  const alerts = [];
  if (!chooserSeat || !targetSeat) return alerts;

  // Track Acrobat watches
  for (const w of state.nightState.acrobatWatches || []) {
    if (w.targetSeatIndex === targetSeat.seatIndex && isDroisoned(state, targetSeat)) {
      w.triggered = true;
    }
  }

  // Goon: 1st player-chosen ability targeting Goon drunks chooser until dusk & flips Goon
  if (
    isPlayerChoice &&
    !state.nightState.goonTriggeredTonight &&
    seatHasCharacterOrAbility(state, targetSeat, 'goon') &&
    isActuallyAlive(targetSeat) &&
    hasAbility(state, targetSeat, 'goon')
  ) {
    state.nightState.goonTriggeredTonight = true;
    chooserSeat.droisonSources.push({
      id: `goon_${Date.now()}`,
      sourceSeatIndex: targetSeat.seatIndex,
      sourceChar: 'goon',
      type: 'drunk',
      expires: 'dusk',
      endsOnSourceLoss: false
    });
    const res = applyAlignmentChange(state, targetSeat, chooserSeat.alignment, { sourceChar: 'goon' });
    alerts.push(
      `Goon triggered! ${chooserSeat.name} is drunk until dusk.${res.blockedBy ? ' (' + res.blockedBy + ')' : res.changed ? ` Goon turned ${targetSeat.alignment}!` : ''}`
    );
  }

  return alerts;
}

// ---------- Kill Attempt Pipeline (Hindu -> Storm Catcher -> Protection -> Lleech -> Fool -> Zombuul -> Grandmother) ----------
export function attemptKill(state, victimSeat, { cause = 'demon', sourceSeat = null, piercesProtection = false, skipHindu = false } = {}) {
  const events = [];
  if (!victimSeat) return { died: false, events };
  if (victimSeat.isDead) return { died: false, events: [`${victimSeat.name} is already dead.`] };

  // 1. Hindu Loric (first 4 deaths reincarnate sequentially & suppress death-triggered abilities!)
  if (!skipHindu && isLoricActive(state, 'hindu') && (state.specialState.hinduReincarnationsUsed || 0) < 4) {
    state.specialState.hinduReincarnationsUsed = (state.specialState.hinduReincarnationsUsed || 0) + 1;
    const isDemonVictim = isDemonSeat(state, victimSeat);
    events.push({
      type: 'HINDU_REINCARNATE',
      seatIndex: victimSeat.seatIndex,
      count: state.specialState.hinduReincarnationsUsed,
      isDemonVictim,
      message: `Hindu (#${state.specialState.hinduReincarnationsUsed}/4): ${victimSeat.name} reincarnates as a ${victimSeat.alignment} Traveller instead of dying (on-death abilities suppressed)!`
    });
    return { died: false, reincarnated: true, events };
  }

  // 2. Storm Catcher (Stormcaught can ONLY die by execution)
  if (
    isLoricActive(state, 'stormcatcher') &&
    cause !== 'execution' &&
    state.specialState.stormcaughtCharId &&
    victimSeat.trueCharacterId === state.specialState.stormcaughtCharId
  ) {
    events.push({ type: 'PROTECTED', message: `Storm Catcher protects ${victimSeat.name} from non-execution death.` });
    return { died: false, events };
  }

  // 3. Protection checks (unless Assassin pierces)
  if (!piercesProtection) {
    const protectedFromDemon = cause === 'demon' && (
      seatHasCharacterOrAbility(state, victimSeat, 'soldier') && hasAbility(state, victimSeat, 'soldier') ||
      (victimSeat.reminders || []).some((r) => r.text === 'Safe')
    );
    const protectedInnkeeper = (victimSeat.reminders || []).some((r) => r.text === 'Protected');
    const sailorSafe = seatHasCharacterOrAbility(state, victimSeat, 'sailor') && hasAbility(state, victimSeat, 'sailor');
    const teaLadySafe = isTeaLadyProtected(state, victimSeat);
    const actorSafe = (victimSeat.reminders || []).some((r) => r.text === "Can't Die");

    if (protectedFromDemon || protectedInnkeeper || sailorSafe || teaLadySafe || actorSafe) {
      events.push({ type: 'PROTECTED', message: `${victimSeat.name} is protected from dying!` });
      return { died: false, events };
    }
  }

  // 4. Lleech Host Check (Lleech cannot die while Host lives!)
  if (victimSeat.trueCharacterId === 'lleech' && hasAbility(state, victimSeat)) {
    const host = state.seats.find((s) => (s.reminders || []).some((r) => r.text === 'Poisoned' && r.sourceChar === 'lleech'));
    if (host && isActuallyAlive(host)) {
      events.push({ type: 'PROTECTED', message: `Lleech (${victimSeat.name}) cannot die while Host (${host.name}) lives!` });
      return { died: false, events };
    }
  }

  // 5. Fool 1st death survival (unless Assassin pierces)
  if (!piercesProtection && seatHasCharacterOrAbility(state, victimSeat, 'fool') && hasAbility(state, victimSeat, 'fool')) {
    const used = (victimSeat.reminders || []).some((r) => r.text === 'No Ability' && r.sourceChar === 'fool');
    if (!used) {
      victimSeat.reminders.push({ uid: `fool_${Date.now()}`, text: 'No Ability', sourceChar: 'fool', expires: 'permanent', color: '#3b82f6' });
      events.push({ type: 'FOOL_SURVIVED', message: `${victimSeat.name} (Fool) survives their 1st death!` });
      return { died: false, events };
    }
  }

  // 6. Zombuul 1st death -> registers as dead while staying alive internally!
  if (victimSeat.trueCharacterId === 'zombuul' && !victimSeat.registersAsDead) {
    victimSeat.registersAsDead = true;
    victimSeat.hasGhostVote = true;
    victimSeat.deathHistory.push(`Fake-died (${cause}) Day ${state.dayNumber}/Night ${state.nightNumber}`);
    state.nightState.diedToday = true;
    events.push({ type: 'ZOMBUUL_FAKE_DEATH', message: `Zombuul (${victimSeat.name}) died once: now registers as dead!` });
    return { died: true, registeredDead: true, fakeDeath: true, events };
  }

  // 7. Apply real death
  victimSeat.isDead = true;
  victimSeat.registersAsDead = false;
  victimSeat.hasGhostVote = true;
  victimSeat.deathHistory.push(`Died (${cause}) ${state.phase === 'night' ? `Night ${state.nightNumber}` : `Day ${state.dayNumber}`}`);

  if (cause === 'execution' || state.phase !== 'night') {
    state.nightState.diedToday = true;
    const vDef = getCharDef(state.script, victimSeat.trueCharacterId);
    if (vDef?.team === 'outsider') state.nightState.outsiderDiedToday = true;
  }

  // One-shot night death triggers
  const triggerRoles = ['sweetheart', 'barber', 'hatter', 'plaguedoctor', 'moonchild'];
  if (triggerRoles.includes(victimSeat.trueCharacterId) && hasAbility(state, victimSeat, victimSeat.trueCharacterId)) {
    victimSeat.pendingNightDeathTrigger = true;
  }

  // Poppy Grower death -> schedule Evil Info tonight!
  if (victimSeat.trueCharacterId === 'poppygrower' && !isDroisoned(state, victimSeat)) {
    state.nightState.poppyGrowerDiedPendingEvilInfo = true;
    events.push({ type: 'POPPY_GROWER_DIED', message: `Poppy Grower (${victimSeat.name}) died! Evil will learn each other tonight.` });
  }

  // Lleech Host death -> Lleech dies immediately too!
  if ((victimSeat.reminders || []).some((r) => r.text === 'Poisoned' && r.sourceChar === 'lleech')) {
    const lleech = state.seats.find((s) => s.trueCharacterId === 'lleech' && isActuallyAlive(s));
    if (lleech) {
      lleech.isDead = true;
      lleech.deathHistory.push(`Died with Lleech Host (${victimSeat.name})`);
      events.push({ type: 'LLEECH_HOST_DIED', message: `Lleech Host ${victimSeat.name} died -> Lleech (${lleech.name}) dies too!` });
    }
  }

  // Grandmother Grandchild killed by Demon
  if (cause === 'demon') {
    const gm = state.seats.find((s) =>
      seatHasCharacterOrAbility(state, s, 'grandmother') &&
      isActuallyAlive(s) &&
      hasAbility(state, s, 'grandmother') &&
      (victimSeat.reminders || []).some((r) => r.text === 'Grandchild')
    );
    if (gm) {
      events.push({ type: 'GRANDMOTHER_TRIGGER', seatIndex: gm.seatIndex, message: `Grandchild ${victimSeat.name} killed by Demon -> Grandmother (${gm.name}) dies too!` });
    }
  }

  // Tor immediate reveal on Day death
  if (isLoricActive(state, 'tor') && state.phase !== 'night') {
    events.push({ type: 'TOR_DAY_REVEAL', message: `Tor Reveal: Tell ${victimSeat.name} they are ${victimSeat.alignment.toUpperCase()} ${getCharDef(state.script, victimSeat.trueCharacterId)?.name}!` });
  }

  // Klutz / Moonchild daytime triggers
  if (victimSeat.trueCharacterId === 'klutz' && !isDroisoned(state, victimSeat)) {
    events.push({ type: 'KLUTZ_PICK', seatIndex: victimSeat.seatIndex, message: `Klutz (${victimSeat.name}) died — must publicly pick 1 alive player!` });
  }
  if (victimSeat.trueCharacterId === 'moonchild' && !isDroisoned(state, victimSeat)) {
    events.push({ type: 'MOONCHILD_PICK', seatIndex: victimSeat.seatIndex, message: `Moonchild (${victimSeat.name}) died — must publicly pick 1 alive player!` });
  }

  // Scarlet Woman check when Demon dies (if >=5 alive non-Travellers BEFORE death)
  if (isDemonSeat(state, victimSeat)) {
    const aliveNonTravBefore = getAliveNonTravellers(state).length + 1; // +1 since victim just marked dead
    const sw = state.seats.find((s) =>
      s.seatIndex !== victimSeat.seatIndex &&
      s.trueCharacterId === 'scarletwoman' &&
      isActuallyAlive(s) &&
      hasAbility(state, s, 'scarletwoman')
    );
    if (sw && aliveNonTravBefore >= 5 && !hasJinx(state, 'scarletwoman', victimSeat.trueCharacterId)) {
      const oldDemonId = victimSeat.trueCharacterId;
      sw.trueCharacterId = oldDemonId;
      sw.perceivedCharacterId = oldDemonId;
      sw.characterHistory.push(`Scarlet Woman promoted to ${oldDemonId}`);
      events.push({ type: 'SCARLET_WOMAN_PROMOTED', seatIndex: sw.seatIndex, message: `Scarlet Woman (${sw.name}) becomes the new ${getCharDef(state.script, oldDemonId)?.name}!` });
    }
  }

  recomputeAuras(state);
  return { died: true, registeredDead: true, events };
}

function isTeaLadyProtected(state, targetSeat) {
  if (!registersAsAlive(targetSeat)) return false;
  const neighbors = getAliveNeighbors(state, targetSeat.seatIndex);
  for (const nb of neighbors) {
    if (seatHasCharacterOrAbility(state, nb, 'tealady') && hasAbility(state, nb, 'tealady')) {
      const tlNeighbors = getAliveNeighbors(state, nb.seatIndex);
      const bothGood = tlNeighbors.length === 2 && tlNeighbors.every((n) => getPossibleRegistrations(state, n).alignments.has('good'));
      if (bothGood) return true;
    }
  }
  return false;
}

// ---------- Day Nomination, Swipe Vote, & Execution Resolution ----------
export function checkNominationHooks(state, nominatorSeat, nomineeSeat) {
  const triggers = [];

  // Witch Curse (>3 registering alive)
  if ((nominatorSeat.reminders || []).some((r) => r.text === 'Cursed')) {
    const witch = state.seats.find((s) => seatHasCharacterOrAbility(state, s, 'witch') && isActuallyAlive(s) && hasAbility(state, s, 'witch'));
    if (witch && getRegistersAliveTotal(state).length > 3) {
      triggers.push({ type: 'WITCH_KILL', targetSeatIndex: nominatorSeat.seatIndex, message: `Witch Curse: ${nominatorSeat.name} nominated and dies immediately! (Nomination still proceeds.)` });
    }
  }

  // Golem
  if (seatHasCharacterOrAbility(state, nominatorSeat, 'golem') && hasAbility(state, nominatorSeat, 'golem')) {
    const used = (nominatorSeat.reminders || []).some((r) => r.text === "Can't Nominate");
    if (!used) {
      nominatorSeat.reminders.push({ uid: `golem_${Date.now()}`, text: "Can't Nominate", sourceChar: 'golem', expires: 'permanent', color: '#f59e0b' });
      const regs = getPossibleRegistrations(state, nomineeSeat);
      if (!regs.teams.has('demon')) {
        triggers.push({ type: 'GOLEM_KILL', targetSeatIndex: nomineeSeat.seatIndex, message: `Golem (${nominatorSeat.name}) nominated non-Demon ${nomineeSeat.name} -> ${nomineeSeat.name} dies immediately!` });
      }
    }
  }

  // Virgin
  if (seatHasCharacterOrAbility(state, nomineeSeat, 'virgin')) {
    const used = (nomineeSeat.reminders || []).some((r) => r.text === 'No Ability' && r.sourceChar === 'virgin');
    if (!used) {
      nomineeSeat.reminders.push({ uid: `virgin_${Date.now()}`, text: 'No Ability', sourceChar: 'virgin', expires: 'permanent', color: '#3b82f6' });
      if (hasAbility(state, nomineeSeat, 'virgin')) {
        const nomRegs = getPossibleRegistrations(state, nominatorSeat);
        if (nomRegs.teams.has('townsfolk')) {
          triggers.push({ type: 'VIRGIN_EXECUTE', targetSeatIndex: nominatorSeat.seatIndex, endsDay: true, message: `Virgin triggered! ${nominatorSeat.name} is executed immediately and the day ends!` });
        }
      }
    }
  }

  // Gnome Amigo
  const gnome = state.seats.find((s) => s.trueCharacterId === 'gnome' && isActuallyAlive(s) && hasAbility(state, s));
  if (gnome && (nomineeSeat.reminders || []).some((r) => r.text === 'Amigo')) {
    triggers.push({ type: 'GNOME_KILL', targetSeatIndex: nominatorSeat.seatIndex, message: `Gnome may kill nominator ${nominatorSeat.name} for nominating Amigo ${nomineeSeat.name}!` });
  }

  // Riot Day 3 instant death
  if (state.dayNumber >= 3 && state.seats.some((s) => s.trueCharacterId === 'riot' && isActuallyAlive(s))) {
    triggers.push({ type: 'RIOT_INSTANT_EXEC', targetSeatIndex: nomineeSeat.seatIndex, message: `Riot Day 3: ${nomineeSeat.name} dies immediately and must nominate an alive player!` });
  }

  return triggers;
}

export function isClosedEyesVotingActive(state) {
  return state.seats.some(
    (s) =>
      seatHasCharacterOrAbility(state, s, 'organgrinder') &&
      isActuallyAlive(s) &&
      hasAbility(state, s, 'organgrinder') &&
      !s.organGrinderDrunkTonight
  );
}

export function isVoudonActive(state) {
  return state.seats.some((s) => s.trueCharacterId === 'voudon' && isActuallyAlive(s) && hasAbility(state, s));
}

export function getVoteMultiplier(state, seat) {
  let mult = 1;
  if ((seat.reminders || []).some((r) => r.text === '3 Votes')) mult *= 3;
  if ((seat.reminders || []).some((r) => r.text === 'Negative Vote')) mult *= -1;
  if ((seat.reminders || []).some((r) => r.text === 'Ug Hat')) mult *= 2;
  return mult;
}

export function resolveVoteTally(state, nomineeSeat, votesBySeatIndex, isExile = false) {
  const warnings = [];
  let totalVotes = 0;
  let goodVoted = false;
  let onlyEvilVoted = true;
  const voudonOn = !isExile && isVoudonActive(state);
  const aliveTotal = getRegistersAliveTotal(state).length;
  const ogClosed = !isExile && isClosedEyesVotingActive(state);

  // Determine Butler Master vote state first
  for (const entry of votesBySeatIndex) {
    const seat = state.seats[entry.seatIndex];
    const count = entry.votes; // 0, 1, or 2 (Banshee)

    if (count > 0) {
      // Ghost vote & Voudon checks
      if (!isExile) {
        if (voudonOn) {
          if (registersAsAlive(seat) && seat.trueCharacterId !== 'voudon') {
            warnings.push(`${seat.name} is alive and normally cannot vote while Voudon is in play!`);
          }
        } else if (!registersAsAlive(seat)) {
          const isActiveBanshee = seatHasCharacterOrAbility(state, seat, 'banshee') &&
            (seat.reminders || []).some((r) => r.text === 'Has Ability') && hasAbility(state, seat, 'banshee');
          if (!isActiveBanshee) {
            if (!seat.hasGhostVote) {
              warnings.push(`${seat.name} voted without a remaining Ghost Vote token!`);
            } else {
              seat.hasGhostVote = false;
            }
          }
        }
      }

      // Butler check (does NOT block vote, warns ST!)
      if (!isExile && seatHasCharacterOrAbility(state, seat, 'butler') && hasAbility(state, seat, 'butler')) {
        const master = state.seats.find((m) => (m.reminders || []).some((r) => r.text === 'Master'));
        const masterEntry = master ? votesBySeatIndex.find((v) => v.seatIndex === master.seatIndex) : null;
        const masterVoted = Boolean(masterEntry && masterEntry.votes > 0);
        if (master && !masterVoted) {
          if (ogClosed && hasJinx(state, 'butler', 'organgrinder')) {
            warnings.push(`Butler/Organ Grinder Jinx: ${seat.name}'s closed-eyes vote does NOT count because Master ${master.name} didn't vote.`);
            continue;
          }
          warnings.push(`Butler Warning: ${seat.name} voted while Master (${master.name}) did NOT vote!`);
        }
      }

      const mult = isExile ? 1 : getVoteMultiplier(state, seat);
      totalVotes += count * mult;

      const regs = getPossibleRegistrations(state, seat);
      if (regs.alignments.has('good')) {
        goodVoted = true;
        onlyEvilVoted = false;
      }
    } else if (!isExile && seatHasCharacterOrAbility(state, seat, 'zealot') && hasAbility(state, seat, 'zealot')) {
      if (!seat.isDead && registersAsAlive(seat) && aliveTotal >= 5) {
        warnings.push(`Zealot Warning: Alive Zealot (${seat.name}) did NOT vote with >=5 alive players!`);
      }
    }
  }

  // Legion check
  if (!isExile && totalVotes > 0 && onlyEvilVoted && state.seats.some((s) => s.trueCharacterId === 'legion' && isActuallyAlive(s))) {
    warnings.push('Legion Rule: Only evil players voted — this execution will FAIL!');
  }

  const threshold = isExile ? Math.ceil(state.seats.length / 2) : (voudonOn ? 1 : Math.ceil(aliveTotal / 2));
  return { totalVotes, threshold, passedThreshold: totalVotes >= threshold, goodVoted, onlyEvilVoted, warnings, ogClosed };
}

// ---------- End-of-Day Execution (`onExecuted` vs `onDiedByExecution`) ----------
export function resolveDayExecution(state, nomineeSeat, nominatorSeat) {
  const outcomes = [];
  if (!nomineeSeat) {
    // No execution today
    if (state.specialState.mastermindExtraDayActive) {
      return { executed: false, died: false, outcomes, mastermindWinner: 'good' };
    }
    return { executed: false, died: false, outcomes };
  }

  state.dayState.executionsToday += 1;
  nomineeSeat.wasExecutedToday = true;

  const nomRegs = getPossibleRegistrations(state, nomineeSeat);
  if (nomRegs.alignments.has('good')) {
    state.dayState.goodExecutedTotal += 1;
  }

  // ---- ON EXECUTED (triggers even if target survives!) ----
  if (state.specialState.mastermindExtraDayActive) {
    outcomes.push({ type: 'MASTERMIND_RESULT', winner: nomRegs.alignments.has('good') ? 'evil' : 'good' });
  }

  if (seatHasCharacterOrAbility(state, nomineeSeat, 'goblin') && hasAbility(state, nomineeSeat, 'goblin') &&
      (nomineeSeat.reminders || []).some((r) => r.text === 'Claimed')) {
    outcomes.push({ type: 'WIN_TRIGGER', team: 'evil', reason: `Goblin (${nomineeSeat.name}) claimed Goblin & was executed!` });
  }

  if (nominatorSeat && seatHasCharacterOrAbility(state, nominatorSeat, 'fearmonger') && hasAbility(state, nominatorSeat, 'fearmonger') &&
      (nomineeSeat.reminders || []).some((r) => r.text === 'Fear')) {
    const loseTeam = nomineeSeat.alignment;
    outcomes.push({ type: 'WIN_TRIGGER', team: loseTeam === 'good' ? 'evil' : 'good', reason: `Fearmonger executed their target (${nomineeSeat.name})!` });
  }

  if ((nomineeSeat.reminders || []).some((r) => r.text === 'Twin') &&
      state.seats.some((s) => s.trueCharacterId === 'eviltwin' && isActuallyAlive(s) && hasAbility(state, s))) {
    outcomes.push({ type: 'WIN_TRIGGER', team: 'evil', reason: `Good Twin (${nomineeSeat.name}) was executed!` });
  }

  // Princess (only if Princess nominated nominee, NOT self-nomination!)
  if (nominatorSeat && nominatorSeat.seatIndex !== nomineeSeat.seatIndex &&
      seatHasCharacterOrAbility(state, nominatorSeat, 'princess') && !nominatorSeat.hadFirstDay && hasAbility(state, nominatorSeat, 'princess')) {
    state.nightState.demonNoKillTonight = true;
    outcomes.push({ type: 'PRINCESS_NO_KILL', message: `Princess (${nominatorSeat.name}) executed ${nomineeSeat.name}: Demon will not kill tonight!` });
  }

  // Survival checks before death
  const daSaved = (nomineeSeat.reminders || []).some((r) => r.text === 'Survives Execution');
  const vizierProtected = nomineeSeat.trueCharacterId === 'vizier' && hasAbility(state, nomineeSeat) &&
    !(hasJinx(state, 'lilmonsta', 'vizier') && (nomineeSeat.reminders || []).some((r) => r.text === 'Is The Demon'));
  const pacifistInPlay = state.seats.some((s) => seatHasCharacterOrAbility(state, s, 'pacifist') && isActuallyAlive(s) && hasAbility(state, s));

  let preventedReason = null;
  if (daSaved) preventedReason = "Devil's Advocate saved them from dying!";
  else if (vizierProtected) preventedReason = 'Vizier cannot die during the day!';
  else if (pacifistInPlay && nomRegs.alignments.has('good')) {
    outcomes.push({ type: 'OPTIONAL_SAVE', reason: `Pacifist may save ${nomineeSeat.name} from dying.` });
  }

  if (preventedReason) {
    outcomes.push({ type: 'SURVIVED_EXECUTION', message: `${nomineeSeat.name} was executed, but ${preventedReason}` });
    return { executed: true, died: false, outcomes };
  }

  // ---- ON DIED BY EXECUTION ----
  const killRes = attemptKill(state, nomineeSeat, { cause: 'execution' });
  outcomes.push(...killRes.events);

  if (killRes.died) {
    state.nightState.executedAndDiedToday.push(nomineeSeat.seatIndex);

    // Saint
    if (seatHasCharacterOrAbility(state, nomineeSeat, 'saint') && hasAbility(state, nomineeSeat, 'saint')) {
      outcomes.push({ type: 'WIN_TRIGGER', team: 'evil', reason: `Saint (${nomineeSeat.name}) died by execution!` });
    }

    // Minstrel
    if (nomRegs.teams.has('minion') && state.seats.some((s) => seatHasCharacterOrAbility(state, s, 'minstrel') && isActuallyAlive(s) && hasAbility(state, s))) {
      for (const p of state.seats) {
        if (!p.isTraveller && p.seatIndex !== nomineeSeat.seatIndex) {
          p.droisonSources.push({ id: `minstrel_${Date.now()}`, sourceSeatIndex: null, sourceChar: 'minstrel', type: 'drunk', expires: 'next_dusk', endsOnSourceLoss: false });
        }
      }
      outcomes.push({ type: 'MINSTREL', message: `Minion executed: Minstrel makes all non-Travellers drunk until tomorrow dusk!` });
    }

    // Cannibal
    const cannibal = state.seats.find((s) => seatHasCharacterOrAbility(state, s, 'cannibal') && isActuallyAlive(s));
    if (cannibal) {
      if (nomRegs.alignments.has('evil')) {
        cannibal.droisonSources.push({ id: 'cannibal_evil', sourceSeatIndex: null, sourceChar: 'cannibal', type: 'poison', expires: 'until_good_exec', endsOnSourceLoss: false });
        outcomes.push({ type: 'CANNIBAL_POISON', message: `Cannibal (${cannibal.name}) ate evil ${nomineeSeat.name} and is poisoned!` });
      } else {
        cannibal.droisonSources = (cannibal.droisonSources || []).filter((d) => d.sourceChar !== 'cannibal');
        cannibal.gainedAbilityIds = [nomineeSeat.trueCharacterId];
        outcomes.push({ type: 'CANNIBAL_GAIN', message: `Cannibal (${cannibal.name}) gained ${getCharDef(state.script, nomineeSeat.trueCharacterId)?.name}!` });
      }
    }

    // Mastermind activation if Demon died by execution
    if (isDemonSeat(state, nomineeSeat) && state.seats.some((s) => s.trueCharacterId === 'mastermind' && isActuallyAlive(s) && hasAbility(state, s))) {
      const swPromoted = outcomes.some((o) => o.type === 'SCARLET_WOMAN_PROMOTED');
      if (!swPromoted) {
        state.specialState.mastermindExtraDayActive = true;
        outcomes.push({ type: 'MASTERMIND_EXTEND', message: `Demon died by execution with Mastermind alive: Play 1 extra Mastermind day!` });
      }
    }
  }

  return { executed: true, died: killRes.died, outcomes };
}

// ---------- Win Conditions + Heretic Inversion ----------
export function checkWinConditions(state, { endOfDay = false } = {}) {
  // Atheist: no automatic evil win on 2 alive or no Demon
  const isAtheist = state.seats.some((s) => s.trueCharacterId === 'atheist' && hasAbility(state, s));

  let rawWinner = null;

  // 1. Mastermind extra day suppresses standardDemonDead & <=2 alive!
  if (state.specialState.mastermindExtraDayActive) {
    return null; // resolved explicitly at end of Mastermind day
  }

  // 2. Check Demon existence
  const livingDemons = state.seats.filter((s) => isDemonSeat(state, s) && isActuallyAlive(s));
  const evilTwinBlocking = (() => {
    const et = state.seats.find((s) => s.trueCharacterId === 'eviltwin' && isActuallyAlive(s) && hasAbility(state, s));
    const gt = state.seats.find((s) => (s.reminders || []).some((r) => r.text === 'Twin') && isActuallyAlive(s));
    return Boolean(et && gt);
  })();

  if (!isAtheist && livingDemons.length === 0 && !evilTwinBlocking) {
    rawWinner = { team: 'good', reason: 'All Demons are dead.' };
  }

  // 3. Mayor victory (end of day, 3 TOTAL alive INCLUDING Travellers, 0 executions!)
  if (!rawWinner && endOfDay && state.dayState.executionsToday === 0) {
    const mayor = state.seats.find((s) => seatHasCharacterOrAbility(state, s, 'mayor') && registersAsAlive(s) && hasAbility(state, s));
    if (mayor && getRegistersAliveTotal(state).length === 3) {
      rawWinner = { team: mayor.alignment, reason: `Mayor (${mayor.name}) survived to Final 3 with no execution!` };
    }
  }

  // 4. Vortox no-execution loss (end of day)
  if (!rawWinner && endOfDay && state.dayState.executionsToday === 0) {
    const vortox = livingDemons.find((d) => d.trueCharacterId === 'vortox' && hasAbility(state, d));
    if (vortox) {
      rawWinner = { team: 'evil', reason: 'Vortox: No execution occurred today.' };
    }
  }

  // 5. Leviathan checks
  if (!rawWinner && livingDemons.some((d) => d.trueCharacterId === 'leviathan')) {
    if (state.dayState.goodExecutedTotal > 1) {
      rawWinner = { team: 'evil', reason: 'Leviathan: More than 1 good player was executed.' };
    } else if (endOfDay && state.dayNumber >= 5) {
      rawWinner = { team: 'evil', reason: 'Leviathan: Survived past Day 5.' };
    }
  }

  // 6. Evil <= 2 alive non-Travellers
  if (!rawWinner && !isAtheist && getAliveNonTravellers(state).length <= 2) {
    rawWinner = { team: 'evil', reason: 'Only 2 non-Traveller players remain alive.' };
  }

  if (!rawWinner) return null;

  return applyHereticInversion(state, rawWinner);
}

export function applyHereticInversion(state, winnerObj) {
  const activeHeretic = state.seats.find((s) => seatHasCharacterOrAbility(state, s, 'heretic') && !isDroisoned(state, s));
  if (activeHeretic) {
    return {
      team: winnerObj.team === 'good' ? 'evil' : 'good',
      reason: `${winnerObj.reason} — INVERTED by Heretic (${activeHeretic.name})!`,
      hereticFlipped: true
    };
  }
  return { ...winnerObj, hereticFlipped: false };
}

export function expireReminders(state, boundary /* 'dawn' | 'dusk' | 'next_night' | 'next_dusk' */) {
  for (const seat of state.seats) {
    seat.reminders = (seat.reminders || []).filter((r) => {
      if (r.isCustom) return true; // Keep custom reminders until manually deleted
      return r.expires !== boundary;
    });
    seat.droisonSources = (seat.droisonSources || []).filter((d) => {
      if (d.expires === 'next_dusk' && boundary === 'dusk') {
        d.expires = 'dusk'; // Minstrel lasts until tomorrow's dusk
        return true;
      }
      return d.expires !== boundary;
    });
  }
}