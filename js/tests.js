import { OFFICIAL_CHARACTERS } from './data/characters.js';
import { parseScriptJson } from './scriptLoader.js';
import { createNewGameState } from './state.js';
import {
  isActuallyAlive,
  registersAsAlive,
  recomputeAuras,
  isDroisoned,
  attemptKill,
  resolveDayExecution,
  checkWinConditions,
  applyCharacterChange,
  onPlayerTargeted
} from './engine.js';
import { buildNightQueue, computeInfoOptions } from './nightLogic.js';
import { validateBagSetup, buildVirtualBagTokens } from './bagLogic.js';
import { BUILTIN_SCRIPTS } from './data/scripts.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Player${i}` }));
}

export function runAllTests() {
  const results = [];
  const test = (name, fn) => {
    try {
      fn();
      results.push({ name, pass: true });
    } catch (e) {
      results.push({ name, pass: false, error: e.message });
    }
  };

  // 1. Exact 181 official roster check
  test('Official Roster contains exactly 181 characters & excludes Qutler', () => {
    const keys = Object.keys(OFFICIAL_CHARACTERS);
    assert(keys.length === 181, `Expected 181, got ${keys.length}`);
    assert(!OFFICIAL_CHARACTERS.qutler, 'Qutler should not be included');
    assert(Boolean(OFFICIAL_CHARACTERS.witch), 'Witch must exist');
    assert(Boolean(OFFICIAL_CHARACTERS.hermit), 'Hermit must exist');
  });

  // 2. Vortox forces Poisoned Townsfolk false info while allowing Drunk true info
  test('Vortox forces Poisoned Townsfolk false info, allows The Drunk true info', () => {
    const tb = parseScriptJson([...BUILTIN_SCRIPTS[0].raw, 'vortox']);
    const state = createNewGameState({ mode: 'st', script: tb, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'empath';
    state.seats[0].droisonSources.push({ id: 'p1', sourceChar: 'poisoner', type: 'poison', expires: 'next_night' });
    state.seats[1].trueCharacterId = 'imp';
    state.seats[1].alignment = 'evil';
    state.seats[2].trueCharacterId = 'drunk';
    state.seats[2].perceivedCharacterId = 'empath';
    state.seats[3].trueCharacterId = 'vortox';
    state.seats[3].alignment = 'evil';
    const empathOpts = computeInfoOptions(state, state.seats[0], 'empath');
    const oneOpt = empathOpts.options.find((o) => o.value === '1');
    assert(oneOpt.forbidden === true, 'Poisoned Empath under Vortox must have 1 marked forbidden!');

    const drunkOpts = computeInfoOptions(state, state.seats[2], 'empath');
    const twoOpt = drunkOpts.options.find((o) => o.value === '2');
    assert(!twoOpt.forbidden, 'The Drunk (Outsider) under Vortox CAN receive true info!');
  });

  // 3. Saint survives execution -> Good does NOT lose; Saint dies by execution -> Evil wins
  test('Saint survived execution vs died by execution', () => {
    const tb = parseScriptJson(BUILTIN_SCRIPTS[0].raw);
    const state = createNewGameState({ mode: 'st', script: tb, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'saint';
    state.seats[0].reminders.push({ uid: 'da1', text: 'Survives Execution', expires: 'dusk' });
    const res1 = resolveDayExecution(state, state.seats[0], state.seats[1]);
    assert(!res1.died && !res1.outcomes.some((o) => o.type === 'WIN_TRIGGER'), 'Saved Saint must not lose!');

    state.seats[0].reminders = [];
    const res2 = resolveDayExecution(state, state.seats[0], state.seats[1]);
    assert(res2.died && res2.outcomes.some((o) => o.type === 'WIN_TRIGGER' && o.team === 'evil'), 'Executed-and-died Saint must lose!');
  });

  // 4. Mayor counts Travellers + Evil Mayor wins for Evil
  test('Mayor counts Travellers for 3-alive check & Evil Mayor wins Evil', () => {
    const tb = parseScriptJson(BUILTIN_SCRIPTS[0].raw);
    const state = createNewGameState({ mode: 'st', script: tb, players: makePlayers(5) });
    state.seats[0].trueCharacterId = 'mayor';
    state.seats[0].alignment = 'evil';
    state.seats[1].trueCharacterId = 'imp';
    state.seats[1].alignment = 'evil';
    state.seats[2].isTraveller = true;
    state.seats[2].trueCharacterId = 'beggar';
    state.seats[3].isDead = true;
    state.seats[4].isDead = true;
    state.dayState.executionsToday = 0;
    const win = checkWinConditions(state, { endOfDay: true });
    assert(win && win.team === 'evil', `Evil Mayor with 3 alive (incl Traveller) must win Evil, got ${JSON.stringify(win)}`);
  });

  // 5. Zombuul dual alive flags
  test('Zombuul 1st death sets registersAsDead while staying isActuallyAlive', () => {
    const bmr = parseScriptJson(BUILTIN_SCRIPTS[1].raw);
    const state = createNewGameState({ mode: 'st', script: bmr, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'zombuul';
    state.seats[0].alignment = 'evil';
    const k = attemptKill(state, state.seats[0], { cause: 'execution' });
    assert(k.fakeDeath === true, 'First Zombuul death must be fake death');
    assert(isActuallyAlive(state.seats[0]) === true, 'Zombuul remains actually alive');
    assert(registersAsAlive(state.seats[0]) === false, 'Zombuul registers as dead');
  });

  // 6. No Dashii skips The Drunk to poison nearest Townsfolk
  test('No Dashii skips The Drunk to poison nearest Townsfolk', () => {
    const snv = parseScriptJson([...BUILTIN_SCRIPTS[2].raw, 'drunk']);
    const state = createNewGameState({ mode: 'st', script: snv, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'nodashii';
    state.seats[0].alignment = 'evil';
    state.seats[1].trueCharacterId = 'drunk';
    state.seats[2].trueCharacterId = 'clockmaker';
    state.seats[6].trueCharacterId = 'savant';
    recomputeAuras(state);
    assert(!isDroisoned(state, state.seats[1]), 'Drunk should not be targeted as Townsfolk');
    assert(isDroisoned(state, state.seats[2]), 'Clockmaker beyond Drunk must be poisoned');
    assert(isDroisoned(state, state.seats[6]), 'Savant CW/CCW neighbor must be poisoned');
  });

  // 7. Philosopher dynamically drunks role created later by Pit-Hag
  test('Philosopher dynamically drunks role created later', () => {
    const snv = parseScriptJson(BUILTIN_SCRIPTS[2].raw);
    const state = createNewGameState({ mode: 'st', script: snv, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'philosopher';
    state.seats[0].gainedAbilityIds = ['dreamer'];
    state.seats[1].trueCharacterId = 'savant';
    recomputeAuras(state);
    assert(!isDroisoned(state, state.seats[1]), 'Savant not drunk yet');
    applyCharacterChange(state, state.seats[1], 'dreamer', { sourceChar: 'pithag' });
    assert(isDroisoned(state, state.seats[1]), 'Newly Pit-Hagged Dreamer must be drunk by Philosopher');
  });

  // 8. Pit-Hag changing into Drunk is silent
  test('Changing player into Drunk or Marionette preserves perceived role silently', () => {
    const tb = parseScriptJson(BUILTIN_SCRIPTS[0].raw);
    const state = createNewGameState({ mode: 'st', script: tb, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'empath';
    state.seats[0].perceivedCharacterId = 'empath';
    const res = applyCharacterChange(state, state.seats[0], 'drunk');
    assert(res.silentConversion === true, 'Conversion to Drunk must be silent');
    assert(state.seats[0].perceivedCharacterId === 'empath', 'Player still thinks they are Empath');
  });

  // 9. Hindu suppresses Sweetheart death trigger
  test('Hindu reincarnation suppresses on-death Sweetheart trigger', () => {
    const snv = parseScriptJson([...BUILTIN_SCRIPTS[2].raw, 'hindu']);
    const state = createNewGameState({ mode: 'st', script: snv, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'sweetheart';
    const k = attemptKill(state, state.seats[0], { cause: 'demon' });
    assert(k.reincarnated === true && state.seats[0].pendingNightDeathTrigger === false, 'Hindu suppresses death trigger');
  });

  // 10. Mastermind suppresses <=2 alive auto-win
  test('Mastermind extra day suppresses Evil <=2 alive auto-win', () => {
    const bmr = parseScriptJson(BUILTIN_SCRIPTS[1].raw);
    const state = createNewGameState({ mode: 'st', script: bmr, players: makePlayers(5) });
    state.specialState.mastermindExtraDayActive = true;
    state.seats[0].isDead = true;
    state.seats[1].isDead = true;
    state.seats[2].isDead = true;
    assert(checkWinConditions(state) === null, 'Mastermind extra day must allow Final 2 play');
  });

  // 11. Truboy Show.json parsing & inline jinxes + legacy weights
  test('Truboy Show.json parses Actor, Truman, Sentinel, Bootlegger, and inline jinxes', () => {
    const truboy = parseScriptJson([
      { id: '_meta', name: 'Truboy Show V1.20', author: 'Jester' },
      'villageidiot', 'recluse', 'vortox', 'sentinel', 'bootlegger',
      { id: 'truman', name: 'Truman', team: 'demon', ability: 'Test', firstNight: 3, otherNight: 3, jinxes: [{ id: 'actor', reason: 'Test jinx' }] },
      { id: 'actor', name: 'Actor', team: 'townsfolk', ability: 'Test', firstNight: 4, otherNight: 4, jinxes: [{ id: 'philosopher', reason: 'No phil' }] }
    ]);
    assert(truboy.autoFabledIds.includes('sentinel') && truboy.autoFabledIds.includes('djinn'), 'Auto-activates Sentinel & Djinn');
    assert(truboy.autoLoricIds.includes('bootlegger'), 'Auto-activates Bootlegger');
    assert(truboy.firstNightOrder.indexOf('truman') < truboy.firstNightOrder.indexOf('actor'), 'Truman (3) comes before Actor (4)');
    assert(truboy.firstNightOrder.indexOf('actor') < truboy.firstNightOrder.indexOf('villageidiot'), 'Actor (4) comes before Village Idiot');
  });

  // 12. Goon intercepts first player-chosen ability even if chooser is poisoned
  test('Goon triggers on poisoned chooser & flips alignment', () => {
    const bmr = parseScriptJson(BUILTIN_SCRIPTS[1].raw);
    const state = createNewGameState({ mode: 'st', script: bmr, players: makePlayers(7) });
    state.seats[0].trueCharacterId = 'poisoner';
    state.seats[0].alignment = 'evil';
    state.seats[0].droisonSources.push({ id: 'x', sourceChar: 'courtier', type: 'drunk', expires: 'dusk' });
    state.seats[1].trueCharacterId = 'goon';
    state.seats[1].alignment = 'good';
    onPlayerTargeted(state, state.seats[0], state.seats[1], { isPlayerChoice: true });
    assert(state.seats[1].alignment === 'evil', 'Goon must turn evil');
  });

  // 13. Virtual Bag Marionette adjacency constraint solver
  test('Virtual Bag places Marionette adjacent to Demon', () => {
    const script = parseScriptJson([...BUILTIN_SCRIPTS[0].raw, 'marionette']);
    const state = createNewGameState({ mode: 'st', script, players: makePlayers(8) });
    state.bagConfig.counts = {
      washerwoman: 1, empath: 1, chef: 1, monk: 1, mayor: 1,
      saint: 1, marionette: 1, imp: 1
    };
    const { seatAssignments } = buildVirtualBagTokens(state);
    const entries = Object.entries(seatAssignments);
    const dSeat = Number(entries.find(([, t]) => t.trueId === 'imp')[0]);
    const mSeat = Number(entries.find(([, t]) => t.trueId === 'marionette')[0]);
    const diff = Math.abs(dSeat - mSeat);
    const dist = Math.min(diff, 8 - diff);
    assert(dist === 1, `Marionette must neighbor Demon, got distance ${dist}`);
  });

  // 14. Night Queue handles multi-holders (Village Idiot x3) & skips impossible pads
  test('Night Queue wakes multiple Village Idiots & skips impossible Undertaker pad', () => {
    const script = parseScriptJson([...BUILTIN_SCRIPTS[0].raw, 'villageidiot']);
    const state = createNewGameState({ mode: 'st', script, players: makePlayers(7) });
    state.nightNumber = 2;
    state.seats[0].trueCharacterId = 'villageidiot';
    state.seats[1].trueCharacterId = 'villageidiot';
    state.seats[2].trueCharacterId = 'villageidiot';
    const q = buildNightQueue(state);
    const viSteps = q.filter((s) => s.slotId === 'villageidiot' && s.type === 'wake');
    const utPads = q.filter((s) => s.slotId === 'undertaker');
    assert(viSteps.length === 3, `Expected 3 VI steps, got ${viSteps.length}`);
    assert(utPads.length === 0, 'Undertaker pad must be skipped when nobody died by execution today');
  });

  // 15. Bag validator Baron +2 Outsiders check
  test('Bag Validator updates Outsiders for Baron', () => {
    const tb = parseScriptJson(BUILTIN_SCRIPTS[0].raw);
    const state = createNewGameState({ mode: 'st', script: tb, players: makePlayers(8) });
    state.bagConfig.counts = {
      washerwoman: 1, empath: 1, chef: 1, monk: 1, mayor: 1,
      butler: 1, baron: 1, imp: 1
    };
    const v = validateBagSetup(state);
    assert(v.expected.minO === 3 && v.warnings.length > 0, '8p Baron expects 3 Outsiders and warns on 1');
  });

  // 16. Demon-killed Ravenkeeper triggers wake on Night 2
  test('Demon-killed Ravenkeeper wakes in Night Queue', () => {
    const tb = parseScriptJson(BUILTIN_SCRIPTS[0].raw);
    const state = createNewGameState({ mode: 'st', script: tb, players: makePlayers(7) });
    state.phase = 'night';
    state.nightNumber = 2;
    state.seats[0].trueCharacterId = 'ravenkeeper';
    attemptKill(state, state.seats[0], { cause: 'demon' });
    const q = buildNightQueue(state);
    assert(q.some((s) => s.slotId === 'ravenkeeper' && s.type === 'wake'), 'Killed Ravenkeeper must wake!');
  });

  // 17. Hermit with Sweetheart triggers pendingNightDeathTrigger
  test('Hermit with Sweetheart on script triggers death trigger', () => {
    const script = parseScriptJson([...BUILTIN_SCRIPTS[2].raw, 'hermit']);
    const state = createNewGameState({ mode: 'st', script, players: makePlayers(7) });
    state.phase = 'night';
    state.nightNumber = 2;
    state.seats[0].trueCharacterId = 'hermit';
    attemptKill(state, state.seats[0], { cause: 'demon' });
    const q = buildNightQueue(state);
    assert(q.some((s) => s.slotId === 'sweetheart' && s.type === 'wake'), 'Hermit must trigger Sweetheart wake!');
  });

  // 18. Choirboy wakes when Demon kills King
  test('Demon killing King triggers Choirboy wake', () => {
    const script = parseScriptJson([...BUILTIN_SCRIPTS[0].raw, 'king', 'choirboy']);
    const state = createNewGameState({ mode: 'st', script, players: makePlayers(7) });
    state.phase = 'night';
    state.nightNumber = 2;
    state.seats[0].trueCharacterId = 'king';
    state.seats[1].trueCharacterId = 'choirboy';
    attemptKill(state, state.seats[0], { cause: 'demon' });
    const q = buildNightQueue(state);
    assert(q.some((s) => s.slotId === 'choirboy' && s.type === 'wake'), 'Choirboy must wake when Demon kills King!');
  });

  return results;
}