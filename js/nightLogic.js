import { getCharDef } from './scriptLoader.js';
import { getCanonicalWeight } from './data/nightsheet.js';
import {
  isActuallyAlive,
  registersAsAlive,
  hasAbility,
  isDroisoned,
  isUnawareEvil,
  isDemonSeat,
  isOnceAbilitySpent,
  hasJinx,
  isFabledActive,
  isLoricActive,
  getSeatAbilities,
  seatHasCharacterOrAbility,
  getPossibleRegistrations,
  getRegistersAliveTotal
} from './engine.js';

export const NIGHT_ACTION_SPEC = {
  // Gained / Character-Pick Roles
  alchemist: { pickPlayers: 0, pickChar: 'minion', hasInfo: false, gainedAbilityCard: true, choiceCardPrompt: null },
  philosopher: { pickPlayers: 0, pickChar: 'good', hasInfo: false, gainedAbilityCard: true, choiceCardPrompt: 'Choose a Good character (or skip)' },
  boffin: { pickPlayers: 0, pickChar: 'good', hasInfo: false, choiceCardPrompt: null },
  courtier: { pickPlayers: 0, pickChar: 'all_script', hasInfo: false, choiceCardPrompt: 'Choose a character (or skip)' },
  ojo: { pickPlayers: 0, pickChar: 'all_script', hasInfo: false, choiceCardPrompt: 'Choose a character to die' },
  engineer: { pickPlayers: 0, pickChar: 'evil', hasInfo: false, choiceCardPrompt: 'Choose new Minions or Demon (or skip)' },
  hatter: { pickPlayers: 0, pickChar: 'evil', hasInfo: false, choiceCardPrompt: 'Choose new Minion/Demon characters' },

  // Pair + Role Deduction Roles
  washerwoman: { mode: 'pair_role', team: 'townsfolk', remPrimary: 'Townsfolk', remWrong: 'Wrong', hasInfo: true },
  librarian: { mode: 'pair_role', team: 'outsider', remPrimary: 'Outsider', remWrong: 'Wrong', hasInfo: true },
  investigator: { mode: 'pair_role', team: 'minion', remPrimary: 'Minion', remWrong: 'Wrong', hasInfo: true },

  // Pure Numeric / YesNo / Direction Info
  chef: { pickPlayers: 0, hasInfo: true },
  empath: { pickPlayers: 0, hasInfo: true },
  clockmaker: { pickPlayers: 0, hasInfo: true },
  oracle: { pickPlayers: 0, hasInfo: true },
  mathematician: { pickPlayers: 0, hasInfo: true },
  juggler: { pickPlayers: 0, hasInfo: true },
  flowergirl: { pickPlayers: 0, hasInfo: true },
  towncrier: { pickPlayers: 0, hasInfo: true },
  shugenja: { pickPlayers: 0, hasInfo: true },
  general: { pickPlayers: 0, hasInfo: true },
  undertaker: { pickPlayers: 0, hasInfo: true, pickChar: 'all_script' },

  // Text / Secret Word / Custom Card Roles
  mezepheles: { pickPlayers: 0, textPrompt: 'Secret Word', defaultText: 'CLOCKWORK', hasInfo: false },
  yaggababble: { pickPlayers: 0, textPrompt: 'Secret Phrase', defaultText: 'I love toast', hasInfo: false },
  amnesiac: { pickPlayers: 0, textPrompt: 'Custom Card / Info', hasInfo: false },
  wizard: { pickPlayers: 0, textPrompt: 'Wizard Card / Effect', hasInfo: false },
  duchess: { pickPlayers: 0, numberRange: [0, 3], hasInfo: false },

  // Direct ST Seat Picks / Status Panels
  noble: { pickPlayers: 3, hasInfo: false, reminderOnPick: 'Know' },
  knight: { pickPlayers: 2, hasInfo: false, useHints: true, reminderOnPick: 'Know' },
  steward: { pickPlayers: 1, hasInfo: false, useHints: true, reminderOnPick: 'Know' },
  bountyhunter: { pickPlayers: 1, hasInfo: false, useHints: true, reminderOnPick: 'Known' },
  grandmother: { pickPlayers: 1, hasInfo: false, useHints: true, reminderOnPick: 'Grandchild', showsTargetRole: true },
  balloonist: { pickPlayers: 1, hasInfo: false, useHints: true, reminderOnPick: 'Seen' },
  highpriestess: { pickPlayers: 1, hasInfo: false },
  king: { pickPlayers: 1, hasInfo: false, aliveOnly: true, showsTargetRole: true },
  lilmonsta: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: null },
  pixie: { pickPlayers: 1, useHints: true, pickChar: 'townsfolk', hasInfo: false },
  cultleader: { pickPlayers: 0, hasInfo: false },

  // Player Choice -> Info
  fortuneteller: { pickPlayers: 2, hasInfo: true, choiceCardPrompt: 'Choose 2 players' },
  chambermaid: { pickPlayers: 2, aliveOnly: true, excludeSelf: true, hasInfo: true, choiceCardPrompt: 'Pick 2 alive players (not yourself)' },
  seamstress: { pickPlayers: 2, excludeSelf: true, hasInfo: true, choiceCardPrompt: 'Choose 2 players (not yourself)' },
  villageidiot: { pickPlayers: 1, hasInfo: true, choiceCardPrompt: 'Choose a player' },
  dreamer: { pickPlayers: 1, excludeSelf: true, excludeTravellers: true, hasInfo: false, pickTwoChars: true, choiceCardPrompt: 'Choose a player' },

  // Player Choice + Character
  pithag: { pickPlayers: 1, pickChar: 'all_script', hasInfo: false, allowAllToggle: true, choiceCardPrompt: 'Choose a player and a character' },
  cerenovus: { pickPlayers: 1, pickChar: 'cerenovus_list', hasInfo: false, choiceCardPrompt: 'Choose a player and a Good character' },
  gambler: { pickPlayers: 1, pickChar: 'all_script', hasInfo: false, choiceCardPrompt: 'Choose a player and guess their character' },
  summoner: { pickPlayers: 1, pickChar: 'demon', hasInfo: false, choiceCardPrompt: 'Choose a player and a Demon' },

  // Choice-Only (Mini-Grim ONLY)
  sailor: { pickPlayers: 1, aliveOnly: true, hasInfo: false, choiceCardPrompt: 'Choose an alive player' },
  poisoner: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to poison' },
  monk: { pickPlayers: 1, excludeSelf: true, hasInfo: false, choiceCardPrompt: 'Choose a player to protect (not yourself)' },
  innkeeper: { pickPlayers: 2, hasInfo: false, choiceCardPrompt: 'Choose 2 players to protect' },
  witch: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to curse' },
  devilsadvocate: { pickPlayers: 1, aliveOnly: true, excludeLastNight: true, hasInfo: false, choiceCardPrompt: 'Choose an alive player' },
  butler: { pickPlayers: 1, excludeSelf: true, hasInfo: false, choiceCardPrompt: 'Choose your Master (not yourself)' },
  exorcist: { pickPlayers: 1, excludeLastNight: true, hasInfo: false, choiceCardPrompt: 'Choose a player (different to last night)' },
  acrobat: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player' },
  preacher: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player' },
  nightwatchman: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player (or skip)' },
  snakecharmer: { pickPlayers: 1, aliveOnly: true, hasInfo: false, choiceCardPrompt: 'Choose an alive player' },
  lycanthrope: { pickPlayers: 1, aliveOnly: true, useHints: true, hasInfo: false, choiceCardPrompt: 'Choose an alive player' },
  huntsman: { pickPlayers: 1, aliveOnly: true, hasInfo: false, choiceCardPrompt: 'Choose a living player (or skip)' },
  professor: { pickPlayers: 1, deadOnly: true, hasInfo: false, choiceCardPrompt: 'Choose a dead player (or skip)' },
  assassin: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to assassinate (or skip)' },
  godfather: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  gossip: { pickPlayers: 1, hasInfo: false },
  harpy: { pickPlayers: 2, hasInfo: false, choiceCardPrompt: 'Choose 2 players' },
  fearmonger: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player' },
  ogre: { pickPlayers: 1, excludeSelf: true, hasInfo: false, choiceCardPrompt: 'Choose a player (not yourself)' },
  organgrinder: { pickPlayers: 0, booleanChoice: ['Sober', 'Drunk until dusk'], hasInfo: false, choiceCardPrompt: 'Choose: Sober or Drunk until dusk?' },
  imp: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  zombuul: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  pukka: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to poison' },
  shabaloth: { pickPlayers: 2, hasInfo: false, choiceCardPrompt: 'Choose 2 players to die' },
  po: { pickPlayers: 3, minPicks: 0, hasInfo: false, choiceCardPrompt: 'Choose 1 player (or none to charge / 3 if charged)' },
  fanggu: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  nodashii: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  vortox: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  lordoftyphon: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  vigormortis: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  kazali: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose a player to die' },
  lleech: { pickPlayers: 1, hasInfo: false, choiceCardPrompt: 'Choose your Host / a player to die' },
  alhadikhia: { pickPlayers: 3, hasInfo: false, choiceCardPrompt: 'Choose 3 players (or skip)' },
  barber: { pickPlayers: 2, minPicks: 0, hasInfo: false, choiceCardPrompt: 'Demon: choose 2 players to swap characters (or skip)' },
  bureaucrat: { pickPlayers: 1, excludeSelf: true, hasInfo: false, choiceCardPrompt: 'Choose a player (not yourself)' },
  thief: { pickPlayers: 1, excludeSelf: true, hasInfo: false, choiceCardPrompt: 'Choose a player (not yourself)' },
  bonecollector: { pickPlayers: 1, deadOnly: true, hasInfo: false, choiceCardPrompt: 'Choose a dead player (or skip)' },
  harlot: { pickPlayers: 1, aliveOnly: true, excludeSelf: true, hasInfo: false, choiceCardPrompt: 'Choose an alive player' },
  barista: { pickPlayers: 1, booleanChoice: ['1: Sober & Healthy', '2: Acts Twice'], hasInfo: false, choiceCardPrompt: null },
  cacklejack: { pickPlayers: 1, pickChar: 'all_script', hasInfo: false, choiceCardPrompt: null }
};

