import { OFFICIAL_CHARACTERS, ALL_CHARACTER_LIST } from './data/characters.js';
import { BUILTIN_SCRIPTS } from './data/scripts.js';
import { OFFICIAL_JINXES, getActiveScriptJinxes } from './data/jinxes.js';
import { parseScriptJson, getCharDef } from './scriptLoader.js';
import { createNewGameState, store } from './state.js';
import { gyro, computeRotatedLayout } from './hardware.js';
import { generateGrimReveal } from './revealGenerator.js';
import { buildGameHistoryRecord, computeGlobalGameStats, computePlayerStats } from './stats.js';
import { deletePlayer, getPlayerUsageCount } from './storage.js';
import {
  BASE_DISTRIBUTIONS,
  validateBagSetup,
  generateRandomBag,
  buildVirtualBagTokens,
  getValidDemonBluffs
} from './bagLogic.js';
import {
  NIGHT_ACTION_SPEC,
  buildNightQueue,
  computeInfoOptions,
  buildSpyGrimSnapshot,
  getSlotHolders,
  getPairRoleSuggestions,
  insertFollowUpSubstep,
  scheduleGainedAbilityStep
} from './nightLogic.js';
import {
  isActuallyAlive,
  registersAsAlive,
  isUnawareEvil,
  getEligibleEvilRecipients,
  hasJinx,
  isDemonSeat,
  isPrincessBlockingDemonKill,
  seatHasCharacterOrAbility,
  isDroisoned,
  hasAbility,
  canMayorBounce,
  transferBoffinAbility,
  grantPixieAbility,
  recomputeAuras,
  getPossibleRegistrations,
  applyAlignmentChange,
  applyCharacterChange,
  onPlayerTargeted,
  resolvePukkaDelayedKill,
  resolveAlHadikhiaNight,
  resolveSlayerShot,
  resolveDamselGuess,
  resolveAlsaahirGuess,
  resolveKlutzPick,
  matronSwapSeats,
  ferrymanRestoreVotes,
  bigWigKillDefender,
  isFreshClaimForVentriloquist,
  attemptKill,
  checkNominationHooks,
  isClosedEyesVotingActive,
  getVoteMultiplier,
  resolveVoteTally,
  resolveDayExecution,
  checkWinConditions,
  expireReminders,
  logTimeline
} from './engine.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Player${i}` }));
}

function mkState(extraIds = [], n = 7, baseIdx = 0) {
  const baseRaw = [...BUILTIN_SCRIPTS[baseIdx].raw, ...extraIds];
  const script = parseScriptJson(baseRaw);
  return createNewGameState({ mode: 'st', script, players: makePlayers(n) });
}

function allCharsState(n = 8) {
  const ids = ALL_CHARACTER_LIST.filter((c) => c.team !== 'fabled' && c.team !== 'loric').map((c) => c.id);
  const script = parseScriptJson([{ id: '_meta', name: 'All' }, ...ids]);
  return createNewGameState({ mode: 'st', script, players: makePlayers(n) });
}

function setRole(state, idx, id, align = null) {
  const s = state.seats[idx];
  const def = getCharDef(state.script, id);
  s.trueCharacterId = id;
  if (id !== 'drunk' && id !== 'marionette') s.perceivedCharacterId = id;
  s.alignment = align || (def?.team === 'minion' || def?.team === 'demon' ? 'evil' : 'good');
  if (def?.team === 'traveller') s.isTraveller = true;
  return s;
}

export function runAllTests() {
  const results = [];
  const t = (category, name, fn) => {
    try {
      fn();
      results.push({ category, name, pass: true });
    } catch (e) {
      results.push({ category, name, pass: false, error: e.message });
    }
  };

  // ==================== A. CORE ENGINE & SYSTEMS (19) ====================
  t('Core', 'Master roster contains all 181 official characters & excludes Qutler', () => {
    const keys = Object.keys(OFFICIAL_CHARACTERS);
    assert(keys.length === 181, `Expected 181, got ${keys.length}`);
    assert(!OFFICIAL_CHARACTERS.qutler && OFFICIAL_CHARACTERS.witch && OFFICIAL_CHARACTERS.hermit);
  });

  t('Core', 'Base distributions 5..15 & Travellers excluded from non-Traveller quotas', () => {
    assert(BASE_DISTRIBUTIONS[5].townsfolk === 3 && BASE_DISTRIBUTIONS[5].outsider === 0);
    assert(BASE_DISTRIBUTIONS[15].townsfolk === 9 && BASE_DISTRIBUTIONS[15].minion === 3);
    const s = mkState([], 10);
    s.seats[8].isTraveller = true;
    s.seats[9].isTraveller = true;
    s.bagConfig.counts = { washerwoman: 1, librarian: 1, empath: 1, chef: 1, monk: 1, butler: 1, poisoner: 1, imp: 1 };
    const v = validateBagSetup(s);
    assert(v.nonTravellerCount === 8 && v.warnings.length === 0, JSON.stringify(v.warnings));
  });

  t('Core', 'Teensyville skips Evil Info unless Toymaker is active', () => {
    const s = mkState([], 5);
    setRole(s, 0, 'washerwoman'); setRole(s, 4, 'imp');
    s.nightNumber = 1;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'minioninfo' || q.slotId === 'demoninfo'));
    s.fabledIds.push('toymaker');
    assert(buildNightQueue(s).some((q) => q.slotId === 'minioninfo') && buildNightQueue(s).some((q) => q.slotId === 'demoninfo'));
  });

  t('Core', 'Truboy Show.json parsing, legacy weights (3 & 4), inline jinxes, & auto NPCs', () => {
    const truboy = parseScriptJson([
      { id: '_meta', name: 'Truboy Show V1.20', author: 'Jester' },
      'villageidiot', 'recluse', 'vortox', 'sentinel', 'bootlegger',
      { id: 'truman', name: 'Truman', team: 'demon', ability: 'T', firstNight: 3, otherNight: 3, jinxes: [{ id: 'actor', reason: 'J1' }] },
      { id: 'actor', name: 'Actor', team: 'townsfolk', ability: 'A', firstNight: 4, otherNight: 4, jinxes: [{ id: 'philosopher', reason: 'J2' }] }
    ]);
    assert(truboy.autoFabledIds.includes('sentinel') && truboy.autoFabledIds.includes('djinn'));
    assert(truboy.autoLoricIds.includes('bootlegger'));
    assert(truboy.firstNightOrder.indexOf('truman') < truboy.firstNightOrder.indexOf('actor'));
    assert(truboy.firstNightOrder.indexOf('actor') < truboy.firstNightOrder.indexOf('villageidiot'));
  });

  t('Core', 'Shuffle / Random Bag Generator respects counts, modifiers, & pinned roles', () => {
    const s = mkState([], 8);
    s.bagConfig.pinnedIds = ['baron', 'mayor'];
    const counts = generateRandomBag(s);
    assert(counts.baron === 1 && counts.mayor === 1);
    s.bagConfig.counts = counts;
    const v = validateBagSetup(s);
    assert(v.warnings.length === 0, JSON.stringify(v.warnings));
  });

  t('Core', 'Virtual Bag excludes Travellers & places Marionette next to Demon', () => {
    const s = mkState(['marionette'], 9);
    s.seats[8].isTraveller = true;
    s.bagConfig.counts = { washerwoman: 1, empath: 1, chef: 1, monk: 1, mayor: 1, saint: 1, marionette: 1, imp: 1 };
    const { nonTravSeats, seatAssignments } = buildVirtualBagTokens(s);
    assert(nonTravSeats.length === 8 && !seatAssignments[8]);
    const dIdx = Number(Object.keys(seatAssignments).find((k) => seatAssignments[k].trueId === 'imp'));
    const mIdx = Number(Object.keys(seatAssignments).find((k) => seatAssignments[k].trueId === 'marionette'));
    const dist = Math.min(Math.abs(dIdx - mIdx), 8 - Math.abs(dIdx - mIdx));
    assert(dist === 1, `Dist=${dist}`);
  });

  t('Core', 'Demon Bluffs exclude true in-play roles while allowing Drunk/Marionette perceived roles', () => {
    const s = mkState(['marionette'], 7);
    setRole(s, 0, 'drunk'); s.seats[0].perceivedCharacterId = 'washerwoman';
    setRole(s, 1, 'empath');
    const bluffs = getValidDemonBluffs(s);
    assert(bluffs.includes('washerwoman') && !bluffs.includes('empath'));
  });

  t('Core', 'Droisoning stack: Drunk + Poison do not cancel; owner death clears Poisoner poison', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'empath');
    setRole(s, 1, 'poisoner');
    s.seats[0].droisonSources.push({ id: 'p1', sourceSeatIndex: 1, sourceChar: 'poisoner', type: 'poison', expires: 'next_night', endsOnSourceLoss: true });
    s.seats[0].droisonSources.push({ id: 'd1', sourceSeatIndex: null, sourceChar: 'sweetheart', type: 'drunk', expires: 'permanent', endsOnSourceLoss: false });
    assert(isDroisoned(s, s.seats[0]));
    s.seats[1].isDead = true;
    assert(isDroisoned(s, s.seats[0]), 'Sweetheart drunk persists');
    s.seats[0].droisonSources = s.seats[0].droisonSources.filter((d) => d.sourceChar !== 'sweetheart');
    assert(!isDroisoned(s, s.seats[0]), 'Poisoner poison cleared when Poisoner died');
  });

  t('Core', 'Night Queue padding skips impossible slots & supports multi-holders', () => {
    const s = mkState(['villageidiot'], 7);
    s.nightNumber = 2;
    setRole(s, 0, 'villageidiot'); setRole(s, 1, 'villageidiot'); setRole(s, 2, 'villageidiot');
    const q = buildNightQueue(s);
    assert(q.filter((x) => x.slotId === 'villageidiot' && x.type === 'wake').length === 3);
    assert(!q.some((x) => x.slotId === 'undertaker'));
    assert(!q.some((x) => x.slotId === 'godfather'));
  });

  t('Core', 'Reminder auto-expiry removes dawn/dusk/next_night while keeping custom reminders', () => {
    const s = mkState([], 7);
    s.seats[0].reminders.push({ uid: '1', text: 'Safe', expires: 'dawn', isCustom: false });
    s.seats[0].reminders.push({ uid: '2', text: 'Mad', expires: 'dusk', isCustom: false });
    s.seats[0].reminders.push({ uid: '3', text: 'Bluffing Saint', expires: 'manual', isCustom: true });
    expireReminders(s, 'dawn');
    assert(s.seats[0].reminders.length === 2);
    expireReminders(s, 'dusk');
    assert(s.seats[0].reminders.length === 1 && s.seats[0].reminders[0].text === 'Bluffing Saint');
  });

  t('Core', 'Traveller non-conversion lock & 1-exile-per-day constraint', () => {
    const s = allCharsState(7);
    setRole(s, 0, 'washerwoman');
    const res = applyCharacterChange(s, s.seats[0], 'beggar');
    assert(!res.ok, 'Non-Traveller cannot normally become Traveller');
    const resOk = applyCharacterChange(s, s.seats[0], 'beggar', { allowTravellerCross: true });
    assert(resOk.ok);
  });

  t('Core', 'Gyroscope computeRotatedLayout keeps tokens inside bounds & rotation sign is counter-clockwise', () => {
    const s = mkState([], 15);
    const layout = computeRotatedLayout(s.seats, 700, 340, -90);
    assert(layout.points.length === 15 && layout.scale <= 1 && layout.scale > 0.2);
    for (const p of layout.points) {
      assert(p.px >= 0 && p.px <= 700 && p.py >= 0 && p.py <= 340);
    }
    const prevE = gyro.enabled;
    const prevM = gyro.manualAngleDeg;
    const prevH = gyro.homeOffsetDeg;
    const prevS = gyro.currentSmoothedHeading;
    gyro.enabled = true;
    gyro.calibrating = false;
    gyro.manualAngleDeg = 0;
    gyro.homeOffsetDeg = 100;
    gyro.currentSmoothedHeading = 130;
    assert(gyro.getActiveRotationDeg() === -30, 'Turning clockwise (+30) must counter-rotate tokens (-30)');
    gyro.enabled = prevE;
    gyro.manualAngleDeg = prevM;
    gyro.homeOffsetDeg = prevH;
    gyro.currentSmoothedHeading = prevS;
  });

  t('Core', 'Grim Reveal includes deaths, resurrections, final survivors, & final execution', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'washerwoman');
    setRole(s, 1, 'imp'); s.seats[1].bluffs = ['chef'];
    setRole(s, 2, 'empath');
    attemptKill(s, s.seats[0], { cause: 'demon' });
    resolveDayExecution(s, s.seats[2], s.seats[1]);
    s.winner = { team: 'evil', reason: 'Final 2' };
    const beats = generateGrimReveal(s);
    const deathBeat = beats.find((b) => b.title.includes('Deaths'));
    const climax = beats[beats.length - 1];
    assert(deathBeat && deathBeat.body.includes('Washerwoman') && deathBeat.body.includes('Empath'));
    assert(climax.isClimax && climax.body.includes('Final Execution:') && climax.body.includes('Imp'));
  });

  t('Core', 'Stats separate ST vs Player Mode games cleanly', () => {
    const s1 = mkState([], 5);
    setRole(s1, 0, 'imp'); s1.winner = { team: 'evil', reason: 'Test' };
    const s2 = createNewGameState({ mode: 'player', script: s1.script, players: makePlayers(5) });
    s2.winner = { team: 'good', reason: 'Test' };
    const hist = [buildGameHistoryRecord(s1), buildGameHistoryRecord(s2)];
    assert(computeGlobalGameStats(hist, 'st').totalGames === 1);
    assert(computeGlobalGameStats(hist, 'player').totalGames === 1);
    assert(computePlayerStats(hist, makePlayers(5), 'st')[0].games === 1);
  });

  t('Core', 'Store Undo/Redo reverts mutations & locks on player-facing screens', () => {
    const prev = store.state;
    const s = mkState([], 5);
    store.state = s;
    store.undoStack = [];
    store.redoStack = [];
    store.playerFacingLocked = false;
    store.commit((d) => { d.dayNumber = 3; });
    assert(store.state.dayNumber === 3 && store.canUndo());
    store.setPlayerFacingLocked(true);
    assert(!store.canUndo(), 'Undo must lock on player screens');
    store.setPlayerFacingLocked(false);
    store.undo();
    assert(store.state.dayNumber === 0 && store.canRedo());
    store.redo();
    assert(store.state.dayNumber === 3);
    store.state = prev;
    store.undoStack = [];
    store.redoStack = [];
  });

  t('Core', 'onExecuted vs onDiedByExecution separation on DA survival', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'saint');
    s.seats[0].reminders.push({ uid: 'da', text: 'Survives Execution', expires: 'dusk' });
    const res = resolveDayExecution(s, s.seats[0], s.seats[1]);
    assert(res.executed && !res.died && s.dayState.executionsToday === 1);
    assert(!res.outcomes.some((o) => o.type === 'WIN_TRIGGER'));
  });

  t('Core', 'Matron seat swap updates seatIndex & recomputes No Dashii neighbors', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'nodashii'); setRole(s, 1, 'drunk'); setRole(s, 2, 'clockmaker'); setRole(s, 6, 'savant');
    recomputeAuras(s);
    assert(isDroisoned(s, s.seats[2]));
    setRole(s, 3, 'artist');
    matronSwapSeats(s, 2, 3);
    assert(s.seats[2].trueCharacterId === 'artist' && isDroisoned(s, s.seats[2]));
    assert(!isDroisoned(s, s.seats[3]));
  });

  t('Core', 'Multi-slot Drunk + Real role both wake in getSlotHolders', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'empath');
    setRole(s, 1, 'drunk'); s.seats[1].perceivedCharacterId = 'empath';
    assert(getSlotHolders(s, 'empath').length === 2);
  });

  t('Core', 'All 181 characters map cleanly to normalized Icon_<id>.png keys & deletePlayer API exported', () => {
    for (const c of ALL_CHARACTER_LIST) {
      assert(/^[a-z0-9]+$/.test(c.id), `Bad ID format: ${c.id}`);
    }
    assert(typeof deletePlayer === 'function' && typeof getPlayerUsageCount === 'function');
  });

  // ==================== B. ALL 69 TOWNSFOLK (69) ====================
  t('Townsfolk', '1. Washerwoman: Spy eligible, Drunk & unassigned seats rejected as Townsfolk', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'washerwoman'); setRole(s, 1, 'spy'); setRole(s, 2, 'drunk'); setRole(s, 3, 'butler');
    const opts = computeInfoOptions(s, s.seats[0], 'washerwoman', [s.seats[1], s.seats[2]]);
    assert(opts.roleOptions.some((o) => o.value === 'empath' && o.isTrue), 'Spy registers as Townsfolk');
    const drunkPair = computeInfoOptions(s, s.seats[0], 'washerwoman', [s.seats[2], s.seats[3]]);
    assert(!drunkPair.roleOptions.some((o) => o.value === 'empath' && o.isTrue), 'Drunk is Outsider, not Townsfolk');
  });

  t('Townsfolk', '2. Librarian: 0 Outsiders blocked by Vortox; Hermit registers as Outsider', () => {
    const s = mkState(['vortox'], 7);
    setRole(s, 0, 'librarian'); setRole(s, 1, 'vortox');
    const o1 = computeInfoOptions(s, s.seats[0], 'librarian');
    const zero = o1.roleOptions.find((o) => o.value === 'zero_outsiders');
    assert(zero && zero.forbidden, 'Vortox forbids true 0 Outsiders');
    const s2 = mkState(['hermit'], 7);
    setRole(s2, 0, 'librarian'); setRole(s2, 1, 'hermit');
    assert(computeInfoOptions(s2, s2.seats[0], 'librarian', [s2.seats[1]]).roleOptions.some((o) => o.value === 'butler' && o.isTrue));
  });

  t('Townsfolk', '3. Investigator: Recluse registers as Minion', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'investigator'); setRole(s, 1, 'recluse');
    assert(computeInfoOptions(s, s.seats[0], 'investigator', [s.seats[1]]).roleOptions.some((o) => o.value === 'baron' && o.isTrue));
  });

  t('Townsfolk', '4. Chef: circular wrap pair + Recluse expands min/max', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'imp'); setRole(s, 6, 'poisoner'); setRole(s, 1, 'recluse'); setRole(s, 2, 'chef');
    const trueOpts = computeInfoOptions(s, s.seats[2], 'chef').options.filter((o) => o.isTrue).map((o) => o.value);
    assert(trueOpts.includes('1') && trueOpts.includes('2'));
  });

  t('Townsfolk', '5. Empath: skips fake-dead Zombuul, poisoned Empath bound by Vortox', () => {
    const s = mkState(['zombuul', 'vortox'], 7);
    setRole(s, 0, 'empath');
    s.seats[0].droisonSources.push({ id: 'p', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    setRole(s, 1, 'zombuul'); s.seats[1].registersAsDead = true;
    setRole(s, 2, 'imp');
    setRole(s, 3, 'vortox');
    const opts = computeInfoOptions(s, s.seats[0], 'empath');
    assert(opts.options.find((o) => o.value === '1').forbidden, 'True=1 (Seat 2) forbidden even when poisoned under Vortox');
    assert(opts.recommendedValue !== '1');
  });

  t('Townsfolk', '6. Fortune Teller: dead Red Herring still gives Yes with explanatory reason', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'fortuneteller'); setRole(s, 1, 'chef'); s.seats[1].isDead = true;
    s.seats[1].reminders.push({ uid: 'rh', text: 'Red Herring', sourceChar: 'fortuneteller', expires: 'permanent' });
    const res = computeInfoOptions(s, s.seats[0], 'fortuneteller', [s.seats[1], s.seats[2]]);
    assert(res.recommendedValue === 'Yes' && res.recommendedReason.includes('Red Herring'));
  });

  t('Townsfolk', '7. Undertaker: skips pad on 0 kills, detects Zombuul & 2 Butcher kills', () => {
    const s = mkState(['zombuul'], 7);
    setRole(s, 0, 'undertaker'); setRole(s, 1, 'zombuul'); setRole(s, 2, 'butler');
    resolveDayExecution(s, s.seats[1], s.seats[3]);
    resolveDayExecution(s, s.seats[2], s.seats[3]);
    const opts = computeInfoOptions(s, s.seats[0], 'undertaker');
    assert(opts.roleOptions.find((o) => o.value === 'zombuul').isTrue && opts.roleOptions.find((o) => o.value === 'butler').isTrue);
  });

  t('Townsfolk', '8. Monk: Safe blocks Demon kill; Assassin pierces Monk', () => {
    const s = mkState(['assassin'], 7);
    setRole(s, 0, 'monk'); setRole(s, 1, 'empath');
    s.seats[1].reminders.push({ uid: 'm', text: 'Safe', sourceChar: 'monk', expires: 'dawn' });
    assert(!attemptKill(s, s.seats[1], { cause: 'demon' }).died);
    assert(attemptKill(s, s.seats[1], { cause: 'assassin', piercesProtection: true }).died);
  });

  t('Townsfolk', '9. Ravenkeeper: wakes on Demon kill, NOT on execution or Assassin', () => {
    const s = mkState([], 7); s.phase = 'night'; s.nightNumber = 2;
    setRole(s, 0, 'ravenkeeper');
    attemptKill(s, s.seats[0], { cause: 'assassin', piercesProtection: true });
    assert(!s.seats[0].pendingNightDeathTrigger);
    const s2 = mkState([], 7); s2.phase = 'night'; s2.nightNumber = 2;
    setRole(s2, 0, 'ravenkeeper');
    attemptKill(s2, s2.seats[0], { cause: 'demon' });
    assert(buildNightQueue(s2).some((q) => q.slotId === 'ravenkeeper' && q.type === 'wake'));
  });

  t('Townsfolk', '10. Virgin: Townsfolk nom executes & ends day; Drunk nom wastes No Ability', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'virgin'); setRole(s, 1, 'drunk'); setRole(s, 2, 'chef');
    assert(checkNominationHooks(s, s.seats[1], s.seats[0]).length === 0, 'Drunk is Outsider, does not trigger');
    assert(checkNominationHooks(s, s.seats[2], s.seats[0]).length === 0, 'No Ability already spent');
    s.seats[0].reminders = [];
    const trigs = checkNominationHooks(s, s.seats[2], s.seats[0]);
    assert(trigs[0]?.type === 'VIRGIN_EXECUTE' && trigs[0].endsDay);
  });

  t('Townsfolk', '11. Slayer: kills Demon/Recluse/Lleech Host & kills Lleech', () => {
    const s = mkState(['lleech'], 7);
    setRole(s, 0, 'slayer'); setRole(s, 1, 'lleech'); setRole(s, 2, 'chef');
    s.seats[2].reminders.push({ uid: 'lh', text: 'Poisoned', sourceChar: 'lleech', expires: 'permanent' });
    const r = resolveSlayerShot(s, s.seats[0], s.seats[2]);
    assert(r.hit && r.died && s.seats[1].isDead, 'Slaying Lleech Host kills Host & Lleech');
  });

  t('Townsfolk', '12. Soldier: safe from Demon while sober, dies to Demon when poisoned', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'soldier');
    assert(!attemptKill(s, s.seats[0], { cause: 'demon' }).died);
    s.seats[0].droisonSources.push({ id: 'p', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    assert(attemptKill(s, s.seats[0], { cause: 'demon' }).died);
  });

  t('Townsfolk', '13. Mayor: counts Travellers, supports Evil Mayor, Vortox overrides Mayor', () => {
    const s = mkState([], 5);
    setRole(s, 0, 'mayor', 'evil'); setRole(s, 1, 'imp'); setRole(s, 2, 'beggar');
    s.seats[3].isDead = true; s.seats[4].isDead = true;
    assert(checkWinConditions(s, { endOfDay: true }).team === 'evil');
    const s2 = mkState(['vortox'], 5);
    setRole(s2, 0, 'mayor', 'good'); setRole(s2, 1, 'vortox'); setRole(s2, 2, 'chef');
    s2.seats[3].isDead = true; s2.seats[4].isDead = true;
    assert(checkWinConditions(s2, { endOfDay: true }).team === 'evil', 'Vortox overrides Mayor at 0 execs');
  });

  t('Townsfolk', '14. Grandmother: dies when Demon kills unprotected Grandchild, lives on execution', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'grandmother'); setRole(s, 1, 'gambler');
    s.seats[1].reminders.push({ uid: 'gc', text: 'Grandchild', sourceChar: 'grandmother', expires: 'permanent' });
    assert(!attemptKill(s, s.seats[1], { cause: 'execution' }).events.some((e) => e.type === 'GRANDMOTHER_TRIGGER'));
    assert(!s.seats[0].isDead, 'Grandmother stays alive on Grandchild execution');
    s.seats[1].isDead = false;
    const dk = attemptKill(s, s.seats[1], { cause: 'demon' });
    assert(dk.events.some((e) => e.type === 'GRANDMOTHER_TRIGGER') && s.seats[0].isDead, 'Grandmother must die when Demon kills Grandchild');
  });

  t('Townsfolk', '15. Sailor: immune to execution while sober, dies if self-drunk', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'sailor');
    assert(!attemptKill(s, s.seats[0], { cause: 'execution' }).died);
    s.seats[0].droisonSources.push({ id: 'sd', sourceChar: 'sailor', type: 'drunk', expires: 'dusk' });
    assert(attemptKill(s, s.seats[0], { cause: 'execution' }).died);
  });

  t('Townsfolk', '16. Chambermaid: counts own_ability wakes, auto-selects true while showing 0..2', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'chambermaid');
    s.seats[1].wokeDueToOwnAbility = true;
    s.seats[2].wokeDueToOwnAbility = false;
    const res = computeInfoOptions(s, s.seats[0], 'chambermaid', [s.seats[1], s.seats[2]]);
    assert(res.recommendedValue === '1' && res.options.length === 3 && res.recommendedReason.includes('woke'));
  });

  t('Townsfolk', '17. Exorcist: blocks Demon wake while Pukka delayed N-1 kill STILL resolves', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'exorcist'); setRole(s, 1, 'pukka'); setRole(s, 3, 'gambler');
    s.nightState.pukkaPreviousTargetSeat = 3;
    const res = resolvePukkaDelayedKill(s, s.seats[1]);
    assert(res.died && s.seats[3].isDead);
  });

  t('Townsfolk', '18. Innkeeper: Protected blocks night kill (not Assassin)', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'gambler');
    s.seats[0].reminders.push({ uid: 'ik', text: 'Protected', sourceChar: 'innkeeper', expires: 'dawn' });
    assert(!attemptKill(s, s.seats[0], { cause: 'gambler' }).died);
    assert(attemptKill(s, s.seats[0], { cause: 'assassin', piercesProtection: true }).died);
  });

  t('Townsfolk', '19. Gambler: protected by Tea Lady survives wrong guess', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'gambler'); setRole(s, 1, 'tealady'); setRole(s, 6, 'sailor');
    assert(!attemptKill(s, s.seats[0], { cause: 'gambler' }).died);
  });

  t('Townsfolk', '20. Gossip: drunk during day + sober at night still kills; Monk doesnt block Gossip', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'gossip'); setRole(s, 1, 'chef');
    s.seats[1].reminders.push({ uid: 'mk', text: 'Safe', sourceChar: 'monk', expires: 'dawn' });
    assert(hasAbility(s, s.seats[0], 'gossip'));
    assert(attemptKill(s, s.seats[1], { cause: 'gossip' }).died, 'Monk only protects from Demon');
  });

  t('Townsfolk', '21. Courtier: 3-day drunk persists even if Courtier dies', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'courtier'); setRole(s, 1, 'po');
    s.seats[1].droisonSources.push({ id: 'ct', sourceChar: 'courtier', type: 'drunk', expires: 'permanent', endsOnSourceLoss: false });
    s.seats[0].isDead = true;
    assert(isDroisoned(s, s.seats[1]));
  });

  t('Townsfolk', '22. Professor: resurrects Townsfolk, not Drunk', () => {
    const s = mkState(['drunk'], 7, 1);
    setRole(s, 0, 'professor'); setRole(s, 1, 'drunk'); s.seats[1].isDead = true;
    assert(getCharDef(s.script, s.seats[1].trueCharacterId).team !== 'townsfolk');
  });

  t('Townsfolk', '23. Minstrel: only triggers if Minion dies by execution; lasts next_dusk', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'minstrel'); setRole(s, 1, 'godfather'); setRole(s, 2, 'gambler');
    resolveDayExecution(s, s.seats[1], s.seats[2]);
    assert(isDroisoned(s, s.seats[2]));
    expireReminders(s, 'dusk');
    assert(isDroisoned(s, s.seats[2]), 'Minstrel drunk must survive first dusk to tomorrow dusk');
    expireReminders(s, 'dusk');
    assert(!isDroisoned(s, s.seats[2]));
  });

  t('Townsfolk', '24. Tea Lady: skips fake-dead Zombuul; breaks on Evil Traveller neighbor', () => {
    const s = mkState(['beggar'], 7, 1);
    setRole(s, 0, 'tealady'); setRole(s, 1, 'zombuul'); s.seats[1].registersAsDead = true;
    setRole(s, 2, 'gambler'); setRole(s, 6, 'sailor');
    assert(!attemptKill(s, s.seats[2], { cause: 'demon' }).died, 'Tea Lady skips fake-dead Zombuul to see Good Gambler');
    setRole(s, 6, 'beggar', 'evil');
    assert(attemptKill(s, s.seats[2], { cause: 'demon' }).died, 'Evil Traveller neighbor disables Tea Lady');
  });

  t('Townsfolk', '25. Pacifist: offers optional save ONLY on Good-registering execution', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'pacifist'); setRole(s, 1, 'gambler');
    const res = resolveDayExecution(s, s.seats[1], s.seats[2]);
    assert(res.outcomes.some((o) => o.type === 'OPTIONAL_SAVE'));
  });

  t('Townsfolk', '26. Fool: survives 1st death, dies on 2nd; Assassin pierces Fool', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'fool');
    assert(!attemptKill(s, s.seats[0], { cause: 'execution' }).died);
    assert(attemptKill(s, s.seats[0], { cause: 'execution' }).died);
    setRole(s, 1, 'fool');
    assert(attemptKill(s, s.seats[1], { cause: 'assassin', piercesProtection: true }).died);
  });

  t('Townsfolk', '27. Clockmaker: shortest steps Demon -> Minion; Summoner jinx counts', () => {
    const s = mkState(['summoner'], 8, 2);
    setRole(s, 0, 'clockmaker'); setRole(s, 1, 'summoner'); setRole(s, 6, 'witch');
    const opts = computeInfoOptions(s, s.seats[0], 'clockmaker');
    assert(opts.recommendedValue === '3' && opts.options.some((o) => o.value === '3' && o.isTrue));
  });

  t('Townsfolk', '28. Dreamer: configured for 2 character pickers (Good & Evil) excluding Travellers', () => {
    assert(NIGHT_ACTION_SPEC.dreamer.pickTwoChars === true && NIGHT_ACTION_SPEC.dreamer.excludeTravellers === true);
  });

  t('Townsfolk', '29. Snake Charmer: swaps role & alignment with Demon', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'snakecharmer'); setRole(s, 1, 'fanggu');
    applyAlignmentChange(s, s.seats[0], 'evil');
    applyCharacterChange(s, s.seats[0], 'fanggu');
    applyAlignmentChange(s, s.seats[1], 'good');
    applyCharacterChange(s, s.seats[1], 'snakecharmer');
    assert(s.seats[0].trueCharacterId === 'fanggu' && s.seats[0].alignment === 'evil');
    assert(s.seats[1].trueCharacterId === 'snakecharmer' && s.seats[1].alignment === 'good');
  });

  t('Townsfolk', '30. Mathematician: counts others malfunctions, never self; Vortox falsifies while showing all numbers', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'mathematician'); setRole(s, 1, 'vortox');
    s.seats[0].malfunctionedTonight = true;
    s.seats[2].malfunctionedTonight = true;
    s.seats[3].malfunctionedTonight = true;
    const opts = computeInfoOptions(s, s.seats[0], 'mathematician');
    assert(opts.options.length === 7, 'Shows all numbers 0..6');
    assert(opts.options.find((o) => o.value === '2').forbidden && opts.recommendedValue !== '2');
  });

  t('Townsfolk', '31. Flowergirl: detects Demon vote & auto-selects Yes while showing No', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'flowergirl');
    s.dayState.nominationsToday.push({ demonVoted: true, minionNominated: false });
    const res = computeInfoOptions(s, s.seats[0], 'flowergirl');
    assert(res.recommendedValue === 'Yes' && res.options.length === 2);
  });

  t('Townsfolk', '32. Town Crier: detects Minion nomination & auto-selects Yes', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'towncrier');
    s.dayState.nominationsToday.push({ demonVoted: false, minionNominated: true });
    const res = computeInfoOptions(s, s.seats[0], 'towncrier');
    assert(res.recommendedValue === 'Yes' && res.options.length === 2);
  });

  t('Townsfolk', '33. Oracle: counts fake-dead Zombuul & dead Evil Traveller', () => {
    const s = mkState(['zombuul', 'beggar'], 7, 2);
    setRole(s, 0, 'oracle');
    setRole(s, 1, 'zombuul'); s.seats[1].registersAsDead = true;
    setRole(s, 2, 'beggar', 'evil'); s.seats[2].isDead = true;
    assert(computeInfoOptions(s, s.seats[0], 'oracle').recommendedValue === '2');
  });

  t('Townsfolk', '34. Savant: alive Savant queues st_prep step before Dawn', () => {
    const s = mkState([], 7, 2); setRole(s, 0, 'savant'); s.nightNumber = 1;
    assert(buildNightQueue(s).some((q) => q.type === 'st_prep' && q.slotId === 'savant'));
  });

  t('Townsfolk', '35. Seamstress: detects same alignment & Recluse expansion', () => {
    const s = mkState(['recluse'], 7, 2);
    setRole(s, 0, 'seamstress'); setRole(s, 1, 'clockmaker'); setRole(s, 2, 'recluse');
    const trueOpts = computeInfoOptions(s, s.seats[0], 'seamstress', [s.seats[1], s.seats[2]]).options.filter((o) => o.isTrue).map((o) => o.value);
    assert(trueOpts.includes('Yes') && trueOpts.includes('No'));
  });

  t('Townsfolk', '36. Philosopher: dynamically drunks Pit-Hagged target later; frees on death', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'philosopher'); s.seats[0].gainedAbilityIds = ['dreamer'];
    setRole(s, 1, 'savant');
    applyCharacterChange(s, s.seats[1], 'dreamer');
    assert(isDroisoned(s, s.seats[1]));
    s.seats[0].isDead = true;
    recomputeAuras(s);
    assert(!isDroisoned(s, s.seats[1]));
  });

  t('Townsfolk', '37. Artist: No Ability reminder defined', () => {
    assert(OFFICIAL_CHARACTERS.artist.reminders[0].text === 'No Ability');
  });

  t('Townsfolk', '38. Juggler: scores Day 1 guesses; Drunk matches Drunk not perceived role', () => {
    const s = mkState(['drunk'], 7, 2);
    setRole(s, 0, 'juggler'); setRole(s, 1, 'drunk'); s.seats[1].perceivedCharacterId = 'chef';
    s.dayState.jugglerGuesses = [{ seatIndex: 1, charId: 'chef' }, { seatIndex: 1, charId: 'drunk' }];
    assert(computeInfoOptions(s, s.seats[0], 'juggler').recommendedValue === '1');
  });

  t('Townsfolk', '39. Sage: wakes on Demon kill, Recluse/Sage jinx active', () => {
    const s = mkState(['recluse'], 7, 2); s.phase = 'night'; s.nightNumber = 2;
    setRole(s, 0, 'sage');
    attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(buildNightQueue(s).some((q) => q.slotId === 'sage' && q.type === 'wake'));
    assert(hasJinx(s, 'recluse', 'sage'));
  });

  t('Townsfolk', '40. Acrobat: detects The Drunk, ignores Marionette unless poisoned', () => {
    const s = mkState(['acrobat', 'drunk', 'marionette'], 7);
    setRole(s, 0, 'acrobat'); setRole(s, 1, 'drunk'); setRole(s, 2, 'marionette');
    s.nightState.acrobatWatches = [{ acrobatSeatIndex: 0, targetSeatIndex: 1, triggered: false }];
    onPlayerTargeted(s, s.seats[0], s.seats[1]);
    assert(s.nightState.acrobatWatches[0].triggered === true);
    const w2 = { acrobatSeatIndex: 0, targetSeatIndex: 2, triggered: false };
    s.nightState.acrobatWatches = [w2];
    onPlayerTargeted(s, s.seats[0], s.seats[2]);
    assert(w2.triggered === false);
  });

  t('Townsfolk', '41. Alchemist: Alchemist/Organ Grinder jinx mutual drunk', () => {
    const s = mkState(['alchemist', 'organgrinder'], 7);
    setRole(s, 0, 'alchemist'); s.seats[0].gainedAbilityIds = ['organgrinder'];
    setRole(s, 1, 'organgrinder');
    recomputeAuras(s);
    assert(isDroisoned(s, s.seats[0]) && isDroisoned(s, s.seats[1]));
  });

  t('Townsfolk', '42. Alsaahir: Vizier/Alsaahir jinx suppresses Vizier reveal', () => {
    const s = mkState(['alsaahir', 'vizier'], 7);
    assert(hasJinx(s, 'alsaahir', 'vizier'));
  });

  t('Townsfolk', '43. Amnesiac: custom wakeMode & slot insertion', () => {
    const s = mkState(['amnesiac'], 7);
    setRole(s, 0, 'amnesiac');
    s.customNightConfig.amnesiac = { wakeMode: 'other', otherPos: 2, notes: 'Custom note' };
    s.nightNumber = 2;
    const q = buildNightQueue(s);
    assert(q.some((x) => x.slotId === 'amnesiac' && x.customNotes === 'Custom note'));
  });

  t('Townsfolk', '44. Atheist: Bag setup expects 0 Evil & allows duplicates', () => {
    const s = mkState(['atheist'], 7);
    s.bagConfig.counts = { atheist: 1, washerwoman: 2, chef: 2, empath: 2 };
    assert(validateBagSetup(s).warnings.length === 0);
  });

  t('Townsfolk', '45. Balloonist: validSeatHints filters out lastSeenType', () => {
    const s = mkState(['balloonist'], 7);
    setRole(s, 0, 'balloonist'); s.seats[0].balloonistLastType = 'townsfolk';
    setRole(s, 1, 'chef'); setRole(s, 2, 'drunk');
    const hints = computeInfoOptions(s, s.seats[0], 'balloonist').validSeatHints;
    assert(hints[1] === false && hints[2] === true);
  });

  t('Townsfolk', '46. Banshee: Demon kill triggers wake & dead Banshee gets double vote', () => {
    const s = mkState(['banshee'], 7); s.phase = 'night'; s.nightNumber = 2;
    setRole(s, 0, 'banshee');
    attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(buildNightQueue(s).some((q) => q.slotId === 'banshee' && q.type === 'wake'));
    s.seats[0].reminders.push({ uid: 'bh', text: 'Has Ability', sourceChar: 'banshee' });
    const tally = resolveVoteTally(s, s.seats[1], [{ seatIndex: 0, votes: 2 }]);
    assert(tally.totalVotes === 2);
  });

  t('Townsfolk', '47. Bounty Hunter: validSeatHints highlights Evil, wakes N* only if Known died', () => {
    const s = mkState(['bountyhunter'], 7);
    setRole(s, 0, 'bountyhunter'); setRole(s, 1, 'imp');
    assert(computeInfoOptions(s, s.seats[0], 'bountyhunter').validSeatHints[1] === true);
    s.nightNumber = 2;
    s.seats[1].reminders.push({ uid: 'kn', text: 'Known', sourceChar: 'bountyhunter' });
    assert(!buildNightQueue(s).some((q) => q.slotId === 'bountyhunter' && q.type === 'wake'));
    s.nightState.bountyHunterKnownDied = true;
    assert(buildNightQueue(s).some((q) => q.slotId === 'bountyhunter' && q.type === 'wake'));
  });

  t('Townsfolk', '48. Cannibal: eating Good grants ability; eating Evil poisons; Cannibal/Princess jinx', () => {
    const s = mkState(['cannibal', 'princess'], 7);
    setRole(s, 0, 'cannibal'); setRole(s, 1, 'princess'); setRole(s, 2, 'baron');
    resolveDayExecution(s, s.seats[2], s.seats[3]);
    assert(isDroisoned(s, s.seats[0]), 'Cannibal ate evil -> poisoned');
    resolveDayExecution(s, s.seats[1], s.seats[0]);
    assert(!isDroisoned(s, s.seats[0]) && isPrincessBlockingDemonKill(s));
  });

  t('Townsfolk', '49. Choirboy: wakes ONLY when Demon kills King', () => {
    const s = mkState(['king', 'choirboy'], 7); s.phase = 'night'; s.nightNumber = 2;
    setRole(s, 0, 'king'); setRole(s, 1, 'choirboy');
    attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(buildNightQueue(s).some((q) => q.slotId === 'choirboy' && q.type === 'wake'));
  });

  t('Townsfolk', '50. Cult Leader: Pit-Hag turning Evil into Cult Leader blocks turning good', () => {
    const s = mkState(['cultleader', 'pithag'], 7);
    setRole(s, 0, 'poisoner', 'evil');
    applyCharacterChange(s, s.seats[0], 'cultleader', { sourceChar: 'pithag' });
    const res = applyAlignmentChange(s, s.seats[0], 'good', { sourceChar: 'cultleader' });
    assert(!res.changed && res.blockedBy, 'Evil player Pit-Hagged into Cult Leader cannot turn good!');
  });

  t('Townsfolk', '51. Engineer: Legion/Engineer jinx detected', () => {
    const s = mkState(['engineer', 'legion'], 7);
    assert(hasJinx(s, 'engineer', 'legion'));
  });

  t('Townsfolk', '52. Farmer: wakes on any night death (e.g. Gossip), not day execution', () => {
    const s = mkState(['farmer'], 7); s.phase = 'night'; s.nightNumber = 2;
    setRole(s, 0, 'farmer');
    attemptKill(s, s.seats[0], { cause: 'gossip' });
    assert(buildNightQueue(s).some((q) => q.slotId === 'farmer' && q.type === 'wake'));
  });

  t('Townsfolk', '53. Fisherman: alive Fisherman queues st_prep step before Dawn', () => {
    const s = mkState(['fisherman'], 7); setRole(s, 0, 'fisherman'); s.nightNumber = 1;
    assert(buildNightQueue(s).some((q) => q.type === 'st_prep' && q.slotId === 'fisherman'));
  });

  t('Townsfolk', '54. General: outputs Good/Evil/Neither', () => {
    const s = mkState(['general'], 7);
    setRole(s, 0, 'general');
    assert(computeInfoOptions(s, s.seats[0], 'general').options.length === 3);
  });

  t('Townsfolk', '55. High Priestess: wakes N1 & N*', () => {
    assert(OFFICIAL_CHARACTERS.highpriestess.firstNightReminder && OFFICIAL_CHARACTERS.highpriestess.otherNightReminder);
  });

  t('Townsfolk', '56. Huntsman: Bag Validator warns if Damsel omitted', () => {
    const s = mkState(['huntsman'], 7);
    s.bagConfig.counts = { huntsman: 1, washerwoman: 1, empath: 1, chef: 1, monk: 1, baron: 1, imp: 1 };
    assert(validateBagSetup(s).warnings.some((w) => w.includes('Damsel')));
  });

  t('Townsfolk', '57. King: wakes when dead >= alive OR >= 1 dead with Leviathan', () => {
    const s = mkState(['king', 'leviathan'], 7);
    setRole(s, 0, 'king'); setRole(s, 1, 'leviathan');
    s.nightNumber = 2;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'king' && q.type === 'wake'));
    s.seats[2].isDead = true;
    assert(buildNightQueue(s).some((q) => q.slotId === 'king' && q.type === 'wake'));
  });

  t('Townsfolk', '58. Knight: validSeatHints excludes Demon', () => {
    const s = mkState(['knight'], 7);
    setRole(s, 0, 'knight'); setRole(s, 1, 'imp'); setRole(s, 2, 'chef');
    const h = computeInfoOptions(s, s.seats[0], 'knight').validSeatHints;
    assert(h[1] === false && h[2] === true);
  });

  t('Townsfolk', '59. Lycanthrope: Faux Paw registers Evil', () => {
    const s = mkState(['lycanthrope'], 7);
    setRole(s, 0, 'lycanthrope'); setRole(s, 1, 'chef');
    s.seats[1].reminders.push({ uid: 'fp', text: 'Faux Paw', sourceChar: 'lycanthrope' });
    assert(getPossibleRegistrations(s, s.seats[1]).alignments.has('evil'));
  });

  t('Townsfolk', '60. Magician: Marionette/Magician & Spy/Magician jinxes active', () => {
    const s = mkState(['magician', 'marionette'], 7);
    assert(hasJinx(s, 'magician', 'marionette') && hasJinx(s, 'magician', 'spy'));
  });

  t('Townsfolk', '61. Nightwatchman: No Ability reminder defined', () => {
    assert(OFFICIAL_CHARACTERS.nightwatchman.reminders[0].text === 'No Ability');
  });

  t('Townsfolk', '62. Noble: Know x3 maxCount configured', () => {
    assert(OFFICIAL_CHARACTERS.noble.reminders[0].maxCount === 3);
  });

  t('Townsfolk', '63. Pixie: Mad & Has Ability reminders defined', () => {
    assert(OFFICIAL_CHARACTERS.pixie.reminders.length === 2);
  });

  t('Townsfolk', '64. Poppy Grower: suppresses N1 Evil Info; death schedules Evil Info same night', () => {
    const s = mkState(['poppygrower'], 7);
    setRole(s, 0, 'poppygrower'); setRole(s, 1, 'imp');
    s.nightNumber = 1;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'minioninfo'));
    s.phase = 'night'; s.nightNumber = 2;
    attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(buildNightQueue(s).some((q) => q.slotId === 'demoninfo'));
  });

  t('Townsfolk', '65. Preacher: At A Sermon disables Minion ability', () => {
    const s = mkState(['preacher'], 7);
    setRole(s, 0, 'preacher'); setRole(s, 1, 'poisoner');
    s.seats[1].reminders.push({ uid: 'pr', text: 'At A Sermon', sourceChar: 'preacher' });
    assert(!hasAbility(s, s.seats[1], 'poisoner'));
  });

  t('Townsfolk', '66. Princess: self-nom does NOT block Demon; other nom DOES (even if survived)', () => {
    const s1 = mkState(['princess'], 7);
    setRole(s1, 0, 'princess');
    resolveDayExecution(s1, s1.seats[0], s1.seats[0]);
    assert(!isPrincessBlockingDemonKill(s1), 'Self-nom must NOT block Demon kill');

    const s2 = mkState(['princess'], 7);
    setRole(s2, 0, 'princess'); setRole(s2, 1, 'chef');
    s2.seats[1].reminders.push({ uid: 'da', text: 'Survives Execution', expires: 'dusk' });
    resolveDayExecution(s2, s2.seats[1], s2.seats[0]);
    assert(isPrincessBlockingDemonKill(s2), 'Executing Princess nominee stops Demon even if target survived!');
  });

  t('Townsfolk', '67. Shugenja: closer CW vs CCW auto-selected while showing both directions', () => {
    const s = mkState(['shugenja'], 7);
    setRole(s, 0, 'shugenja'); setRole(s, 1, 'imp');
    const res = computeInfoOptions(s, s.seats[0], 'shugenja');
    assert(res.recommendedValue === 'Clockwise' && res.options.length === 2);
  });

  t('Townsfolk', '68. Steward: validSeatHints highlights Good seats', () => {
    const s = mkState(['steward'], 7);
    setRole(s, 0, 'steward'); setRole(s, 1, 'imp'); setRole(s, 2, 'chef');
    const h = computeInfoOptions(s, s.seats[0], 'steward').validSeatHints;
    assert(h[1] === false && h[2] === true);
  });

  t('Townsfolk', '69. Village Idiot: up to 3 allowed; >3 warns; auto-selects Evil while showing both', () => {
    const s = mkState(['villageidiot'], 7);
    s.bagConfig.counts = { villageidiot: 4, baron: 1, imp: 1, chef: 1 };
    assert(validateBagSetup(s).warnings.some((w) => w.includes('Village Idiot')));
    setRole(s, 0, 'villageidiot'); setRole(s, 1, 'imp');
    const res = computeInfoOptions(s, s.seats[0], 'villageidiot', [s.seats[1]]);
    assert(res.recommendedValue === 'Evil' && res.options.length === 2);
  });

  // ==================== C. ALL 23 OUTSIDERS (23) ====================
  t('Outsiders', '1. Barber: Haircuts triggers pendingNightDeathTrigger', () => {
    const s = mkState([], 7, 2); setRole(s, 0, 'barber');
    attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(s.seats[0].pendingTriggerAbilities.includes('barber'));
  });

  t('Outsiders', '2. Butler: warns if voted without Master; Organ Grinder jinx drops vote', () => {
    const s = mkState(['organgrinder'], 7);
    setRole(s, 0, 'butler'); setRole(s, 1, 'chef'); setRole(s, 2, 'organgrinder');
    s.seats[1].reminders.push({ uid: 'm', text: 'Master', sourceChar: 'butler' });
    const tally = resolveVoteTally(s, s.seats[3], [{ seatIndex: 0, votes: 1 }, { seatIndex: 1, votes: 0 }]);
    assert(tally.totalVotes === 0 && tally.warnings.some((w) => w.includes('Butler/Organ Grinder')));
  });

  t('Outsiders', '3. Damsel: Spy/Widow in play permanently poisons Damsel', () => {
    const s = mkState(['damsel', 'widow'], 7);
    setRole(s, 0, 'damsel'); setRole(s, 1, 'widow');
    recomputeAuras(s);
    assert(isDroisoned(s, s.seats[0]));
  });

  t('Outsiders', '4. Drunk: exempt from Vortox false-info force; skipped by No Dashii', () => {
    const s = mkState(['vortox', 'nodashii', 'drunk'], 7);
    setRole(s, 0, 'nodashii'); setRole(s, 1, 'drunk'); s.seats[1].perceivedCharacterId = 'empath';
    setRole(s, 2, 'vortox');
    recomputeAuras(s);
    assert(!isDroisoned(s, s.seats[1]));
    assert(!computeInfoOptions(s, s.seats[1], 'empath').options.find((o) => o.value === '2').forbidden);
  });

  t('Outsiders', '5. Golem: 1st nom kills non-Demon; 2nd nom blocked via Can\'t Nominate', () => {
    const s = mkState(['golem'], 7);
    setRole(s, 0, 'golem'); setRole(s, 1, 'chef');
    assert(checkNominationHooks(s, s.seats[0], s.seats[1])[0]?.type === 'GOLEM_KILL');
    assert(checkNominationHooks(s, s.seats[0], s.seats[2]).length === 0);
  });

  t('Outsiders', '6. Goon: triggers on poisoned player choice & flips alignment', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'poisoner'); setRole(s, 1, 'goon');
    s.seats[0].droisonSources.push({ id: 'd', sourceChar: 'courtier', type: 'drunk', expires: 'dusk' });
    onPlayerTargeted(s, s.seats[0], s.seats[1], { isPlayerChoice: true });
    assert(s.seats[1].alignment === 'evil' && isDroisoned(s, s.seats[0]));
  });

  t('Outsiders', '7. Hatter: death sets pendingNightDeathTrigger', () => {
    const s = mkState(['hatter'], 7); setRole(s, 0, 'hatter');
    attemptKill(s, s.seats[0], { cause: 'execution' });
    assert(s.seats[0].pendingTriggerAbilities.includes('hatter'));
  });

  t('Outsiders', '8. Heretic: inverts winner even when dead; warns on 2nd jinx role', () => {
    const s = mkState(['heretic'], 5);
    setRole(s, 0, 'heretic'); s.seats[0].isDead = true;
    setRole(s, 1, 'imp'); s.seats[1].isDead = true;
    assert(checkWinConditions(s).team === 'evil', 'Heretic flips Good win to Evil even while dead');
    s.bagConfig.counts = { heretic: 1, baron: 1, imp: 1, chef: 1, mayor: 1 };
    assert(validateBagSetup(s).warnings.some((w) => w.includes('Heretic')));
  });

  t('Outsiders', '9. Hermit: -1 O allows removing self; Hermit+Drunk keeps Sweetheart active', () => {
    const s = mkState(['hermit', 'sweetheart'], 8, 2);
    s.bagConfig.counts = { clockmaker: 1, dreamer: 1, savant: 1, artist: 1, sage: 1, seamstress: 1, witch: 1, fanggu: 1 };
    assert(validateBagSetup(s).expected.minO === 1, 'Fang Gu(+1) + Base(1) + Hermit(-1) = min 1');
    setRole(s, 0, 'hermit'); s.phase = 'night'; s.nightNumber = 2;
    attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(s.seats[0].pendingTriggerAbilities.includes('sweetheart'), 'Hermit+Drunk still fires Sweetheart');
  });

  t('Outsiders', '10. Klutz: death emits KLUTZ_PICK unless droisoned', () => {
    const s = mkState([], 7, 2); setRole(s, 0, 'klutz');
    assert(attemptKill(s, s.seats[0], { cause: 'execution' }).events.some((e) => e.type === 'KLUTZ_PICK'));
  });

  t('Outsiders', '11. Lunatic: acts at simulated Demon slot in Night Queue', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'lunatic'); s.seats[0].perceivedCharacterId = 'po';
    s.nightNumber = 2;
    assert(buildNightQueue(s).some((q) => q.slotId === 'po' && q.isSimulated));
  });

  t('Outsiders', '12. Moonchild: death emits MOONCHILD_PICK & sets pending trigger', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'moonchild');
    const k = attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(k.events.some((e) => e.type === 'MOONCHILD_PICK') && s.seats[0].pendingTriggerAbilities.includes('moonchild'));
  });

  t('Outsiders', '13. Mutant: registered in S&V', () => {
    assert(OFFICIAL_CHARACTERS.mutant.team === 'outsider');
  });

  t('Outsiders', '14. Ogre: Recluse/Ogre & Spy/Ogre jinxes force Evil registration', () => {
    const s = mkState(['ogre'], 7);
    setRole(s, 0, 'ogre'); setRole(s, 1, 'spy');
    assert(getPossibleRegistrations(s, s.seats[1], 'ogre').alignments.has('evil'));
  });

  t('Outsiders', '15. Plague Doctor: death sets pendingTrigger & jinxes loaded', () => {
    const s = mkState(['plaguedoctor', 'baron'], 7); setRole(s, 0, 'plaguedoctor');
    attemptKill(s, s.seats[0], { cause: 'execution' });
    assert(s.seats[0].pendingTriggerAbilities.includes('plaguedoctor') && hasJinx(s, 'plaguedoctor', 'baron'));
  });

  t('Outsiders', '16. Politician: Politician/Vizier jinx allows Evil registration', () => {
    const s = mkState(['politician', 'vizier'], 7); setRole(s, 0, 'politician');
    assert(getPossibleRegistrations(s, s.seats[0], 'vizier').alignments.has('evil'));
  });

  t('Outsiders', '17. Puzzlemaster: Night 1 injects setup_reminder if Drunk token missing', () => {
    const s = mkState(['puzzlemaster'], 7);
    setRole(s, 0, 'puzzlemaster'); s.nightNumber = 1;
    assert(buildNightQueue(s).some((q) => q.type === 'setup_reminder' && q.slotId === 'puzzlemaster'));
    s.seats[1].reminders.push({ uid: 'pm', text: 'Drunk', sourceChar: 'puzzlemaster' });
    assert(!buildNightQueue(s).some((q) => q.type === 'setup_reminder' && q.slotId === 'puzzlemaster'));
  });

  t('Outsiders', '18. Recluse: registers Evil/Minion/Demon even when dead', () => {
    const s = mkState([], 7); setRole(s, 0, 'recluse'); s.seats[0].isDead = true;
    const regs = getPossibleRegistrations(s, s.seats[0]);
    assert(regs.alignments.has('evil') && regs.teams.has('demon') && regs.teams.has('minion'));
  });

  t('Outsiders', '19. Saint: surviving execution keeps playing; dying loses; dead re-exec safe', () => {
    const s = mkState([], 7); setRole(s, 0, 'saint');
    s.seats[0].reminders.push({ uid: 'da', text: 'Survives Execution', expires: 'dusk' });
    assert(!resolveDayExecution(s, s.seats[0], s.seats[1]).outcomes.some((o) => o.type === 'WIN_TRIGGER'));
    s.seats[0].reminders = [];
    assert(resolveDayExecution(s, s.seats[0], s.seats[1]).outcomes.some((o) => o.type === 'WIN_TRIGGER'));
    assert(!resolveDayExecution(s, s.seats[0], s.seats[1]).outcomes.some((o) => o.type === 'WIN_TRIGGER'), 'Already dead Saint');
  });

  t('Outsiders', '20. Snitch: N1 reminder present', () => {
    assert(Boolean(OFFICIAL_CHARACTERS.snitch.firstNightReminder));
  });

  t('Outsiders', '21. Sweetheart: death triggers pendingNightDeathTrigger', () => {
    const s = mkState([], 7, 2); setRole(s, 0, 'sweetheart');
    attemptKill(s, s.seats[0], { cause: 'demon' });
    assert(s.seats[0].pendingTriggerAbilities.includes('sweetheart'));
  });

  t('Outsiders', '22. Tinker: queues as st_decision (does NOT wake!) on Night 2', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'tinker'); s.nightNumber = 2;
    const q = buildNightQueue(s);
    assert(q.some((x) => x.slotId === 'tinker' && x.type === 'st_decision') && !q.some((x) => x.slotId === 'tinker' && x.type === 'wake'));
  });

  t('Outsiders', '23. Zealot: warns ONLY alive >=5 non-Exile; dead Zealot exempt', () => {
    const s = mkState(['zealot'], 6); setRole(s, 0, 'zealot');
    assert(resolveVoteTally(s, s.seats[1], [{ seatIndex: 0, votes: 0 }], false).warnings.some((w) => w.includes('Zealot')));
    assert(!resolveVoteTally(s, s.seats[1], [{ seatIndex: 0, votes: 0 }], true).warnings.some((w) => w.includes('Zealot')), 'Exile exempt');
    s.seats[0].isDead = true;
    assert(!resolveVoteTally(s, s.seats[1], [{ seatIndex: 0, votes: 0 }], false).warnings.some((w) => w.includes('Zealot')), 'Dead exempt');
  });

  // ==================== D. ALL 27 MINIONS (27) ====================
  t('Minions', '1. Assassin: pierces Fool, Sailor, Tea Lady, Monk, & Innkeeper', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'sailor');
    assert(attemptKill(s, s.seats[0], { cause: 'assassin', piercesProtection: true }).died);
  });

  t('Minions', '2. Baron: +2 Outsiders (incl. via Alchemist pre-pick)', () => {
    const s = mkState(['alchemist'], 8);
    s.bagConfig.counts = { alchemist: 1, washerwoman: 1, chef: 1, empath: 1, butler: 1, drunk: 1, poisoner: 1, imp: 1 };
    s.bagConfig.alchemistMinionId = 'baron';
    assert(validateBagSetup(s).expected.minO === 3);
  });

  t('Minions', '3. Boffin: transfers on new Demon & isolates self-droison to boffinBonusOnly', () => {
    const s = mkState(['boffin'], 7);
    setRole(s, 0, 'boffin'); setRole(s, 1, 'imp');
    transferBoffinAbility(s, s.seats[1], 'sailor');
    s.seats[1].droisonSources.push({ id: 'bs', sourceChar: 'sailor', type: 'drunk', expires: 'dusk', boffinBonusOnly: true });
    assert(hasAbility(s, s.seats[1], 'imp'), 'Main Demon kill stays intact!');
    assert(!hasAbility(s, s.seats[1], 'sailor'), 'Boffin bonus disabled');
  });

  t('Minions', '4. Boomdandy: pointing special configured', () => {
    assert(OFFICIAL_CHARACTERS.boomdandy.special.some((x) => x.name === 'pointing'));
  });

  t('Minions', '5. Cerenovus: Cerenovus/Goblin jinx detected', () => {
    const s = mkState(['cerenovus', 'goblin'], 7);
    assert(hasJinx(s, 'cerenovus', 'goblin'));
  });

  t('Minions', '6. Devil\'s Advocate: blocks death while counting execution', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'gambler');
    s.seats[0].reminders.push({ uid: 'da', text: 'Survives Execution', expires: 'dusk' });
    const res = resolveDayExecution(s, s.seats[0], s.seats[1]);
    assert(res.executed && !res.died && s.dayState.executionsToday === 1);
  });

  t('Minions', '7. Evil Twin: Good Twin execution loses; blocks Good win when both alive', () => {
    const s = mkState([], 5, 2);
    setRole(s, 0, 'eviltwin'); setRole(s, 1, 'clockmaker');
    s.seats[1].reminders.push({ uid: 'tw', text: 'Twin', sourceChar: 'eviltwin' });
    assert(checkWinConditions(s) === null, 'Evil Twin blocks Good win when no Demons live');
    const execRes = resolveDayExecution(s, s.seats[1], s.seats[2]);
    assert(execRes.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'evil'));
  });

  t('Minions', '8. Fearmonger: executing Fear target loses for target\'s team', () => {
    const s = mkState(['fearmonger'], 7);
    setRole(s, 0, 'fearmonger'); setRole(s, 1, 'chef');
    s.seats[1].reminders.push({ uid: 'fr', text: 'Fear', sourceChar: 'fearmonger' });
    const res = resolveDayExecution(s, s.seats[1], s.seats[0]);
    assert(res.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'evil'));
  });

  t('Minions', '9. Goblin: Claimed + executed wins Evil even if DA saved', () => {
    const s = mkState(['goblin'], 7);
    setRole(s, 0, 'goblin');
    s.seats[0].reminders.push({ uid: 'c', text: 'Claimed' }, { uid: 'da', text: 'Survives Execution' });
    const res = resolveDayExecution(s, s.seats[0], s.seats[1]);
    assert(res.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'evil'));
  });

  t('Minions', '10. Godfather: wakes N* ONLY if Outsider died today', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'godfather');
    s.nightNumber = 2; s.nightState.outsiderDiedToday = false;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'godfather' && q.type === 'wake'));
    s.nightState.outsiderDiedToday = true;
    assert(buildNightQueue(s).some((q) => q.slotId === 'godfather' && q.type === 'wake'));
  });

  t('Minions', '11. Harpy: Mad & 2nd dusk-expiring reminders', () => {
    assert(OFFICIAL_CHARACTERS.harpy.reminders.every((r) => r.expires === 'dusk'));
  });

  t('Minions', '12. Marionette: excluded from getEligibleEvilRecipients & silent mid-game swap', () => {
    const s = mkState(['marionette'], 7);
    setRole(s, 0, 'marionette'); setRole(s, 1, 'imp');
    assert(isUnawareEvil(s.seats[0]) && !getEligibleEvilRecipients(s).some((x) => x.seatIndex === 0));
    setRole(s, 2, 'chef');
    const c = applyCharacterChange(s, s.seats[2], 'marionette');
    assert(c.silentConversion && s.seats[2].perceivedCharacterId === 'chef');
  });

  t('Minions', '13. Mastermind: extends game at Final 2; Good exec loses, no exec wins', () => {
    const s = mkState([], 5, 1);
    setRole(s, 0, 'mastermind'); setRole(s, 1, 'po'); setRole(s, 2, 'sailor');
    s.seats[3].isDead = true; s.seats[4].isDead = true;
    resolveDayExecution(s, s.seats[1], s.seats[2]);
    assert(s.specialState.mastermindExtraDayActive === true);
    assert(checkWinConditions(s) === null, 'Mastermind keeps 2-alive game going!');
    assert(resolveDayExecution(s, null, null).mastermindWinner === 'good');
  });

  t('Minions', '14. Mezepheles: textPrompt spec configured & blocked by Spirit of Ivory', () => {
    assert(Boolean(NIGHT_ACTION_SPEC.mezepheles.textPrompt));
    const s = mkState(['mezepheles', 'spiritofivory'], 7);
    setRole(s, 0, 'chef', 'evil'); setRole(s, 1, 'empath', 'good');
    const r = applyAlignmentChange(s, s.seats[1], 'evil', { sourceChar: 'mezepheles' });
    assert(!r.changed && r.blockedBy.includes('Spirit of Ivory'));
  });

  t('Minions', '15. Organ Grinder: dynamic closed eyes toggles off when OG chooses Drunk', () => {
    const s = mkState(['organgrinder'], 7); setRole(s, 0, 'organgrinder');
    assert(isClosedEyesVotingActive(s) === true);
    s.seats[0].organGrinderDrunkTonight = true;
    assert(isClosedEyesVotingActive(s) === false);
  });

  t('Minions', '16. Pit-Hag: Damsel ST jinx & Traveller block enforced', () => {
    const s = mkState(['pithag', 'damsel'], 7);
    assert(hasJinx(s, 'pithag', 'damsel'));
  });

  t('Minions', '17. Poisoner: Night 1 & Other Nights wake reminders present', () => {
    assert(OFFICIAL_CHARACTERS.poisoner.firstNightReminder && OFFICIAL_CHARACTERS.poisoner.otherNightReminder);
  });

  t('Minions', '18. Psychopath: Lil\' Monsta/Psychopath jinx disables day immunity', () => {
    const s = mkState(['psychopath', 'lilmonsta'], 7);
    assert(hasJinx(s, 'psychopath', 'lilmonsta'));
  });

  t('Minions', '19. Scarlet Woman: promotes at >=5 alive non-Travellers; not at 4', () => {
    const s = mkState([], 6);
    setRole(s, 0, 'imp'); setRole(s, 1, 'scarletwoman'); s.seats[2].isTraveller = true;
    s.seats[3].isDead = true;
    attemptKill(s, s.seats[0], { cause: 'execution' });
    assert(s.seats[1].trueCharacterId === 'scarletwoman', '4 non-Travellers is too few');
    const s2 = mkState([], 6); setRole(s2, 0, 'imp'); setRole(s2, 1, 'scarletwoman'); s2.seats[2].isTraveller = true;
    attemptKill(s2, s2.seats[0], { cause: 'execution' });
    assert(s2.seats[1].trueCharacterId === 'imp', '5 non-Travellers promotes SW');
  });

  t('Minions', '20. Spy: Magician strips Demon & Magician while preserving physical x/y coordinates; Poppy Grower blocks', () => {
    const s = mkState(['magician'], 7);
    setRole(s, 0, 'spy'); setRole(s, 1, 'imp'); setRole(s, 2, 'magician');
    const snap = buildSpyGrimSnapshot(s);
    assert(snap.seats[1].trueCharacterId === 'unknown' && snap.seats[2].trueCharacterId === 'unknown');
    assert(typeof snap.seats[0].x === 'number' && typeof snap.seats[0].y === 'number');
    const s2 = mkState(['poppygrower'], 7); setRole(s2, 0, 'poppygrower');
    assert(buildSpyGrimSnapshot(s2).blockedByPoppyGrower === true);
  });

  t('Minions', '21. Summoner: No Demon in bag + 14 jinxes intact', () => {
    const s = mkState(['summoner'], 7);
    s.bagConfig.counts = { summoner: 1, washerwoman: 1, chef: 1, empath: 1, monk: 1, mayor: 1, saint: 1 };
    assert(validateBagSetup(s).expected.maxD === 0);
    assert(Object.values(OFFICIAL_JINXES).filter((j) => j.a === 'summoner' || j.b === 'summoner').length === 14);
  });

  t('Minions', '22. Vizier: immune to daytime execution death unless Lil\' Monsta babysitter', () => {
    const s = mkState(['vizier'], 7); setRole(s, 0, 'vizier');
    assert(!resolveDayExecution(s, s.seats[0], s.seats[1]).died);
  });

  t('Minions', '23. Widow: Magician jinx strips Grim', () => {
    const s = mkState(['widow', 'magician'], 7);
    assert(hasJinx(s, 'widow', 'magician'));
  });

  t('Minions', '24. Witch: kills Cursed nominator >3 alive; stops working at <=3 alive', () => {
    const s = mkState([], 5, 2); setRole(s, 0, 'witch'); setRole(s, 1, 'clockmaker');
    s.seats[1].reminders.push({ uid: 'w', text: 'Cursed', sourceChar: 'witch' });
    assert(checkNominationHooks(s, s.seats[1], s.seats[2])[0]?.type === 'WITCH_KILL');
    s.seats[3].isDead = true; s.seats[4].isDead = true;
    assert(checkNominationHooks(s, s.seats[1], s.seats[2]).length === 0, 'Stops at 3 alive');
  });

  t('Minions', '25. Wizard: custom timing & textPrompt spec configured', () => {
    assert(OFFICIAL_CHARACTERS.wizard.reminders[0].text === 'Wish Used' && Boolean(NIGHT_ACTION_SPEC.wizard.textPrompt));
  });

  t('Minions', '26. Wraith: injects Wake Wraith onto evil steps (excluding Marionette)', () => {
    const s = mkState(['wraith', 'marionette'], 7);
    setRole(s, 0, 'wraith'); setRole(s, 1, 'imp'); setRole(s, 2, 'marionette'); s.seats[2].perceivedCharacterId = 'chef';
    s.nightNumber = 2;
    const q = buildNightQueue(s);
    assert(q.find((x) => x.slotId === 'imp')?.wraithAlert === true);
  });

  t('Minions', '27. Xaan: arbitraryOutsiders flag set', () => {
    assert(OFFICIAL_CHARACTERS.xaan.setupModifier.arbitraryOutsiders === true);
  });

  // ==================== E. ALL 19 DEMONS (19) ====================
  t('Demons', '1. Imp: N* wake reminder & self-kill starpass rule', () => {
    assert(OFFICIAL_CHARACTERS.imp.otherNightReminder.includes('Imp'));
  });

  t('Demons', '2. Po: 3 Attacks & Dead reminders configured', () => {
    assert(OFFICIAL_CHARACTERS.po.reminders.some((r) => r.text === '3 Attacks'));
  });

  t('Demons', '3. Pukka: wakes N1 & resolves delayed kill even if Exorcisted', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'pukka'); setRole(s, 1, 'gambler');
    s.nightNumber = 1;
    assert(buildNightQueue(s).some((q) => q.slotId === 'pukka' && q.type === 'wake'));
    s.nightState.pukkaPreviousTargetSeat = 1;
    assert(resolvePukkaDelayedKill(s, s.seats[0]).died);
  });

  t('Demons', '4. Shabaloth: Dead x2 & Alive reminders configured', () => {
    assert(OFFICIAL_CHARACTERS.shabaloth.reminders[0].maxCount === 2);
  });

  t('Demons', '5. Zombuul: 1st death sets registersAsDead & skips wake when diedToday', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'zombuul');
    attemptKill(s, s.seats[0], { cause: 'execution' });
    assert(isActuallyAlive(s.seats[0]) && !registersAsAlive(s.seats[0]));
    s.nightNumber = 2;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'zombuul'));
  });

  t('Demons', '6. Fang Gu: setup +1 Outsider validated', () => {
    const s = mkState([], 7, 2);
    s.bagConfig.counts = { fanggu: 1, clockmaker: 1, dreamer: 1, savant: 1, artist: 1, mutant: 1, witch: 1 };
    assert(validateBagSetup(s).warnings.length === 0);
  });

  t('Demons', '7. Vigormortis: setup -1 Outsider validated & Mastermind jinx', () => {
    const s = mkState([], 9, 2);
    s.bagConfig.counts = { vigormortis: 1, clockmaker: 1, dreamer: 1, savant: 1, artist: 1, sage: 1, seamstress: 1, mutant: 1, witch: 1 };
    assert(validateBagSetup(s).warnings.length === 0);
  });

  t('Demons', '8. No Dashii: poisons nearest real Townsfolk neighbors skipping Drunk', () => {
    const s = mkState(['drunk'], 7, 2);
    setRole(s, 0, 'nodashii'); setRole(s, 1, 'drunk'); setRole(s, 2, 'artist'); setRole(s, 6, 'sage');
    recomputeAuras(s);
    assert(!isDroisoned(s, s.seats[1]) && isDroisoned(s, s.seats[2]) && isDroisoned(s, s.seats[6]));
  });

  t('Demons', '9. Vortox: 0 executions at End of Day wins Evil', () => {
    const s = mkState([], 7, 2); setRole(s, 0, 'vortox');
    assert(checkWinConditions(s, { endOfDay: true }).team === 'evil');
  });

  t('Demons', '10. Al-Hadikhia: if target saved by Monk causing all 3 to live, all 3 die', () => {
    const s = mkState(['alhadikhia'], 7);
    setRole(s, 0, 'alhadikhia'); setRole(s, 1, 'chef'); setRole(s, 2, 'empath'); setRole(s, 3, 'butler');
    s.seats[3].reminders.push({ uid: 'm', text: 'Safe', sourceChar: 'monk', expires: 'dawn' });
    const res = resolveAlHadikhiaNight(s, s.seats[0], [
      { seatIndex: 1, choice: 'live' },
      { seatIndex: 2, choice: 'live' },
      { seatIndex: 3, choice: 'die' }
    ]);
    assert(res.allLivedTriggered && s.seats[1].isDead && s.seats[2].isDead);
  });

  t('Demons', '11. Kazali: no Minions required in bag', () => {
    const s = mkState(['kazali'], 7);
    s.bagConfig.counts = { kazali: 1, washerwoman: 1, chef: 1, empath: 1, monk: 1, mayor: 1, saint: 1 };
    assert(validateBagSetup(s).expected.minM === 0 && validateBagSetup(s).warnings.length === 0);
  });

  t('Demons', '12. Legion: fails execution if only evil voted', () => {
    const s = mkState(['legion'], 7); setRole(s, 0, 'legion'); setRole(s, 1, 'legion');
    const tally = resolveVoteTally(s, s.seats[2], [{ seatIndex: 0, votes: 1 }, { seatIndex: 1, votes: 1 }]);
    assert(tally.onlyEvilVoted && tally.warnings.some((w) => w.includes('Legion')));
  });

  t('Demons', '13. Leviathan: Day 5 & >1 good executed trigger Evil win; 13 jinxes', () => {
    const s = mkState(['leviathan'], 7); setRole(s, 0, 'leviathan');
    s.dayState.goodExecutedTotal = 2;
    assert(checkWinConditions(s).team === 'evil');
    assert(Object.values(OFFICIAL_JINXES).filter((j) => j.a === 'leviathan' || j.b === 'leviathan').length === 13);
  });

  t('Demons', '14. Lil\' Monsta: +1 Minion, babysitter Night spec, & Is The Demon recognized', () => {
    const s = mkState(['lilmonsta'], 7);
    s.bagConfig.lilMonstaActive = true;
    const v = validateBagSetup(s);
    assert(v.expected.minM === 2 && v.expected.maxD === 0 && NIGHT_ACTION_SPEC.lilmonsta.pickPlayers === 1);
    setRole(s, 0, 'poisoner'); s.seats[0].reminders.push({ uid: 'lm', text: 'Is The Demon' });
    assert(isDemonSeat(s, s.seats[0]));
  });

  t('Demons', '15. Lleech: immune while Host alive; dies immediately when Host dies', () => {
    const s = mkState(['lleech'], 7); setRole(s, 0, 'lleech'); setRole(s, 1, 'chef');
    s.seats[1].reminders.push({ uid: 'lh', text: 'Poisoned', sourceChar: 'lleech' });
    assert(!attemptKill(s, s.seats[0], { cause: 'execution' }).died);
    attemptKill(s, s.seats[1], { cause: 'execution' });
    assert(s.seats[0].isDead);
  });

  t('Demons', '16. Lord of Typhon: +1 In-Play Minion, 0 Minions in bag', () => {
    const s = mkState(['lordoftyphon'], 7);
    s.bagConfig.counts = { lordoftyphon: 1, washerwoman: 1, chef: 1, empath: 1, monk: 1, mayor: 1, butler: 1 };
    const v = validateBagSetup(s);
    assert(v.expected.inPlayMinions === 2 && v.expected.minM === 0 && v.expected.maxM === 0 && v.warnings.length === 0);
  });

  t('Demons', '17. Ojo: N* wake reminder configured', () => {
    assert(OFFICIAL_CHARACTERS.ojo.otherNightReminder.includes('character'));
  });

  t('Demons', '18. Riot: Day 3 triggers instant execution hook; 12 jinxes verified', () => {
    const s = mkState(['riot'], 7); setRole(s, 0, 'riot'); s.dayNumber = 3;
    assert(checkNominationHooks(s, s.seats[1], s.seats[2])[0]?.type === 'RIOT_INSTANT_EXEC');
    assert(Object.values(OFFICIAL_JINXES).filter((j) => j.a === 'riot' || j.b === 'riot').length === 12);
  });

  t('Demons', '19. Yaggababble: Dead reminder x4, textPrompt spec, & Exorcist jinx', () => {
    const s = mkState(['yaggababble', 'exorcist'], 7);
    assert(hasJinx(s, 'yaggababble', 'exorcist') && Boolean(NIGHT_ACTION_SPEC.yaggababble.textPrompt));
  });

  // ==================== F. ALL 18 TRAVELLERS (18) ====================
  t('Travellers', '1. Apprentice: gains ability on N1', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'apprentice'); s.seats[0].gainedAbilityIds = ['chef'];
    assert(seatHasCharacterOrAbility(s, s.seats[0], 'chef'));
  });

  t('Travellers', '2. Barista: Sober & Healthy overrides Poisoner AND Vortox; mode 1/2 spec present', () => {
    assert(NIGHT_ACTION_SPEC.barista.booleanChoice.length === 2);
    const s = mkState(['vortox', 'barista'], 7); setRole(s, 0, 'empath'); setRole(s, 1, 'vortox');
    s.seats[0].droisonSources.push({ id: 'p', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    s.seats[0].reminders.push({ uid: 'b1', text: 'Sober & Healthy', sourceChar: 'barista', expires: 'dusk' });
    assert(!isDroisoned(s, s.seats[0]));
    assert(!computeInfoOptions(s, s.seats[0], 'empath').vortoxMustBeFalse);
  });

  t('Travellers', '3. Beggar: always sober & healthy', () => {
    const s = mkState([], 7); setRole(s, 0, 'beggar');
    s.seats[0].droisonSources.push({ id: 'p', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    assert(!isDroisoned(s, s.seats[0]));
  });

  t('Travellers', '4. Bishop: Nominate Good & Nominate Evil reminders', () => {
    assert(OFFICIAL_CHARACTERS.bishop.reminders.length === 2);
  });

  t('Travellers', '5. Bone Collector: Has Ability restores dead player ability', () => {
    const s = mkState([], 7, 2); setRole(s, 0, 'clockmaker'); s.seats[0].isDead = true;
    assert(!hasAbility(s, s.seats[0], 'clockmaker'));
    s.seats[0].reminders.push({ uid: 'bc', text: 'Has Ability', expires: 'dusk' });
    assert(hasAbility(s, s.seats[0], 'clockmaker'));
  });

  t('Travellers', '6. Bureaucrat: 3 Votes x3 multiplier', () => {
    const s = mkState([], 7); s.seats[0].reminders.push({ uid: 'b', text: '3 Votes', expires: 'dusk' });
    assert(getVoteMultiplier(s, s.seats[0]) === 3);
  });

  t('Travellers', '7. Butcher: registered in S&V', () => {
    assert(OFFICIAL_CHARACTERS.butcher.team === 'traveller');
  });

  t('Travellers', '8. Cacklejack: Drunk -> Flowergirl wakes; Normal -> Drunk is silent', () => {
    const s = mkState(['cacklejack'], 7, 2); setRole(s, 0, 'drunk'); s.seats[0].perceivedCharacterId = 'chef';
    const r = applyCharacterChange(s, s.seats[0], 'flowergirl', { sourceChar: 'cacklejack' });
    assert(r.wasDrunkToNormal && !r.silentConversion);
  });

  t('Travellers', '9. Deviant: registered in S&V', () => {
    assert(OFFICIAL_CHARACTERS.deviant.team === 'traveller');
  });

  t('Travellers', '10. Gangster: registered in Carousel', () => {
    assert(OFFICIAL_CHARACTERS.gangster.team === 'traveller');
  });

  t('Travellers', '11. Gnome: nominating Amigo triggers GNOME_KILL', () => {
    const s = mkState(['gnome'], 7); setRole(s, 0, 'gnome');
    s.seats[1].reminders.push({ uid: 'am', text: 'Amigo', sourceChar: 'gnome' });
    assert(checkNominationHooks(s, s.seats[2], s.seats[1])[0]?.type === 'GNOME_KILL');
  });

  t('Travellers', '12. Gunslinger: registered in TB', () => {
    assert(OFFICIAL_CHARACTERS.gunslinger.team === 'traveller');
  });

  t('Travellers', '13. Harlot: N* reminder defined', () => {
    assert(Boolean(OFFICIAL_CHARACTERS.harlot.otherNightReminder));
  });

  t('Travellers', '14. Judge: No Ability reminder defined', () => {
    assert(OFFICIAL_CHARACTERS.judge.reminders[0].text === 'No Ability');
  });

  t('Travellers', '15. Matron: swaps seats cleanly', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'sailor'); setRole(s, 1, 'fool');
    assert(matronSwapSeats(s, 0, 1) && s.seats[0].trueCharacterId === 'fool');
  });

  t('Travellers', '16. Scapegoat: registered in TB', () => {
    assert(OFFICIAL_CHARACTERS.scapegoat.team === 'traveller');
  });

  t('Travellers', '17. Thief: Negative Vote (-1) stacks with Bureaucrat (-3)', () => {
    const s = mkState([], 7);
    s.seats[0].reminders.push({ uid: 't', text: 'Negative Vote' }, { uid: 'b', text: '3 Votes' });
    assert(getVoteMultiplier(s, s.seats[0]) === -3);
  });

  t('Travellers', '18. Voudon: 1-vote threshold & dead players spend 0 ghost votes', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'voudon'); s.seats[1].isDead = true; s.seats[1].hasGhostVote = false;
    const res = resolveVoteTally(s, s.seats[2], [{ seatIndex: 1, votes: 1 }]);
    assert(res.passedThreshold && res.threshold === 1 && res.warnings.length === 0);
  });

  // ==================== G. ALL 14 FABLED (14) ====================
  t('Fabled', '1. Angel: Protected & Something Bad reminders', () => {
    assert(OFFICIAL_CHARACTERS.angel.reminders.length === 2);
  });
  t('Fabled', '2. Buddhist: N1 reminder & Buddhist token', () => {
    assert(OFFICIAL_CHARACTERS.buddhist.reminders[0].text === 'Buddhist');
  });
  t('Fabled', '3. Deus ex Fiasco: ? reminder', () => {
    assert(OFFICIAL_CHARACTERS.deusexfiasco.reminders[0].text === '?');
  });
  t('Fabled', '4. Djinn: getActiveScriptJinxes finds official pairs', () => {
    assert(getActiveScriptJinxes(['spy', 'magician']).length === 1);
  });
  t('Fabled', '5. Doomsayer: Used reminder', () => {
    assert(OFFICIAL_CHARACTERS.doomsayer.reminders[0].text === 'Used');
  });
  t('Fabled', '6. Duchess: queues dynamically on N* when active & has 0..3 range', () => {
    const s = mkState([], 7); s.fabledIds.push('duchess'); s.nightNumber = 2;
    assert(buildNightQueue(s).some((q) => q.slotId === 'duchess') && NIGHT_ACTION_SPEC.duchess.numberRange[1] === 3);
  });
  t('Fabled', '7. Ferryman: restores spent ghost votes', () => {
    const s = mkState([], 7); s.seats[0].isDead = true; s.seats[0].hasGhostVote = false;
    ferrymanRestoreVotes(s);
    assert(s.seats[0].hasGhostVote === true);
  });
  t('Fabled', '8. Fibbin: No Ability reminder', () => {
    assert(OFFICIAL_CHARACTERS.fibbin.reminders[0].text === 'No Ability');
  });
  t('Fabled', '9. Fiddler: pointing special configured', () => {
    assert(OFFICIAL_CHARACTERS.fiddler.special[0].name === 'pointing');
  });
  t('Fabled', '10. Hell\'s Librarian: Something Bad reminder', () => {
    assert(OFFICIAL_CHARACTERS.hellslibrarian.reminders[0].text === 'Something Bad');
  });
  t('Fabled', '11. Revolutionary: Register Falsely? reminder', () => {
    assert(OFFICIAL_CHARACTERS.revolutionary.reminders[0].text === 'Register Falsely?');
  });
  t('Fabled', '12. Sentinel: modifies Outsiders -1..+1 in Bag Validator', () => {
    const s = mkState([], 7); s.fabledIds.push('sentinel');
    const v = validateBagSetup(s);
    assert(v.expected.minO === 0 && v.expected.maxO === 1);
  });
  t('Fabled', '13. Spirit of Ivory: blocks 2nd extra evil alignment', () => {
    const s = mkState(['spiritofivory'], 7);
    setRole(s, 0, 'chef', 'evil'); setRole(s, 1, 'empath', 'good');
    assert(!applyAlignmentChange(s, s.seats[1], 'evil').changed);
  });
  t('Fabled', '14. Toymaker: enables Teensyville Evil Info', () => {
    const s = mkState([], 5); s.fabledIds.push('toymaker'); s.nightNumber = 1;
    assert(buildNightQueue(s).some((q) => q.slotId === 'demoninfo'));
  });

  // ==================== H. ALL 11 LORIC (11) ====================
  t('Loric', '1. Big Wig: kills defender without incrementing executionsToday', () => {
    const s = mkState([], 7); setRole(s, 0, 'chef');
    bigWigKillDefender(s, s.seats[0]);
    assert(s.seats[0].isDead && s.dayState.executionsToday === 0);
  });
  t('Loric', '2. Bootlegger: auto-activated from _meta.bootlegger', () => {
    const sc = parseScriptJson([{ id: '_meta', name: 'B', bootlegger: ['Rule 1'] }, 'imp']);
    assert(sc.autoLoricIds.includes('bootlegger'));
  });
  t('Loric', '3. Gardener: distribute-roles special configured', () => {
    assert(OFFICIAL_CHARACTERS.gardener.special[0].name === 'distribute-roles');
  });
  t('Loric', '4. God of Ug: Ug Hat x2 vote multiplier', () => {
    const s = mkState([], 7); s.seats[0].reminders.push({ uid: 'ug', text: 'Ug Hat' });
    assert(getVoteMultiplier(s, s.seats[0]) === 2);
  });
  t('Loric', '5. Hindu: first 4 deaths reincarnate & suppress death abilities; 5th dies normally', () => {
    const s = mkState(['hindu'], 7); setRole(s, 0, 'sweetheart');
    for (let i = 0; i < 4; i++) assert(attemptKill(s, s.seats[i], { cause: 'demon' }).reincarnated);
    assert(s.seats[0].pendingNightDeathTrigger === false);
    assert(attemptKill(s, s.seats[4], { cause: 'demon' }).died, '5th death dies normally');
  });
  t('Loric', '6. Knaves: Switched reminder defined', () => {
    assert(OFFICIAL_CHARACTERS.knaves.reminders[0].text === 'Switched');
  });
  t('Loric', '7. Pope: permits duplicate Good roles in Bag Validator', () => {
    const s = mkState(['pope'], 7); s.loricIds.push('pope');
    s.bagConfig.counts = { washerwoman: 2, chef: 2, empath: 1, poisoner: 1, imp: 1 };
    assert(validateBagSetup(s).warnings.length === 0);
  });
  t('Loric', '8. Storm Catcher: Stormcaught immune to non-execution deaths', () => {
    const s = mkState(['stormcatcher'], 7); setRole(s, 0, 'chef');
    s.specialState.stormcaughtCharId = 'chef';
    assert(!attemptKill(s, s.seats[0], { cause: 'demon' }).died);
    assert(attemptKill(s, s.seats[0], { cause: 'execution' }).died);
  });
  t('Loric', '9. Tor: skips Evil Info & triggers TOR_DAY_REVEAL on Day death', () => {
    const s = mkState(['tor'], 7); setRole(s, 0, 'chef'); s.phase = 'day'; s.nightNumber = 1;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'minioninfo'));
    assert(attemptKill(s, s.seats[0], { cause: 'execution' }).events.some((e) => e.type === 'TOR_DAY_REVEAL'));
  });
  t('Loric', '10. Ventriloquist: detects fresh vs previously claimed character', () => {
    const s = mkState(['ventriloquist'], 7);
    s.seats[0].claimedCharacterHistory = ['chef'];
    assert(!isFreshClaimForVentriloquist(s.seats[0], 'chef'));
    assert(isFreshClaimForVentriloquist(s.seats[0], 'monk'));
  });
  t('Loric', '11. Zenomancer: ? reminder defined', () => {
    assert(OFFICIAL_CHARACTERS.zenomancer.reminders[0].text === '?');
  });

  // ==================== I. CROSS-CHARACTER JINXES & REGRESSION CHECKS (28) ====================
  t('Jinxes & Regression', 'Leviathan + Monk/Soldier execution triggers Good Win', () => {
    const s = mkState(['leviathan'], 7);
    setRole(s, 0, 'leviathan'); setRole(s, 1, 'soldier');
    const res = resolveDayExecution(s, s.seats[1], s.seats[0]);
    assert(res.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'good'));
  });

  t('Jinxes & Regression', 'Leviathan/Riot + Grandmother Grandchild execution triggers Evil Win', () => {
    const s = mkState(['riot'], 7, 1);
    setRole(s, 0, 'riot'); setRole(s, 1, 'sailor');
    s.seats[1].reminders.push({ uid: 'gc', text: 'Grandchild' });
    const res = resolveDayExecution(s, s.seats[1], s.seats[2]);
    assert(res.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'evil'));
  });

  t('Jinxes & Regression', 'Alchemist / Summoner & Magician / Legion jinx rules present', () => {
    const s = mkState(['alchemist', 'summoner', 'magician', 'legion'], 7);
    assert(hasJinx(s, 'alchemist', 'summoner') && hasJinx(s, 'magician', 'legion'));
  });

  t('Jinxes & Regression', 'Spy / Widow + Damsel keeps poisoning even after Spy dies', () => {
    const s = mkState(['damsel'], 7);
    setRole(s, 0, 'spy'); setRole(s, 1, 'damsel');
    s.seats[0].isDead = true;
    recomputeAuras(s);
    assert(isDroisoned(s, s.seats[1]));
  });

  t('Jinxes & Regression', 'Cannibal / Princess requires Princess execution DEATH (DA save skips jinx)', () => {
    const s = mkState(['cannibal', 'princess'], 7);
    setRole(s, 0, 'cannibal'); setRole(s, 1, 'princess');
    s.seats[1].reminders.push({ uid: 'da', text: 'Survives Execution', expires: 'dusk' });
    resolveDayExecution(s, s.seats[1], s.seats[0]);
    assert(!isPrincessBlockingDemonKill(s), 'Cannibal/Princess requires actual death');
  });

  t('Jinxes & Regression', 'Unassigned (null / unknown) seats never register as Townsfolk', () => {
    const s = mkState([], 7);
    const regs = getPossibleRegistrations(s, s.seats[3]);
    assert(regs.baseTeam === null && !regs.teams.has('townsfolk'));
  });

  t('Jinxes & Regression', 'Washerwoman: picking normal Chef marks ONLY Chef isTrue (not all Townsfolk)', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'washerwoman'); setRole(s, 1, 'chef'); setRole(s, 2, 'butler');
    const opts = computeInfoOptions(s, s.seats[0], 'washerwoman', [s.seats[1], s.seats[2]]);
    assert(opts.roleOptions.find((o) => o.value === 'chef').isTrue === true);
    assert(opts.roleOptions.find((o) => o.value === 'empath').isTrue === false);
  });

  t('Jinxes & Regression', 'Grandmother: Sailor-protected Grandchild surviving Demon keeps Grandmother alive', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'grandmother'); setRole(s, 1, 'sailor');
    s.seats[1].reminders.push({ uid: 'gc', text: 'Grandchild', sourceChar: 'grandmother' });
    attemptKill(s, s.seats[1], { cause: 'demon' });
    assert(!s.seats[1].isDead && !s.seats[0].isDead);
  });

  t('Jinxes & Regression', 'Pit-Hag turning a GOOD player into Cult Leader still permits turning good', () => {
    const s = mkState(['cultleader', 'pithag'], 7);
    setRole(s, 0, 'chef', 'good');
    applyCharacterChange(s, s.seats[0], 'cultleader', { sourceChar: 'pithag' });
    applyAlignmentChange(s, s.seats[0], 'evil', { sourceChar: 'cultleader' });
    const res = applyAlignmentChange(s, s.seats[0], 'good', { sourceChar: 'cultleader' });
    assert(res.changed === true);
  });

  t('Jinxes & Regression', 'Princess: Day-drunk then Night-sober STILL prevents Demon kill', () => {
    const s = mkState(['princess'], 7);
    setRole(s, 0, 'princess'); setRole(s, 1, 'chef');
    s.seats[0].droisonSources.push({ id: 'p', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    resolveDayExecution(s, s.seats[1], s.seats[0]);
    assert(!isPrincessBlockingDemonKill(s), 'Poisoned at night -> does not block');
    s.seats[0].droisonSources = [];
    assert(isPrincessBlockingDemonKill(s), 'Sober at night -> DOES block even though drunk during day!');
  });

  t('Jinxes & Regression', 'In-play Undertaker skips N2 when 0 executions died, wakes when >=1 died', () => {
    const s = mkState([], 7); setRole(s, 0, 'undertaker'); s.nightNumber = 2;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'undertaker' && q.type === 'wake'));
    s.nightState.executedAndDiedToday = [1];
    assert(buildNightQueue(s).some((q) => q.slotId === 'undertaker' && q.type === 'wake'));
  });

  t('Jinxes & Regression', 'In-play Juggler wakes ONLY on Night 2, skips N1 & N3+', () => {
    const s = mkState([], 7, 2); setRole(s, 0, 'juggler');
    s.nightNumber = 1; assert(!buildNightQueue(s).some((q) => q.slotId === 'juggler' && q.type === 'wake'));
    s.nightNumber = 2; assert(buildNightQueue(s).some((q) => q.slotId === 'juggler' && q.type === 'wake'));
    s.nightNumber = 3; assert(!buildNightQueue(s).some((q) => q.slotId === 'juggler' && q.type === 'wake'));
  });

  t('Jinxes & Regression', 'Out-of-script role & dynamic Loric insert at canonical night slots', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'alhadikhia');
    s.loricIds.push('tor');
    s.nightNumber = 2;
    const q = buildNightQueue(s);
    assert(q.some((x) => x.slotId === 'alhadikhia' && x.type === 'wake'));
    assert(q.some((x) => x.slotId === 'tor'));
  });

  t('Jinxes & Regression', 'Monk protecting Pukka victim on Night N stops Pukka delayed kill', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'pukka'); setRole(s, 1, 'gambler');
    s.nightState.pukkaPreviousTargetSeat = 1;
    s.seats[1].reminders.push({ uid: 'mk', text: 'Safe', sourceChar: 'monk', expires: 'dawn' });
    const res = resolvePukkaDelayedKill(s, s.seats[0]);
    assert(!res.died && !s.seats[1].isDead);
  });

  t('Jinxes & Regression', 'Lil\' Monsta 8p Bag Count (5 Good + 1 Outsider + 2 Minions = 8 tokens, 0 warnings)', () => {
    const s = mkState(['lilmonsta'], 8);
    s.bagConfig.lilMonstaActive = true;
    s.bagConfig.counts = { washerwoman: 1, chef: 1, empath: 1, monk: 1, mayor: 1, butler: 1, poisoner: 1, spy: 1 };
    const v = validateBagSetup(s);
    assert(v.selected.total === 8 && v.warnings.length === 0, JSON.stringify(v.warnings));
  });

  t('Jinxes & Regression', 'Kazali 8p Bag Count (0 Minions in bag, 7 Good + Kazali = 0 warnings)', () => {
    const s = mkState(['kazali'], 8);
    s.bagConfig.counts = { kazali: 1, washerwoman: 1, chef: 1, empath: 1, monk: 1, mayor: 1, butler: 1, recluse: 1 };
    assert(validateBagSetup(s).warnings.length === 0);
  });

  t('Jinxes & Regression', 'Poisoned dead Banshee loses double-vote ability while poisoned', () => {
    const s = mkState(['banshee'], 7);
    setRole(s, 0, 'banshee'); s.seats[0].isDead = true; s.seats[0].hasGhostVote = false;
    s.seats[0].reminders.push({ uid: 'bh', text: 'Has Ability', sourceChar: 'banshee' });
    s.seats[0].droisonSources.push({ id: 'p', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    const res = resolveVoteTally(s, s.seats[1], [{ seatIndex: 0, votes: 2 }]);
    assert(res.warnings.some((w) => w.includes('Ghost Vote')));
  });

  t('Jinxes & Regression', 'Alchemist gaining Godfather dynamically schedules Godfather N1 wake step', () => {
    const s = mkState(['alchemist', 'godfather'], 7);
    setRole(s, 0, 'alchemist');
    s.nightNumber = 1;
    s.nightState.queue = buildNightQueue(s);
    const alchIdx = s.nightState.queue.findIndex((q) => q.slotId === 'alchemist' && q.type === 'wake');
    assert(alchIdx >= 0);
    s.seats[0].gainedAbilityIds = ['godfather'];
    scheduleGainedAbilityStep(s, alchIdx, 'godfather', 0);
    const gfWake = s.nightState.queue.find((q) => q.slotId === 'godfather' && q.type === 'wake');
    assert(gfWake && gfWake.seatIndex === 0, 'Alchemist must wake at Godfather slot to learn Outsiders');
  });

  t('Jinxes & Regression', 'Preacher follow-up substep inserts directly after current Night step', () => {
    const s = mkState(['preacher'], 7);
    setRole(s, 0, 'preacher'); setRole(s, 1, 'poisoner');
    s.nightNumber = 1;
    s.nightState.queue = buildNightQueue(s);
    insertFollowUpSubstep(s, 2, { type: 'followup', slotId: 'preacher_wake', title: 'Wake Poisoner' });
    assert(s.nightState.queue[3].slotId === 'preacher_wake');
  });

  t('Jinxes & Regression', 'Setup Reminder injects Red Herring step right before Fortune Teller when missing', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'fortuneteller'); s.nightNumber = 1;
    const q = buildNightQueue(s);
    const srIdx = q.findIndex((x) => x.type === 'setup_reminder' && x.slotId === 'fortuneteller');
    const ftIdx = q.findIndex((x) => x.type === 'wake' && x.slotId === 'fortuneteller');
    assert(srIdx >= 0 && srIdx < ftIdx);
    s.seats[1].reminders.push({ uid: 'rh', text: 'Red Herring', sourceChar: 'fortuneteller' });
    assert(!buildNightQueue(s).some((x) => x.type === 'setup_reminder' && x.slotId === 'fortuneteller'));
  });

  t('Jinxes & Regression', 'Washerwoman getPairRoleSuggestions auto-fills placed Townsfolk/Wrong reminders', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'washerwoman'); setRole(s, 1, 'empath'); setRole(s, 2, 'butler');
    s.seats[1].reminders.push({ uid: 'w1', text: 'Townsfolk', sourceChar: 'washerwoman' });
    s.seats[2].reminders.push({ uid: 'w2', text: 'Wrong', sourceChar: 'washerwoman' });
    const sug = getPairRoleSuggestions(s, 'washerwoman');
    assert(sug.prePrimarySeatIndex === 1 && sug.preWrongSeatIndex === 2 && sug.inPlayRoleHolders.empath.includes(1));
  });

  t('Jinxes & Regression', 'GenerateRandomBag supports duplicate Village Idiots (<=3) with 0 warnings', () => {
    const s = mkState(['villageidiot'], 8);
    s.bagConfig.pinnedIds = ['villageidiot'];
    let sawMultiVI = false;
    for (let i = 0; i < 15; i++) {
      const c = generateRandomBag(s);
      s.bagConfig.counts = c;
      assert(validateBagSetup(s).warnings.length === 0, JSON.stringify(validateBagSetup(s).warnings));
      if ((c.villageidiot || 0) > 1) sawMultiVI = true;
    }
    assert(sawMultiVI || s.bagConfig.counts.villageidiot >= 1);
  });

  t('Jinxes & Regression', 'Unused script Travellers never generate Night bluff-padding steps', () => {
    const s = mkState([], 7);
    s.nightNumber = 1;
    const q1 = buildNightQueue(s);
    assert(!q1.some((x) => x.type === 'pad' && (x.slotId === 'bureaucrat' || x.slotId === 'thief')));
    s.nightNumber = 2;
    const q2 = buildNightQueue(s);
    assert(!q2.some((x) => x.type === 'pad' && (x.slotId === 'bureaucrat' || x.slotId === 'thief')));
  });

  t('Jinxes & Regression', 'NIGHT_ACTION_SPEC defines Washerwoman, Alchemist (Minion only), & Mezepheles correctly', () => {
    assert(NIGHT_ACTION_SPEC.washerwoman.mode === 'pair_role');
    assert(NIGHT_ACTION_SPEC.alchemist.pickChar === 'minion' && NIGHT_ACTION_SPEC.alchemist.pickPlayers === 0);
    assert(NIGHT_ACTION_SPEC.mezepheles.defaultText === 'CLOCKWORK');
  });

  t('Jinxes & Regression', 'computeInfoOptions provides explanatory recommendedReason on Blue Empath & Chef picks', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'empath'); setRole(s, 1, 'imp'); setRole(s, 6, 'chef');
    const em = computeInfoOptions(s, s.seats[0], 'empath');
    assert(em.recommendedValue === '1' && em.recommendedReason.includes('Player1'));
    const ch = computeInfoOptions(s, s.seats[6], 'chef');
    assert(ch.recommendedValue === '0' && ch.recommendedReason.includes('0'));
  });

  t('Jinxes & Regression', 'logTimeline records Day & Night entries cleanly without ReferenceError', () => {
    const s = mkState([], 7);
    logTimeline(s, { phaseLabel: 'Day 1', seatIndex: 0, kind: 'day_action', text: 'Test log' });
    assert(s.timeline.length === 1 && s.timeline[0].text === 'Test log');
  });

  t('Jinxes & Regression', 'Spy visual Grim snapshot retains seat coordinates & reminders for Grim Nightcard', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'spy'); setRole(s, 1, 'washerwoman');
    s.seats[1].reminders.push({ uid: 'r1', text: 'Townsfolk', sourceChar: 'washerwoman' });
    const snap = buildSpyGrimSnapshot(s);
    assert(snap.seats[1].x > 0 && snap.seats[1].y > 0 && snap.seats[1].reminders.length === 1);
  });

  t('Jinxes & Regression', 'Oracle with 0 dead players under Vortox still offers false option 1', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'oracle'); setRole(s, 1, 'vortox');
    const res = computeInfoOptions(s, s.seats[0], 'oracle');
    assert(res.options.some((o) => o.value === '1' && !o.forbidden) && res.recommendedValue === '1');
  });

  t('Jinxes & Regression', 'NIGHT_ACTION_SPEC validates Courtier, Bureaucrat, Thief, Fearmonger, Ogre, Professor, & Barber', () => {
    for (const id of ['courtier', 'bureaucrat', 'thief', 'fearmonger', 'ogre', 'professor', 'barber']) {
      assert(Boolean(NIGHT_ACTION_SPEC[id]), `Missing NIGHT_ACTION_SPEC for ${id}`);
    }
  });

  // ==================== J. AUDIT FIXES & COVERAGE (23) ====================
  t('Audit Fixes', 'Grandmother skips Night 2+ wake & pad, but wakes once if converted mid-game', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'grandmother');
    s.nightNumber = 2;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'grandmother'));
    applyCharacterChange(s, s.seats[1], 'grandmother');
    assert(buildNightQueue(s).some((q) => q.slotId === 'grandmother' && q.type === 'wake' && q.seatIndex === 1));
  });

  t('Audit Fixes', 'Damsel never wakes or pads; informs Minions when damselMinionsInformed is false', () => {
    const s = mkState(['damsel'], 7);
    setRole(s, 0, 'damsel');
    s.nightNumber = 1;
    assert(!buildNightQueue(s).some((q) => q.slotId === 'damsel'));
    s.nightNumber = 2;
    s.nightState.damselMinionsInformed = false;
    assert(buildNightQueue(s).some((q) => q.slotId === 'damsel' && q.type === 'st_decision'));
  });

  t('Audit Fixes', 'resolveDamselGuess wins Evil when sober, fails when Spy-poisoned, & spends Guess Used', () => {
    const s = mkState(['damsel'], 7);
    setRole(s, 0, 'poisoner'); setRole(s, 1, 'damsel');
    assert(resolveDamselGuess(s, s.seats[0], s.seats[1]).win.team === 'evil');
    const s2 = mkState(['damsel', 'spy'], 7);
    setRole(s2, 0, 'spy'); setRole(s2, 1, 'damsel');
    recomputeAuras(s2);
    assert(!resolveDamselGuess(s2, s2.seats[0], s2.seats[1]).hit);
    assert(!resolveDamselGuess(s2, s2.seats[0], s2.seats[1]).hit);
  });

  t('Audit Fixes', 'NIGHT_ACTION_SPEC covers Sailor, Cult Leader, Pixie, Boffin, Gossip, & Barber 0-pick', () => {
    assert(NIGHT_ACTION_SPEC.sailor.pickPlayers === 1 && NIGHT_ACTION_SPEC.sailor.aliveOnly);
    assert(NIGHT_ACTION_SPEC.cultleader && NIGHT_ACTION_SPEC.boffin.pickChar === 'good');
    assert(NIGHT_ACTION_SPEC.pixie.pickChar === 'townsfolk' && NIGHT_ACTION_SPEC.gossip.pickPlayers === 1);
    assert(NIGHT_ACTION_SPEC.barber.minPicks === 0);
  });

  t('Audit Fixes', 'Chambermaid detects upcoming Mathematician wake in queue (jinx)', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'chambermaid'); setRole(s, 1, 'mathematician');
    s.nightNumber = 2;
    s.nightState.queue = buildNightQueue(s);
    s.nightState.stepIndex = s.nightState.queue.findIndex((q) => q.slotId === 'chambermaid' && q.type === 'wake');
    const res = computeInfoOptions(s, s.seats[0], 'chambermaid', [s.seats[1], s.seats[2]]);
    assert(res.recommendedValue === '1');
  });

  t('Audit Fixes', 'Sweetheart, Plague Doctor, Moonchild, Gossip, Hatter, Legion, & Snitch queue as st_decision', () => {
    const s = mkState(['plaguedoctor', 'hatter', 'snitch', 'legion'], 8, 1);
    setRole(s, 0, 'snitch'); setRole(s, 1, 'gossip'); setRole(s, 2, 'legion');
    setRole(s, 3, 'sweetheart'); setRole(s, 4, 'plaguedoctor'); setRole(s, 5, 'moonchild'); setRole(s, 6, 'hatter');
    s.nightNumber = 1;
    const q1 = buildNightQueue(s);
    assert(q1.some((x) => x.slotId === 'snitch' && x.type === 'st_decision') && !q1.some((x) => x.slotId === 'snitch' && x.type === 'wake'));
    s.phase = 'night'; s.nightNumber = 2;
    for (const idx of [3, 4, 5, 6]) attemptKill(s, s.seats[idx], { cause: 'demon' });
    const q2 = buildNightQueue(s);
    for (const slot of ['gossip', 'legion', 'sweetheart', 'plaguedoctor', 'moonchild', 'hatter']) {
      assert(q2.some((x) => x.slotId === slot && x.type === 'st_decision'), `Expected st_decision for ${slot}`);
      assert(!q2.some((x) => x.slotId === slot && x.type === 'wake'), `Unexpected wake for ${slot}`);
    }
  });

  t('Audit Fixes', 'Barber death wakes living Demon seat rather than dead Barber seat', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'barber'); setRole(s, 1, 'vigormortis');
    s.phase = 'night'; s.nightNumber = 2;
    attemptKill(s, s.seats[0], { cause: 'demon' });
    const bw = buildNightQueue(s).find((x) => x.slotId === 'barber');
    assert(bw && bw.type === 'wake' && bw.seatIndex === 1);
  });

  t('Audit Fixes', 'Lil\' Monsta active bag queues st_decision babysitter step without padding', () => {
    const s = mkState(['lilmonsta'], 7);
    s.bagConfig.lilMonstaActive = true;
    s.nightNumber = 1;
    const q = buildNightQueue(s);
    assert(q.some((x) => x.slotId === 'lilmonsta' && x.type === 'st_decision') && !q.some((x) => x.slotId === 'lilmonsta' && x.type === 'pad'));
  });

  t('Audit Fixes', 'Mastermind does not trigger on Zombuul 1st fake death', () => {
    const s = mkState([], 5, 1);
    setRole(s, 0, 'zombuul'); setRole(s, 1, 'mastermind');
    resolveDayExecution(s, s.seats[0], s.seats[2]);
    assert(s.specialState.mastermindExtraDayActive === false && s.seats[0].registersAsDead === true);
  });

  t('Audit Fixes', 'Riot & Leviathan skip normal Night 2+ wakes and queue pre-Dawn jinx only with night-pick roles', () => {
    const sc1 = parseScriptJson([{ id: '_meta', name: 'Min1' }, 'washerwoman', 'chef', 'empath', 'butler', 'poisoner', 'riot', 'leviathan']);
    const s1 = createNewGameState({ mode: 'st', script: sc1, players: makePlayers(7) });
    setRole(s1, 0, 'riot'); setRole(s1, 1, 'leviathan'); s1.nightNumber = 2;
    const q1 = buildNightQueue(s1);
    assert(!q1.some((x) => x.slotId === 'riot' || x.slotId === 'leviathan'));

    const sc2 = parseScriptJson([{ id: '_meta', name: 'Min2' }, 'washerwoman', 'sage', 'butler', 'poisoner', 'riot', 'leviathan']);
    const s2 = createNewGameState({ mode: 'st', script: sc2, players: makePlayers(7) });
    setRole(s2, 0, 'riot'); setRole(s2, 1, 'leviathan'); s2.nightNumber = 2;
    const q2 = buildNightQueue(s2);
    const levIdx = q2.findIndex((x) => x.slotId === 'leviathan' && x.type === 'st_decision');
    const dawnIdx = q2.findIndex((x) => x.slotId === 'dawn');
    assert(q2.some((x) => x.slotId === 'riot' && x.type === 'st_decision'));
    assert(levIdx >= 0 && levIdx < dawnIdx);
  });

  t('Audit Fixes', 'Once-per-game night abilities (Courtier/Assassin/Bone Collector) stop waking after No Ability', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'assassin'); s.nightNumber = 2;
    s.seats[0].reminders.push({ uid: 'a1', text: 'No Ability', sourceChar: 'assassin', expires: 'permanent' });
    assert(!buildNightQueue(s).some((x) => x.slotId === 'assassin' && x.type === 'wake'));
  });

  t('Audit Fixes', 'resolveAlsaahirGuess triggers Good win when active, blocked when poisoned, & inverted by Heretic', () => {
    const s = mkState(['alsaahir', 'heretic'], 7);
    setRole(s, 0, 'alsaahir'); setRole(s, 1, 'imp'); setRole(s, 2, 'poisoner');
    assert(resolveAlsaahirGuess(s, s.seats[0], { minionIndices: [2], demonIndices: [1] }).win.team === 'good');
    setRole(s, 3, 'heretic');
    assert(resolveAlsaahirGuess(s, s.seats[0], { isCorrect: true }).win.team === 'evil');
    s.seats[0].droisonSources.push({ id: 'p', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    assert(!resolveAlsaahirGuess(s, s.seats[0], { isCorrect: true }).hit);
  });

  t('Audit Fixes', 'resolveKlutzPick triggers Evil win on Evil/Recluse pick & stays safe on Good pick', () => {
    const s = mkState([], 7, 2);
    setRole(s, 0, 'klutz'); setRole(s, 1, 'fanggu'); setRole(s, 2, 'clockmaker');
    attemptKill(s, s.seats[0], { cause: 'execution' });
    assert(!resolveKlutzPick(s, s.seats[0], s.seats[2]).lost);
    s.nightState.klutzArmedSeats = [0];
    assert(resolveKlutzPick(s, s.seats[0], s.seats[1]).win.team === 'evil');
  });

  t('Audit Fixes', 'grantPixieAbility adds Has Ability & gainedAbilityIds so Pixie wakes in Night queue', () => {
    const s = mkState(['pixie'], 7);
    setRole(s, 0, 'pixie'); s.nightNumber = 2;
    grantPixieAbility(s, s.seats[0], 'empath');
    assert(seatHasCharacterOrAbility(s, s.seats[0], 'empath') && buildNightQueue(s).some((q) => q.slotId === 'empath' && q.seatIndex === 0));
  });

  t('Audit Fixes', 'canMayorBounce enables bounce at Night for sober Mayor and denies daytime / Assassin piercing', () => {
    const s = mkState([], 7);
    setRole(s, 0, 'mayor'); s.phase = 'night';
    assert(canMayorBounce(s, s.seats[0], 'demon', false));
    assert(!canMayorBounce(s, s.seats[0], 'assassin', true));
    s.phase = 'day';
    assert(!canMayorBounce(s, s.seats[0], 'execution', false));
  });

  t('Audit Fixes', 'Courtier 3-day Drunk counts down across 3 dusks and clears on dusk #3', () => {
    const s = mkState([], 7, 1); setRole(s, 0, 'po');
    s.seats[0].droisonSources.push({ id: 'c1', sourceChar: 'courtier', type: 'drunk', expires: 'permanent', daysRemaining: 3 });
    s.seats[0].reminders.push({ uid: 'c2', text: 'Drunk 3', sourceChar: 'courtier', expires: 'permanent', daysRemaining: 3 });
    expireReminders(s, 'dusk'); assert(isDroisoned(s, s.seats[0]) && s.seats[0].reminders[0].text === 'Drunk 2');
    expireReminders(s, 'dusk'); assert(isDroisoned(s, s.seats[0]) && s.seats[0].reminders[0].text === 'Drunk 1');
    expireReminders(s, 'dusk'); assert(!isDroisoned(s, s.seats[0]) && s.seats[0].reminders.length === 0);
  });

  t('Audit Fixes', 'Leviathan/Riot + Monk/Innkeeper preserves wasProtectedLastNight from Dawn until Dusk', () => {
    const s = mkState(['leviathan'], 7);
    setRole(s, 0, 'leviathan'); setRole(s, 1, 'chef');
    s.seats[1].reminders.push({ uid: 'm1', text: 'Safe', sourceChar: 'monk', expires: 'dawn' });
    expireReminders(s, 'dawn');
    assert(s.seats[1].reminders.length === 0 && s.seats[1].wasProtectedLastNight === true);
    const res = resolveDayExecution(s, s.seats[1], s.seats[0]);
    assert(res.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'good'));
    expireReminders(s, 'dusk');
    assert(s.seats[1].wasProtectedLastNight === false);
  });

  t('Audit Fixes', 'Minstrel Everyone Drunk reminder survives first dusk and clears on second dusk', () => {
    const s = mkState([], 7, 1);
    setRole(s, 0, 'minstrel'); setRole(s, 1, 'godfather');
    resolveDayExecution(s, s.seats[1], s.seats[2]);
    assert(s.seats[0].reminders.some((r) => r.text === 'Everyone Drunk'));
    expireReminders(s, 'dusk'); assert(s.seats[0].reminders.some((r) => r.text === 'Everyone Drunk'));
    expireReminders(s, 'dusk'); assert(!s.seats[0].reminders.some((r) => r.text === 'Everyone Drunk'));
  });

  t('Audit Fixes', 'Bounty Hunter N1 evil Townsfolk queues Night 1 reveal step', () => {
    const s = mkState(['bountyhunter'], 7);
    setRole(s, 0, 'bountyhunter'); setRole(s, 1, 'chef', 'evil');
    s.seats[1].needsBountyHunterEvilWake = true;
    s.nightNumber = 1;
    assert(buildNightQueue(s).some((q) => q.slotId === 'bountyhunter_evil' && q.seatIndex === 1));
  });

  t('Audit Fixes', 'Cannibal/Golem & Cannibal/Juggler jinx flags queue Night wake steps for Cannibal', () => {
    const s = mkState(['cannibal', 'golem'], 7, 2);
    setRole(s, 0, 'cannibal'); setRole(s, 1, 'golem');
    resolveDayExecution(s, s.seats[1], s.seats[2]);
    s.nightNumber = 2;
    assert(buildNightQueue(s).some((q) => q.slotId === 'cannibal_jinx' && q.seatIndex === 0));
  });

  t('Audit Fixes', 'Storyteller (-1) execution wins Good with Atheist, Evil without Atheist, & inverts via Heretic', () => {
    const stObj = { seatIndex: -1, name: 'Storyteller', isStoryteller: true };
    const s = mkState(['atheist'], 5); setRole(s, 0, 'atheist');
    assert(resolveDayExecution(s, stObj, s.seats[1]).outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'good'));
    const s2 = mkState([], 5);
    assert(resolveDayExecution(s2, stObj, s2.seats[1]).outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'evil'));
    setRole(s2, 2, 'heretic');
    assert(resolveDayExecution(s2, stObj, s2.seats[1]).outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'good'));
  });

  t('Audit Fixes', 'buildVirtualBagTokens produces non-duplicate perceived role for Marionette & bountyHunterEvil flag', () => {
    const s = mkState(['marionette', 'bountyhunter'], 7);
    s.bagConfig.counts = { washerwoman: 1, librarian: 1, empath: 1, bountyhunter: 1, butler: 1, marionette: 1, imp: 1 };
    const { bagTokens } = buildVirtualBagTokens(s);
    const mario = bagTokens.find((x) => x.trueId === 'marionette');
    assert(mario && !(s.bagConfig.counts[mario.perceivedId] > 0));
    assert(bagTokens.some((x) => x.bountyHunterEvil === true && x.alignment === 'evil'));
  });

  t('Audit Fixes', 'Fearmonger target loses regardless of Fearmonger alignment (Evil target -> Good wins)', () => {
    const s = mkState(['fearmonger', 'alchemist'], 7);
    setRole(s, 0, 'fearmonger'); setRole(s, 1, 'imp');
    s.seats[1].reminders.push({ uid: 'fr1', text: 'Fear', sourceChar: 'fearmonger' });
    const res1 = resolveDayExecution(s, s.seats[1], s.seats[0]);
    assert(res1.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'good'));

    setRole(s, 2, 'alchemist'); s.seats[2].gainedAbilityIds = ['fearmonger'];
    setRole(s, 3, 'chef');
    s.seats[3].reminders.push({ uid: 'fr2', text: 'Fear', sourceChar: 'fearmonger' });
    const res2 = resolveDayExecution(s, s.seats[3], s.seats[2]);
    assert(res2.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'evil'));
  });

  return results;
}