const ONCE_NIGHT_ROLES = new Set([
  'courtier', 'professor', 'bonecollector', 'assassin', 'huntsman', 'nightwatchman', 'seamstress', 'engineer'
]);

const NON_PADDING_SLOTS = new Set([
  'poppygrower', 'tinker', 'damsel', 'snitch', 'legion', 'riot', 'leviathan',
  'gossip', 'sweetheart', 'plaguedoctor', 'moonchild', 'hatter', 'barber', 'lilmonsta'
]);

const DEMON_JINX_NIGHT_PICKS = ['banshee', 'farmer', 'ravenkeeper', 'sage'];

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
  const def = getCharDef(state.script, slotId);
  if (def?.team === 'traveller') return true;
  if (NON_PADDING_SLOTS.has(slotId)) return true;

  if (!isFirstNight) {
    if (slotId === 'grandmother') return true;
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

  const dynamicExtraIds = new Set([...(state.fabledIds || []), ...(state.loricIds || [])]);
  if (state.bagConfig?.lilMonstaActive || state.specialState?.lilMonstaActive) {
    dynamicExtraIds.add('lilmonsta');
  }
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
  const hasNightPickJinxChar = DEMON_JINX_NIGHT_PICKS.some(
    (id) => (state.script?.charIds || []).includes(id) || state.seats.some((s) => seatHasCharacterOrAbility(state, s, id))
  );

  for (const slotId of order) {
    if (slotId === 'dusk') {
      queue.push({ type: 'system', slotId: 'dusk', title: `Night ${state.nightNumber} — Dusk`, reminderText: 'All players close eyes.' });
      if (isFirst && state.seats.some((x) => seatHasCharacterOrAbility(state, x, 'puzzlemaster')) &&
          !state.seats.some((x) => (x.reminders || []).some((r) => r.text === 'Drunk' && r.sourceChar === 'puzzlemaster'))) {
        queue.push({
          type: 'setup_reminder',
          slotId: 'puzzlemaster',
          reminderText: 'Drunk',
          title: 'Place Puzzlemaster "Drunk" Reminder',
          description: 'Tap 1 player to be permanently Puzzlemaster Drunk.'
        });
      }
      continue;
    }
    if (slotId === 'dawn') {
      for (const seat of state.seats) {
        if (!isActuallyAlive(seat)) continue;
        const perceivedOrTrue = (seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette')
          ? seat.perceivedCharacterId
          : seat.trueCharacterId;
        if (['savant', 'fisherman'].includes(perceivedOrTrue) || (perceivedOrTrue === 'amnesiac' && state.customNightConfig?.amnesiac?.wakeMode === 'never')) {
          const def = getCharDef(state.script, perceivedOrTrue);
          queue.push({
            type: 'st_prep',
            slotId: perceivedOrTrue,
            seatIndex: seat.seatIndex,
            title: `Prep Day Info — ${def?.name} (${seat.name})`,
            reminderText: `Write ${def?.name}'s statements/advice ahead of Day ${state.dayNumber + 1}.`
          });
        }
      }

      if (!isFirst && state.seats.some((s) => s.trueCharacterId === 'leviathan' && isActuallyAlive(s)) && hasNightPickJinxChar) {
        queue.push({
          type: 'st_decision',
          slotId: 'leviathan',
          seatIndex: null,
          title: 'Leviathan Jinx — Choose 1 Alive Good Player',
          reminderText: 'Leviathan night jinx: optionally choose 1 alive good player (different to previous nights) for Banshee/Farmer/Ravenkeeper/Sage.'
        });
      }

      if (!isFirst && state.nightState?.cannibalLearnedJinxRole && state.nightState?.cannibalLearnedJinxSeat != null) {
        const cSeat = state.seats[state.nightState.cannibalLearnedJinxSeat];
        const jName = getCharDef(state.script, state.nightState.cannibalLearnedJinxRole)?.name || state.nightState.cannibalLearnedJinxRole;
        if (cSeat && isActuallyAlive(cSeat)) {
          queue.push({
            type: 'st_decision',
            slotId: 'cannibal_jinx',
            seatIndex: cSeat.seatIndex,
            title: `Cannibal Jinx — Wake ${cSeat.name}`,
            reminderText: `Inform Cannibal (${cSeat.name}) that they gained the ${jName} ability.`
          });
        }
      }

      if (!isFirst && state.nightState?.cannibalJugglerActive && state.nightState?.cannibalLearnedJinxSeat != null) {
        const cSeat = state.seats[state.nightState.cannibalLearnedJinxSeat];
        if (cSeat && isActuallyAlive(cSeat)) {
          queue.push({
            type: 'st_decision',
            slotId: 'cannibal_juggler',
            seatIndex: cSeat.seatIndex,
            title: `Cannibal / Juggler Jinx — Wake ${cSeat.name}`,
            reminderText: `Show Cannibal (${cSeat.name}) how many Day 1 Juggler guesses were correct.`
          });
        }
      }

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
      if (isFirst) {
        for (const s of state.seats) {
          if (s.needsBountyHunterEvilWake && s.alignment === 'evil') {
            queue.push({
              type: 'st_decision',
              slotId: 'bountyhunter_evil',
              seatIndex: s.seatIndex,
              title: `Bounty Hunter Evil Townsfolk — ${s.name}`,
              reminderText: `Wake ${s.name} and show them "YOU ARE EVIL".`
            });
          }
        }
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
      if (slotId === 'stormcatcher' && isFirst && !state.specialState?.stormcaughtCharId) {
        queue.push({ type: 'setup_reminder', slotId: 'stormcatcher', reminderText: 'Pick the Stormcaught Good character before waking evil players.' });
      }
      const rTxt = isFirst ? def.firstNightReminder : def.otherNightReminder;
      if (rTxt) queue.push({ type: 'fabled', slotId, title: def.name, reminderText: rTxt });
      continue;
    }

    // Special non-player-wake ST slots
    if (slotId === 'lilmonsta') {
      const lmActive = Boolean(
        state.bagConfig?.lilMonstaActive ||
        state.specialState?.lilMonstaActive ||
        state.seats.some((s) => (s.reminders || []).some((r) => r.text === 'Is The Demon'))
      );
      if (lmActive) {
        queue.push({
          type: 'st_decision',
          slotId: 'lilmonsta',
          seatIndex: null,
          title: isFirst ? "Lil' Monsta — Choose Babysitter" : "Lil' Monsta — Babysitter & Night Kill",
          reminderText: isFirst
            ? "Minions wake together to choose who babysits Lil' Monsta tonight."
            : "Minions choose who babysits Lil' Monsta tonight; Storyteller may also choose 1 player to die."
        });
      }
      continue;
    }

    if (slotId === 'damsel') {
      const damselPresent = getSlotHolders(state, 'damsel').length > 0 ||
        state.seats.some((s) => seatHasCharacterOrAbility(state, s, 'damsel'));
      if (!isFirst && damselPresent && state.nightState?.damselMinionsInformed === false && !poppyGrowerOn && !torOn) {
        queue.push({
          type: 'st_decision',
          slotId: 'damsel',
          seatIndex: null,
          title: 'Damsel Alert — Inform Minions',
          reminderText: 'A Damsel entered play: wake Minions (excluding Marionette) to inform them a Damsel is in play.'
        });
      }
      continue;
    }

    if (slotId === 'snitch') {
      const snitchInPlay = getSlotHolders(state, 'snitch').some(({ seat }) => isActuallyAlive(seat));
      if (isFirst && snitchInPlay && !atheistOn && !torOn && !poppyGrowerOn && (!isTeensy || toymakerOn)) {
        queue.push({
          type: 'st_decision',
          slotId: 'snitch',
          seatIndex: null,
          title: 'Snitch — Show 3 Bluffs to Each Minion',
          reminderText: 'Assign & show 3 not-in-play bluffs to each eligible Minion (excluding Marionette).'
        });
      }
      continue;
    }

    if (slotId === 'leviathan') {
      // Handled pre-Dawn & on Dawn card so it doesn't appear after Dawn
      continue;
    }

    const holders = getSlotHolders(state, slotId);

    if (slotId === 'moonchild') {
      const pendingSeat = holders.find(({ seat }) =>
        seat.pendingNightDeathTrigger && (seat.pendingTriggerAbilities || [seat.trueCharacterId]).includes('moonchild')
      )?.seat;
      const targetArmed = state.nightState?.moonchildTargetSeat != null;
      if (!isFirst && (targetArmed || pendingSeat)) {
        const armSeat = pendingSeat || (state.nightState.moonchildArmedSeat != null ? state.seats[state.nightState.moonchildArmedSeat] : null);
        queue.push({
          type: 'st_decision',
          slotId: 'moonchild',
          seatIndex: armSeat?.seatIndex ?? null,
          title: `Storyteller Decision — Moonchild${armSeat ? ` (${armSeat.name})` : ''}`,
          reminderText: targetArmed
            ? `Moonchild chose ${state.seats[state.nightState.moonchildTargetSeat]?.name}. If Good, they die tonight.`
            : 'If Moonchild publicly chose an alive Good player, kill them tonight (otherwise wait until Day).'
        });
      }
      continue;
    }

    const activeHolders = holders.filter(({ seat, isSimulated }) => {
      if (isUnawareEvil(seat) && !isSimulated) return false;
      if (slotId === 'poppygrower' || slotId === 'scarletwoman') return false;
      if (slotId === 'grandmother') {
        return isFirst ? isActuallyAlive(seat) : Boolean(seat.needsInitialGrandmotherWake && isActuallyAlive(seat));
      }
      if (ONCE_NIGHT_ROLES.has(slotId) && !isSimulated && isOnceAbilitySpent(seat, slotId)) {
        return false;
      }
      if (slotId === 'tinker') return !isFirst && isActuallyAlive(seat);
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
      if (['sweetheart', 'barber', 'hatter', 'plaguedoctor', 'moonchild'].includes(slotId)) {
        return seat.pendingNightDeathTrigger && (seat.pendingTriggerAbilities || [seat.trueCharacterId]).includes(slotId);
      }
      if (['ravenkeeper', 'sage', 'farmer', 'banshee'].includes(slotId)) {
        const levOrRiot = state.seats.some((s) => (s.trueCharacterId === 'leviathan' || s.trueCharacterId === 'riot') && isActuallyAlive(s));
        const diedTonight = seat.pendingNightDeathTrigger && (seat.pendingTriggerAbilities || [seat.trueCharacterId]).includes(slotId);
        return levOrRiot || diedTonight;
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
      if (holders.length === 0 && !isLogicallyImpossiblePad(state, slotId, isFirst)) {
        queue.push({
          type: 'pad',
          slotId,
          title: `Leave some time for ${def.name}`,
          reminderText: 'Pause briefly so players cannot meta whether this character is in play.'
        });
      }
      continue;
    }

    if (slotId === 'legion') {
      const simHolders = activeHolders.filter((h) => h.isSimulated);
      const realLegion = activeHolders.some((h) => !h.isSimulated);
      if (realLegion && !isFirst) {
        queue.push({
          type: 'st_decision',
          slotId: 'legion',
          seatIndex: null,
          title: 'Storyteller Decision — Legion Night Kills',
          reminderText: 'Legion does not wake. Choose 0 or more players to die tonight.'
        });
      }
      for (const { seat } of simHolders) {
        queue.push({
          type: 'wake',
          slotId: 'legion',
          seatIndex: seat.seatIndex,
          isSimulated: true,
          title: `Wake the Lunatic (Legion), ${seat.name}`,
          reminderText: 'Lunatic thinks they are Legion.'
        });
      }
      continue;
    }

    if (slotId === 'riot') {
      if (!isFirst && hasNightPickJinxChar && activeHolders.some((h) => !h.isSimulated)) {
        queue.push({
          type: 'st_decision',
          slotId: 'riot',
          seatIndex: null,
          title: 'Riot Jinx — Choose 1 Alive Good Player',
          reminderText: 'Riot night jinx: optionally choose 1 alive good player (different to previous nights) for Banshee/Farmer/Ravenkeeper/Sage.'
        });
      }
      continue;
    }

    if (slotId === 'hatter') {
      queue.push({
        type: 'st_decision',
        slotId: 'hatter',
        seatIndex: null,
        title: 'Hatter Tea Party — Evil Character Swap',
        reminderText: 'Hatter died: wake living Minions & Demon to pick new Minion/Demon characters (or skip).'
      });
      continue;
    }

    if (slotId === 'barber') {
      const livingDemon = state.seats.find((s) => isDemonSeat(state, s) && isActuallyAlive(s));
      if (livingDemon) {
        queue.push({
          type: 'wake',
          slotId: 'barber',
          seatIndex: livingDemon.seatIndex,
          isSimulated: false,
          title: `Barber Swap — Wake Demon (${livingDemon.name})`,
          reminderText: `Barber died: Demon (${livingDemon.name}) may choose 2 players (not another Demon) to swap characters.`
        });
      }
      continue;
    }

    if (slotId === 'fortuneteller' && !state.seats.some((x) => (x.reminders || []).some((r) => r.text === 'Red Herring'))) {
      queue.push({
        type: 'setup_reminder',
        slotId: 'fortuneteller',
        reminderText: 'Red Herring',
        title: 'Place Fortune Teller "Red Herring" Reminder',
        description: 'Tap 1 Good player on the Grimoire to register as a Demon to the Fortune Teller.'
      });
    } else if (slotId === 'lycanthrope' && !state.seats.some((x) => (x.reminders || []).some((r) => r.text === 'Faux Paw'))) {
      queue.push({
        type: 'setup_reminder',
        slotId: 'lycanthrope',
        reminderText: 'Faux Paw',
        title: 'Place Lycanthrope "Faux Paw" Reminder',
        description: 'Tap 1 Good player on the Grimoire to register as Evil.'
      });
    } else if (slotId === 'eviltwin' && !state.seats.some((x) => (x.reminders || []).some((r) => r.text === 'Twin'))) {
      queue.push({
        type: 'setup_reminder',
        slotId: 'eviltwin',
        reminderText: 'Twin',
        title: 'Place Evil Twin "Twin" Reminder',
        description: 'Tap 1 Good player to be the Good Twin.'
      });
    } else if (slotId === 'villageidiot' && activeHolders.length > 1 && !state.seats.some((x) => (x.reminders || []).some((r) => r.text === 'Drunk' && r.sourceChar === 'villageidiot'))) {
      queue.push({
        type: 'setup_reminder',
        slotId: 'villageidiot',
        reminderText: 'Drunk',
        title: 'Mark 1 Village Idiot as "Drunk"',
        description: 'Multiple Village Idiots in play: tap 1 Village Idiot to be the Drunk Village Idiot.'
      });
    }

    for (const { seat, isSimulated } of activeHolders) {
      if (slotId === 'tinker') {
        queue.push({
          type: 'st_decision',
          slotId: 'tinker',
          seatIndex: seat.seatIndex,
          title: `Storyteller Decision — Tinker (${seat.name})`,
          reminderText: `The Tinker does not wake. Decide whether ${seat.name} dies tonight.`
        });
        continue;
      }

      if (slotId === 'sweetheart') {
        queue.push({
          type: 'st_decision',
          slotId: 'sweetheart',
          seatIndex: seat.seatIndex,
          title: `Storyteller Decision — Sweetheart (${seat.name})`,
          reminderText: `Sweetheart (${seat.name}) died. Choose 1 player to be permanently Drunk.`
        });
        continue;
      }

      if (slotId === 'plaguedoctor') {
        queue.push({
          type: 'st_decision',
          slotId: 'plaguedoctor',
          seatIndex: seat.seatIndex,
          title: `Storyteller Decision — Plague Doctor (${seat.name})`,
          reminderText: `Plague Doctor (${seat.name}) died. Choose a Minion ability for the Storyteller (or apply jinx).`
        });
        continue;
      }

      if (slotId === 'gossip') {
        queue.push({
          type: 'st_decision',
          slotId: 'gossip',
          seatIndex: seat.seatIndex,
          title: `Storyteller Decision — Gossip (${seat.name})`,
          reminderText: state.nightState?.gossipStatementTrue
            ? `Gossip statement was TRUE! Choose 1 player to die tonight.`
            : `Gossip does not wake. If their public statement today was true, choose 1 player to die.`
        });
        continue;
      }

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

export function insertFollowUpSubstep(state, afterIndex, substep) {
  state.nightState.queue.splice(afterIndex + 1, 0, substep);
}

export function scheduleGainedAbilityStep(state, afterIndex, roleId, seatIndex) {
  const isFirst = state.nightNumber === 1;
  const def = getCharDef(state.script, roleId);
  if (!def) return;
  const rText = isFirst ? def.firstNightReminder : def.otherNightReminder;
  if (!rText) return;

  const seat = state.seats[seatIndex];
  const step = {
    type: 'wake',
    slotId: roleId,
    seatIndex,
    isSimulated: false,
    title: `Wake the ${def.name} (${seat.name})`,
    reminderText: rText,
    wraithAlert: false
  };

  const curSlotId = state.nightState.queue[afterIndex]?.slotId;
  const curW = getCanonicalWeight(curSlotId, isFirst) ?? 50;
  const newW = getCanonicalWeight(roleId, isFirst);

  if (newW === null || newW <= curW) {
    state.nightState.queue.splice(afterIndex + 1, 0, step);
  } else {
    const existingPadIdx = state.nightState.queue.findIndex((q, idx) => idx > afterIndex && q.slotId === roleId && q.type === 'pad');
    if (existingPadIdx >= 0) {
      state.nightState.queue[existingPadIdx] = step;
    } else {
      let ins = state.nightState.queue.length - 1;
      for (let i = afterIndex + 1; i < state.nightState.queue.length; i++) {
        const iw = getCanonicalWeight(state.nightState.queue[i].slotId, isFirst);
        if (iw !== null && iw > newW) {
          ins = i;
          break;
        }
      }
      state.nightState.queue.splice(ins, 0, step);
    }
  }
}

export function getPairRoleSuggestions(state, roleId) {
  const spec = NIGHT_ACTION_SPEC[roleId];
  const team = spec.team;
  const remPrimary = spec.remPrimary;
  const remWrong = spec.remWrong;

  const prePrimarySeat = state.seats.find((s) => (s.reminders || []).some((r) => r.text === remPrimary && r.sourceChar === roleId));
  const preWrongSeat = state.seats.find((s) => (s.reminders || []).some((r) => r.text === remWrong && r.sourceChar === roleId));

  const inPlayRoleHolders = {};
  for (const cid of state.script.charIds) {
    const def = getCharDef(state.script, cid);
    if (def?.team !== team) continue;
    const holders = state.seats.filter((s) =>
      s.trueCharacterId === cid ||
      (roleId === 'librarian' && s.trueCharacterId === 'hermit') ||
      getPossibleRegistrations(state, s).misregisteredTeams.has(team)
    ).map((s) => s.seatIndex);
    if (holders.length > 0) inPlayRoleHolders[cid] = holders;
  }

  return {
    prePrimarySeatIndex: prePrimarySeat?.seatIndex ?? null,
    preWrongSeatIndex: preWrongSeat?.seatIndex ?? null,
    inPlayRoleHolders
  };
}

export function computeInfoOptions(state, seat, roleId, pickedSeats = []) {
  const trueDef = getCharDef(state.script, seat.trueCharacterId);
  const isTrueTownsfolk = trueDef?.team === 'townsfolk';
  const droisoned = isDroisoned(state, seat) || seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette';
  const baristaSober = (seat.reminders || []).some((r) => r.text === 'Sober & Healthy');
  const vortoxActive = state.seats.some((s) => s.trueCharacterId === 'vortox' && isActuallyAlive(s) && hasAbility(state, s)) && !baristaSober;

  const vortoxMustBeFalse = vortoxActive && isTrueTownsfolk;
  const unrestricted = droisoned || vortoxMustBeFalse;

  const droisonNote = seat.trueCharacterId === 'drunk'
    ? `${seat.name} is The Drunk`
    : seat.trueCharacterId === 'marionette'
    ? `${seat.name} is The Marionette`
    : vortoxMustBeFalse
    ? `Vortox forces false Townsfolk info`
    : droisoned
    ? `${seat.name} is Drunk/Poisoned`
    : '';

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

  const pickRecommended = (options) => {
    const blue = options.find((o) => o.isTrue && !o.forbidden);
    if (blue) return { val: blue.value, reason: blue.recommendedReason };
    const green = options.find((o) => !o.forbidden && o.recommendedReason);
    if (green) return { val: green.value, reason: green.recommendedReason };
    const anyAllowed = options.find((o) => !o.forbidden);
    return { val: anyAllowed ? anyAllowed.value : options[0]?.value ?? null, reason: anyAllowed?.recommendedReason || null };
  };

  const makeNumericResult = (trueVals, minV, maxV, trueReasonFn) => {
    const trueSet = new Set(trueVals);
    const options = [];
    for (let v = minV; v <= maxV; v++) {
      const isTrue = trueSet.has(v);
      const forbidden = vortoxMustBeFalse && isTrue;
      const tier = isTrue && !forbidden ? 'blue' : (unrestricted && !isTrue ? 'green' : 'grey');
      const reason = isTrue
        ? (forbidden ? `TRUE (${v}) — Forbidden by Vortox` : trueReasonFn(v))
        : (unrestricted ? `${droisonNote} — false option` : null);
      options.push({
        value: String(v),
        label: forbidden ? `${v} (TRUE — Forbidden by Vortox)` : `${v}`,
        isTrue,
        forbidden,
        tier,
        recommendedReason: reason
      });
    }
    const rec = pickRecommended(options);
    return { kind: 'number', options, recommendedValue: rec.val, recommendedReason: rec.reason, vortoxMustBeFalse, droisoned, allowOverride: true };
  };

  if (roleId === 'chef') {
    const pairs = computeChefPairs(state);
    return makeNumericResult(pairs, 0, Math.max(1, state.seats.length - 1), (v) =>
      v === 0 ? '0 because no adjacent players register as Evil' : `${v} adjacent pair(s) of Evil-registering players`
    );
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
    const nDesc = neighbors.map((n) => `${n.name} (${n.alignment})`).join(' & ');
    return makeNumericResult(Array.from(vals), 0, 2, (v) => `${v} because alive neighbors are ${nDesc}`);
  }

  if (roleId === 'clockmaker') {
    return makeNumericResult(computeClockmakerDistances(state), 1, Math.max(1, Math.floor(state.seats.length / 2)), (v) =>
      `${v} step(s) from Demon to nearest Minion`
    );
  }

  if (roleId === 'oracle') {
    const deadSeats = state.seats.filter((s) => !registersAsAlive(s));
    const evilNames = deadSeats.filter((s) => getPossibleRegistrations(state, s).alignments.has('evil')).map((s) => s.name);
    return makeNumericResult(computeSumOfAlignments(state, deadSeats, 'evil'), 0, Math.max(1, deadSeats.length), (v) =>
      evilNames.length ? `${v} dead evil (${evilNames.join(', ')})` : '0 dead evil players'
    );
  }

  if (roleId === 'chambermaid') {
    const upcomingMathSeatIndices = new Set(
      (state.nightState?.queue || [])
        .slice((state.nightState?.stepIndex ?? -1) + 1)
        .filter((q) => q.type === 'wake' && !q.isSimulated && q.slotId === 'mathematician' && q.seatIndex != null)
        .map((q) => q.seatIndex)
    );
    const wokeNames = pickedSeats
      .filter((p) => p.wokeDueToOwnAbility || upcomingMathSeatIndices.has(p.seatIndex))
      .map((p) => p.name);
    return makeNumericResult([wokeNames.length], 0, 2, (v) =>
      wokeNames.length ? `${v} because ${wokeNames.join(' & ')} woke tonight` : '0 because neither picked player woke tonight'
    );
  }

  if (roleId === 'mathematician') {
    const abNames = state.seats.filter((s) => s.seatIndex !== seat.seatIndex && s.malfunctionedTonight).map((s) => s.name);
    return makeNumericResult([abNames.length], 0, Math.max(1, state.seats.length - 1), (v) =>
      abNames.length ? `${v} because ${abNames.join(', ')} malfunctioned` : '0 malfunctions tonight'
    );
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
    return makeNumericResult(vals, 0, Math.min(5, Math.max(1, guesses.length)), (v) => `${v} matching Day 1 Juggler guess(es)`);
  }

  if (['flowergirl', 'towncrier', 'fortuneteller', 'seamstress', 'villageidiot'].includes(roleId)) {
    if (roleId === 'villageidiot') {
      let trueSet = new Set(['Good', 'Evil']);
      let reasonTrue = 'Target alignment';
      if (pickedSeats.length === 1) {
        const t = pickedSeats[0];
        const regs = getPossibleRegistrations(state, t);
        trueSet = new Set();
        if (regs.alignments.has('good')) trueSet.add('Good');
        if (regs.alignments.has('evil')) trueSet.add('Evil');
        reasonTrue = `${t.name} is ${t.alignment.toUpperCase()}${regs.alignments.size > 1 ? ' (can misregister)' : ''}`;
      }
      const opts = ['Good', 'Evil'].map((v) => {
        const isTrue = trueSet.has(v);
        const forbidden = vortoxMustBeFalse && isTrue;
        return {
          value: v,
          label: forbidden ? `${v} (TRUE — Forbidden by Vortox)` : v,
          isTrue,
          forbidden,
          tier: isTrue && !forbidden ? 'blue' : (unrestricted && !isTrue ? 'green' : 'grey'),
          recommendedReason: isTrue ? reasonTrue : (unrestricted ? `${droisonNote} — false option` : null)
        };
      });
      const rec = pickRecommended(opts);
      return { kind: 'alignment', options: opts, recommendedValue: rec.val, recommendedReason: rec.reason, vortoxMustBeFalse, droisoned, allowOverride: true };
    }

    let trueSet = new Set(['Yes', 'No']);
    let trueReason = 'Matches game state';
    if (roleId === 'fortuneteller' && pickedSeats.length === 2) {
      trueSet = computeFortuneTellerTruth(state, pickedSeats);
      const rh = pickedSeats.find((p) => (p.reminders || []).some((r) => r.text === 'Red Herring'));
      const dem = pickedSeats.find((p) => isDemonSeat(state, p));
      const rec = pickedSeats.find((p) => getPossibleRegistrations(state, p).misregisteredTeams.has('demon'));
      if (dem) trueReason = `Yes because ${dem.name} is the Demon`;
      else if (rh) trueReason = `Yes because ${rh.name} is Red Herring`;
      else if (rec) trueReason = `Yes possible because ${rec.name} can register as Demon`;
      else trueReason = `No because neither ${pickedSeats[0].name} nor ${pickedSeats[1].name} is Demon or Red Herring`;
    } else if (roleId === 'seamstress' && pickedSeats.length === 2) {
      trueSet = computeSeamstressTruth(state, pickedSeats);
      trueReason = `${pickedSeats[0].name} is ${pickedSeats[0].alignment}, ${pickedSeats[1].name} is ${pickedSeats[1].alignment}`;
    } else if (roleId === 'flowergirl') {
      const voted = state.dayState.nominationsToday.some((n) => n.demonVoted);
      trueSet = new Set([voted ? 'Yes' : 'No']);
      trueReason = voted ? 'Yes because a Demon voted today' : 'No because no Demon voted today';
    } else if (roleId === 'towncrier') {
      const nommed = state.dayState.nominationsToday.some((n) => n.minionNominated);
      trueSet = new Set([nommed ? 'Yes' : 'No']);
      trueReason = nommed ? 'Yes because a Minion nominated today' : 'No because no Minion nominated today';
    }

    const options = ['Yes', 'No'].map((v) => {
      const isTrue = trueSet.has(v);
      const forbidden = vortoxMustBeFalse && isTrue;
      return {
        value: v,
        label: forbidden ? `${v} (TRUE — Forbidden by Vortox)` : v,
        isTrue,
        forbidden,
        tier: isTrue && !forbidden ? 'blue' : (unrestricted && !isTrue ? 'green' : 'grey'),
        recommendedReason: isTrue ? trueReason : (unrestricted ? `${droisonNote} — false option` : null)
      };
    });
    const rec = pickRecommended(options);
    return { kind: 'yesno', options, recommendedValue: rec.val, recommendedReason: rec.reason, vortoxMustBeFalse, droisoned, allowOverride: true };
  }

  if (roleId === 'shugenja') {
    const { out: dirs, cwDist, ccwDist } = computeShugenjaDirectionsDetailed(state, seat);
    const options = ['Clockwise', 'Anti-Clockwise'].map((d) => {
      const isTrue = dirs.has(d);
      const forbidden = vortoxMustBeFalse && isTrue;
      const reason = isTrue
        ? (cwDist === ccwDist ? `${d} (equidistant at ${cwDist} steps)` : `${d} (${Math.min(cwDist, ccwDist)} steps vs ${Math.max(cwDist, ccwDist)})`)
        : (unrestricted ? `${droisonNote} — false direction` : null);
      return {
        value: d,
        label: forbidden ? `${d} (TRUE — Forbidden by Vortox)` : d,
        isTrue,
        forbidden,
        tier: isTrue && !forbidden ? 'blue' : (unrestricted && !isTrue ? 'green' : 'grey'),
        recommendedReason: reason
      };
    });
    const rec = pickRecommended(options);
    return { kind: 'direction', options, recommendedValue: rec.val, recommendedReason: rec.reason, vortoxMustBeFalse, droisoned, allowOverride: true };
  }

  if (roleId === 'general') {
    const opts = [
      { value: 'Good', label: 'Good is winning (Thumbs Up)', isTrue: false, tier: 'blue', recommendedReason: 'Storyteller judgment' },
      { value: 'Evil', label: 'Evil is winning (Thumbs Down)', isTrue: false, tier: 'grey', recommendedReason: 'Storyteller judgment' },
      { value: 'Neither', label: 'Neither / Even (Thumb Sideways)', isTrue: false, tier: 'grey', recommendedReason: 'Storyteller judgment' }
    ];
    return { kind: 'general', options: opts, recommendedValue: 'Good', recommendedReason: 'Storyteller assessment of current game state', vortoxMustBeFalse, droisoned, allowOverride: true };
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
  } else if (roleId === 'grandmother') {
    for (const s of state.seats) validSeatHints[s.seatIndex] = getPossibleRegistrations(state, s).alignments.has('good');
  } else if (roleId === 'lycanthrope') {
    for (const s of state.seats) validSeatHints[s.seatIndex] = registersAsAlive(s) && getPossibleRegistrations(state, s).alignments.has('good');
  } else if (roleId === 'pixie') {
    for (const s of state.seats) {
      validSeatHints[s.seatIndex] = s.seatIndex !== seat.seatIndex && getPossibleRegistrations(state, s).teams.has('townsfolk');
    }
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
        recommendedReason: !isTrue ? reason : 'In play'
      };
    });

  if (roleId === 'librarian') {
    const zeroOutsiders = !state.seats.some((s) => getPossibleRegistrations(state, s).teams.has('outsider'));
    scriptRoleOptions.unshift({
      value: 'zero_outsiders',
      label: zeroOutsiders && vortoxMustBeFalse ? '0 Outsiders (TRUE — Forbidden by Vortox)' : '0 Outsiders',
      team: 'outsider',
      isTrue: zeroOutsiders,
      forbidden: zeroOutsiders && vortoxMustBeFalse
    });
  }

  return {
    kind: 'role_or_multi',
    roleOptions: scriptRoleOptions,
    validSeatHints,
    recommendedReason: droisoned ? `${droisonNote} — any option valid` : 'Valid script targets highlighted',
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

function computeShugenjaDirectionsDetailed(state, seat) {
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
  return { out, cwDist, ccwDist };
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