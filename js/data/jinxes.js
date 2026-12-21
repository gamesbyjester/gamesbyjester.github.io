// Complete canonical Djinn Jinx registry (including Cannibal/Golem & Boffin/Damsel)

export function jinxPairKey(idA, idB) {
  const a = String(idA).toLowerCase().replace(/[^a-z0-9]/g, '');
  const b = String(idB).toLowerCase().replace(/[^a-z0-9]/g, '');
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

const RAW_JINX_LIST = [
  // Townsfolk
  ['alchemist', 'boffin', 'If the Alchemist has the Boffin ability, the Alchemist does not learn what ability the Demon has.', 'ALCHEMIST_BOFFIN_HIDE'],
  ['alchemist', 'marionette', 'An Alchemist-Marionette has no Marionette ability & the Marionette is in play.', 'ALCHEMIST_MARIONETTE'],
  ['alchemist', 'mastermind', 'An Alchemist-Mastermind has no Mastermind ability & the Mastermind is not-in-play.', 'ALCHEMIST_MASTERMIND'],
  ['alchemist', 'organgrinder', 'If the Alchemist has the Organ Grinder ability, the Organ Grinder is in play. If both are sober, both are drunk.', 'ALCHEMIST_OG_BOTH_DRUNK'],
  ['alchemist', 'spy', 'An Alchemist-Spy has no Spy ability & a Spy is in play. After each execution, a living Alchemist-Spy may publicly guess a living player as the Spy. If correct, the Demon must choose the Spy tonight.', 'ALCHEMIST_SPY_GUESS'],
  ['alchemist', 'summoner', 'The Alchemist-Summoner does not get bluffs, and chooses which Demon but not which player. If they die before this happens, evil wins. [No Demon]', 'ALCHEMIST_SUMMONER'],
  ['alchemist', 'widow', 'An Alchemist-Widow has no Widow ability & a Widow is in play. After each execution, a living Alchemist-Widow may publicly guess a living player as the Widow. If correct, the Demon must choose the Widow tonight.', 'ALCHEMIST_WIDOW_GUESS'],
  ['alchemist', 'wraith', 'An Alchemist-Wraith has no Wraith ability & a Wraith is in play. After each execution, a living Alchemist-Wraith may publicly guess a living player as the Wraith. If correct, the Demon must choose the Wraith tonight.', 'ALCHEMIST_WRAITH_GUESS'],
  ['bountyhunter', 'kazali', 'If the Kazali turns the Bounty Hunter into a Minion, an evil Townsfolk is not created.', 'BH_KAZALI_NO_EVIL_TF'],
  ['bountyhunter', 'philosopher', 'If the Philosopher gains the Bounty Hunter ability, a Townsfolk might turn evil.', 'BH_PHILOSOPHER'],
  ['cannibal', 'butler', 'If the Cannibal gains the Butler ability, the Cannibal learns this.', 'CANNIBAL_LEARN_BUTLER'],
  ['cannibal', 'golem', 'If the Cannibal gains the Golem ability, they learn this.', 'CANNIBAL_LEARN_GOLEM'],
  ['cannibal', 'juggler', 'If the Juggler guesses on their first day and dies by execution, tonight the living Cannibal learns how many guesses the Juggler got correct.', 'CANNIBAL_JUGGLER'],
  ['cannibal', 'princess', 'If the Cannibal nominated, executed, & killed the Princess today, the Demon doesn\'t kill tonight.', 'CANNIBAL_PRINCESS_NO_KILL'],
  ['cannibal', 'zealot', 'If the Cannibal gains the Zealot ability, the Cannibal learns this.', 'CANNIBAL_LEARN_ZEALOT'],
  ['magician', 'legion', 'If the Magician is in play, during the Demon info step, Legion wake in separate groups. Each group learns which players are good, but does not learn the Magician.', 'MAGICIAN_LEGION'],
  ['magician', 'marionette', 'If the Magician is alive, the Demon doesn\'t know which neighbor is the Marionette.', 'MAGICIAN_MARIONETTE_HIDE'],
  ['magician', 'spy', 'When the Spy sees the Grimoire, the Demon and Magician\'s character tokens are removed.', 'MAGICIAN_GRIM_STRIP'],
  ['magician', 'vizier', 'If the Vizier is in play, the Magician has no ability but is immune to the Vizier\'s ability.', 'MAGICIAN_VIZIER_IMMUNE'],
  ['magician', 'widow', 'When the Widow sees the Grimoire, the Demon and Magician\'s character tokens are removed.', 'MAGICIAN_GRIM_STRIP'],
  ['magician', 'wraith', 'After each execution, the living Magician may publicly guess a living player as the Wraith. If correct, the Demon must choose the Wraith tonight.', 'MAGICIAN_WRAITH_GUESS'],
  ['mathematician', 'chambermaid', 'The Chambermaid can detect if the Mathematician will wake tonight.', 'MATH_CHAMBERMAID_DETECT'],
  ['mathematician', 'drunk', 'The Mathematician learns if the Drunk\'s ability yielded false info or failed to work properly.', 'MATH_DRUNK_DETECT'],
  ['mathematician', 'lunatic', 'The Mathematician learns if the Lunatic attacks a different player than the real Demon attacked.', 'MATH_LUNATIC_DETECT'],
  ['mathematician', 'marionette', 'The Mathematician learns if the Marionette\'s ability yielded false info or failed to work properly.', 'MATH_MARIONETTE_DETECT'],

  // Outsiders
  ['butler', 'organgrinder', 'If the Organ Grinder is causing eyes closed voting, the Butler may raise their hand to vote but their vote is only counted if their master voted too.', 'BUTLER_OG_COUNT'],
  ['heretic', 'baron', 'Only 1 jinxed character can be in play.', 'SINGLE_JINX_IN_PLAY'],
  ['heretic', 'godfather', 'Only 1 jinxed character can be in play.', 'SINGLE_JINX_IN_PLAY'],
  ['heretic', 'lleech', 'Only 1 jinxed character can be in play.', 'SINGLE_JINX_IN_PLAY'],
  ['heretic', 'pithag', 'Only 1 jinxed character can be in play.', 'SINGLE_JINX_IN_PLAY'],
  ['heretic', 'spy', 'Only 1 jinxed character can be in play.', 'SINGLE_JINX_IN_PLAY'],
  ['heretic', 'widow', 'Only 1 jinxed character can be in play.', 'SINGLE_JINX_IN_PLAY'],
  ['plaguedoctor', 'baron', 'If the Storyteller would gain the Baron ability, up to two players become Outsiders.', 'PD_BARON_OUTSIDERS'],
  ['plaguedoctor', 'boomdandy', 'If the Storyteller would gain the Boomdandy ability, a player becomes the Boomdandy.', 'PD_BECOMES_BOOMDANDY'],
  ['plaguedoctor', 'eviltwin', 'If the Storyteller would gain the Evil Twin ability, a player becomes the Evil Twin.', 'PD_BECOMES_EVILTWIN'],
  ['plaguedoctor', 'fearmonger', 'If the Storyteller would gain the Fearmonger ability, a Minion gains it, and learns this.', 'PD_MINION_GAINS'],
  ['plaguedoctor', 'goblin', 'If the Storyteller would gain the Goblin ability, a Minion gains it, and learns this.', 'PD_MINION_GAINS'],
  ['plaguedoctor', 'marionette', 'If the Storyteller would gain the Marionette ability, one of the Demon\'s good neighbors becomes the Marionette.', 'PD_MARIONETTE'],
  ['plaguedoctor', 'scarletwoman', 'If the Storyteller would gain the Scarlet Woman ability, a Minion gains it, and learns this.', 'PD_MINION_GAINS'],
  ['plaguedoctor', 'spy', 'If the Storyteller would gain the Spy ability, a Minion gains it, and learns this.', 'PD_MINION_GAINS'],
  ['plaguedoctor', 'wraith', 'If the Storyteller would gain the Wraith ability, a Minion gains it, and learns this.', 'PD_MINION_GAINS'],
  ['recluse', 'ogre', 'If the Recluse registers as evil to the Ogre, the Ogre learns that they are evil.', 'RECLUSE_OGRE_LEARN'],
  ['recluse', 'sage', 'The Recluse might register as the Demon to the Sage.', 'RECLUSE_SAGE'],

  // Minions
  ['boffin', 'cultleader', 'If the Demon has the Cult Leader ability, they can\'t turn good due to this ability.', 'NO_TURN_GOOD'],
  ['boffin', 'damsel', 'If the Demon has the Damsel ability, the Damsel is in play.', 'BOFFIN_DAMSEL_IN_PLAY'],
  ['boffin', 'drunk', 'The Demon cannot have the Drunk ability.', 'BOFFIN_FORBID'],
  ['boffin', 'goon', 'If the Demon has the Goon ability, they can\'t turn good due to this ability.', 'NO_TURN_GOOD'],
  ['boffin', 'heretic', 'The Demon cannot have the Heretic ability.', 'BOFFIN_FORBID'],
  ['boffin', 'ogre', 'The Demon cannot have the Ogre ability.', 'BOFFIN_FORBID'],
  ['boffin', 'politician', 'The Demon cannot have the Politician ability.', 'BOFFIN_FORBID'],
  ['boffin', 'villageidiot', 'If there is a spare token, the Boffin can give the Demon the Village Idiot ability.', 'SPARE_VI_TOKEN'],
  ['cerenovus', 'goblin', 'The Cerenovus may choose to make a player mad that they are the Goblin.', 'CERENOVUS_GOBLIN'],
  ['marionette', 'balloonist', 'If the Marionette thinks that they are the Balloonist, an Outsider might have been added during setup.', 'MARIONETTE_BALLOONIST_SETUP'],
  ['marionette', 'huntsman', 'If the Marionette thinks that they are the Huntsman, the Damsel was added during setup.', 'MARIONETTE_HUNTSMAN_SETUP'],
  ['marionette', 'kazali', 'If there would be a Marionette in play, they enter play after the Demon & must start as their neighbor.', 'MARIONETTE_POST_DEMON_NEIGHBOR'],
  ['marionette', 'lilmonsta', 'If there would be a Marionette in play, they enter play after the Demon & must start as their neighbor.', 'MARIONETTE_POST_DEMON_NEIGHBOR'],
  ['marionette', 'summoner', 'If there would be a Marionette in play, they enter play after the Demon & must start as their neighbor.', 'MARIONETTE_POST_DEMON_NEIGHBOR'],
  ['mastermind', 'vigormortis', 'A Mastermind that has their ability keeps it if the Vigormortis dies.', 'MASTERMIND_VIGOR_KEEP'],
  ['pithag', 'cultleader', 'If the Pit-Hag turns an evil player into the Cult Leader, they can\'t turn good due to their own ability.', 'NO_TURN_GOOD'],
  ['pithag', 'damsel', 'If a Pit-Hag creates a Damsel, the Storyteller chooses which player it is.', 'PITHAG_DAMSEL_ST'],
  ['pithag', 'goon', 'If the Pit-Hag turns an evil player into the Goon, they can\'t turn good due to their own ability.', 'NO_TURN_GOOD'],
  ['pithag', 'ogre', 'If the Pit-Hag turns an evil player into the Ogre, they can\'t turn good due to their own ability.', 'NO_TURN_GOOD'],
  ['pithag', 'politician', 'If the Pit-Hag turns an evil player into the Politician, they can\'t turn good due to their own ability.', 'NO_TURN_GOOD'],
  ['pithag', 'villageidiot', 'If there is a spare token, the Pit-Hag can create an extra Village Idiot. If so, the drunk Village Idiot might change.', 'PITHAG_VI'],
  ['scarletwoman', 'alhadikhia', 'If there would be two Demons, one of which was the Scarlet Woman, the Scarlet Woman becomes the Scarlet Woman again.', 'SW_NO_TWO_DEMONS'],
  ['scarletwoman', 'fanggu', 'If there would be two Demons, one of which was the Scarlet Woman, the Scarlet Woman remains the Scarlet Woman.', 'SW_NO_TWO_DEMONS'],
  ['spy', 'damsel', 'If the Spy is (or has been) in play, the Damsel is poisoned.', 'DAMSEL_PERMA_POISON'],
  ['spy', 'ogre', 'The Spy registers as evil to the Ogre.', 'SPY_OGRE_EVIL'],
  ['spy', 'poppygrower', 'If the Poppy Grower has their ability, the Spy does not see the Grimoire.', 'PG_BLOCK_GRIM'],
  ['summoner', 'clockmaker', 'The Summoner registers as the Demon to the Clockmaker.', 'SUMMONER_CLOCKMAKER_DEMON'],
  ['summoner', 'courtier', 'If the living Summoner has no ability, the Storyteller has the Summoner ability.', 'SUMMONER_ST_FALLBACK'],
  ['summoner', 'engineer', 'If the living Summoner is removed from play, the Storyteller has the Summoner ability.', 'SUMMONER_ST_FALLBACK'],
  ['summoner', 'hatter', 'If the Summoner creates a second living Demon, deaths tonight are arbitrary.', 'SUMMONER_ARBITRARY_DEATHS'],
  ['summoner', 'kazali', 'If the Summoner creates a second living Demon, deaths tonight are arbitrary.', 'SUMMONER_ARBITRARY_DEATHS'],
  ['summoner', 'lordoftyphon', 'If a Lord of Typhon is summoned, they must neighbor a Minion & their other neighbor becomes an evil Minion.', 'SUMMONER_TYPHON'],
  ['summoner', 'pithag', 'If the Summoner creates a second living Demon, deaths tonight are arbitrary.', 'SUMMONER_ARBITRARY_DEATHS'],
  ['summoner', 'poppygrower', 'If the Poppy Grower is alive on the 3rd night, the Summoner chooses which Demon but not which player.', 'SUMMONER_PG_N3'],
  ['summoner', 'preacher', 'If the living Summoner has no ability, the Storyteller has the Summoner ability.', 'SUMMONER_ST_FALLBACK'],
  ['summoner', 'pukka', 'The Summoner may summon a Pukka on the 2nd night instead of the 3rd.', 'SUMMONER_PUKKA_N2'],
  ['summoner', 'zombuul', 'If the Summoner summons a dead player into the Zombuul, the Zombuul has already "died once".', 'SUMMONER_ZOMBUUL_DIED_ONCE'],
  ['vizier', 'alsaahir', 'The Storyteller doesn\'t declare the Vizier is in play.', 'NO_VIZIER_ANNOUNCE'],
  ['vizier', 'courtier', 'If the Vizier loses their ability, they learn this, and cannot die during the day.', 'VIZIER_DISABLED_STILL_SAFE'],
  ['vizier', 'fearmonger', 'The Vizier wakes with the Fearmonger, learns who they choose and cannot choose to immediately execute that player.', 'VIZIER_FEARMONGER'],
  ['vizier', 'investigator', 'The Storyteller doesn\'t declare the Vizier is in play.', 'NO_VIZIER_ANNOUNCE'],
  ['vizier', 'politician', 'The Politician might register as evil to the Vizier.', 'VIZIER_MAY_EVIL'],
  ['vizier', 'preacher', 'If the Vizier loses their ability, they learn this, and cannot die during the day.', 'VIZIER_DISABLED_STILL_SAFE'],
  ['vizier', 'zealot', 'The Zealot might register as evil to the Vizier.', 'VIZIER_MAY_EVIL'],
  ['widow', 'damsel', 'If the Widow is (or has been) in play, the Damsel is poisoned.', 'DAMSEL_PERMA_POISON'],
  ['widow', 'poppygrower', 'If the Poppy Grower has their ability, the Widow does not see the Grimoire.', 'PG_BLOCK_GRIM'],

  // Demons
  ['alhadikhia', 'mastermind', 'If the Al-Hadikhia dies by execution, and the Mastermind is alive, the Al-Hadikhia chooses 3 good players tonight: if all 3 choose to live, evil wins. Otherwise, good wins.', 'ALHADIKHIA_MM_EXEC'],
  ['alhadikhia', 'princess', 'If the Princess nominated & executed a player on their 1st day, no one dies to the Al-Hadikhia tonight.', 'ALHADIKHIA_PRINCESS_SAFE'],
  ['legion', 'engineer', 'If Legion is created, all evil players become Legion. If Legion is in play, the Engineer starts knowing this but has no ability.', 'LEGION_CONVERSION'],
  ['legion', 'hatter', 'If Legion is created, all evil players become Legion. If Legion is in play, the Hatter has no ability.', 'LEGION_CONVERSION'],
  ['legion', 'minstrel', 'If Legion died by execution today, Legion keeps their ability, but the Minstrel might learn they are Legion.', 'LEGION_KEEPS_LEARN'],
  ['legion', 'politician', 'The Politician might register as evil to Legion.', 'LEGION_MAY_EVIL'],
  ['legion', 'preacher', 'If the Preacher chooses Legion, Legion keeps their ability, but the Preacher might learn they are Legion.', 'LEGION_KEEPS_LEARN'],
  ['legion', 'summoner', 'If Legion is summoned, all evil players become Legion.', 'LEGION_SUMMON_ALL'],
  ['legion', 'zealot', 'The Zealot might register as evil to Legion.', 'LEGION_MAY_EVIL'],
  ['leviathan', 'banshee', 'Each night*, the Leviathan chooses an alive good player (different to previous nights): a chosen Banshee dies & gains their ability.', 'LEVIATHAN_NIGHT_TRIGGER'],
  ['leviathan', 'exorcist', 'If the Leviathan nominates and executes the Exorcist-chosen player, good wins.', 'LEVIATHAN_EXEC_PROT_WIN'],
  ['leviathan', 'farmer', 'Each night*, the Leviathan chooses an alive good player (different to previous nights): a chosen Farmer uses their ability but does not die.', 'LEVIATHAN_NIGHT_TRIGGER'],
  ['leviathan', 'grandmother', 'If the Leviathan is in play and the Grandchild dies by execution, evil wins.', 'LEVIATHAN_GRANDCHILD_LOSS'],
  ['leviathan', 'hatter', 'The Leviathan cannot enter play after day 5.', 'LEVIATHAN_NO_DAY6'],
  ['leviathan', 'innkeeper', 'If the Leviathan nominates and executes an Innkeeper-protected player, good wins.', 'LEVIATHAN_EXEC_PROT_WIN'],
  ['leviathan', 'king', 'If the Leviathan is in play, and at least 1 player is dead, the King learns an alive character each night.', 'KING_1_DEAD'],
  ['leviathan', 'mayor', 'If the Leviathan and the Mayor are alive on day 5 & no execution occurs, good wins.', 'LEVIATHAN_MAYOR_DAY5'],
  ['leviathan', 'monk', 'If the Leviathan nominates and executes the Monk-protected player, good wins.', 'LEVIATHAN_EXEC_PROT_WIN'],
  ['leviathan', 'pithag', 'The Leviathan cannot enter play after day 5.', 'LEVIATHAN_NO_DAY6'],
  ['leviathan', 'ravenkeeper', 'Each night*, the Leviathan chooses an alive player (different to previous nights): a chosen Ravenkeeper uses their ability but does not die.', 'LEVIATHAN_NIGHT_TRIGGER'],
  ['leviathan', 'sage', 'Each night*, the Leviathan chooses an alive good player (different to previous nights): a chosen Sage uses their ability but does not die.', 'LEVIATHAN_NIGHT_TRIGGER'],
  ['leviathan', 'soldier', 'If the Leviathan nominates and executes the Soldier, good wins.', 'LEVIATHAN_EXEC_PROT_WIN'],
  ['lilmonsta', 'hatter', 'If the Hatter dies & the Demon chooses Lil\' Monsta, they also choose a Minion to become.', 'LILMONSTA_HATTER'],
  ['lilmonsta', 'magician', 'If the Magician is alive, the Storyteller chooses which Minion babysits Lil\' Monsta.', 'LILMONSTA_MAGICIAN_ST'],
  ['lilmonsta', 'poppygrower', 'If Lil\' Monsta & the Poppy Grower are alive, Minions wake one by one, until one of them chooses to take the Lil\' Monsta token.', 'LILMONSTA_PG_SERIAL'],
  ['lilmonsta', 'psychopath', 'If the Psychopath is babysitting Lil\' Monsta, they die when executed.', 'LILMONSTA_BABYSITTER_DIES'],
  ['lilmonsta', 'scarletwoman', 'If Lil\' Monsta dies with 5 or more players alive, the Scarlet Woman babysits Lil\' Monsta for the rest of the game.', 'LILMONSTA_SW'],
  ['lilmonsta', 'vizier', 'If the Vizier is babysitting Lil\' Monsta, they die when executed.', 'LILMONSTA_BABYSITTER_DIES'],
  ['lleech', 'mastermind', 'If the Mastermind is alive and the Lleech host dies by execution, the Lleech lives but loses their ability.', 'LLEECH_MM_HOST_EXEC'],
  ['lleech', 'slayer', 'If the Slayer slays the Lleech host, the host dies.', 'LLEECH_SLAYER_HOST'],
  ['riot', 'atheist', 'During a riot, if the Storyteller is nominated, players vote. If they are "about to die", the game ends. If not, they nominate again.', 'RIOT_ATHEIST'],
  ['riot', 'banshee', 'Each night*, Riot chooses an alive good player (different to previous nights): a chosen Banshee dies & gains their ability.', 'RIOT_NIGHT_TRIGGER'],
  ['riot', 'exorcist', 'If Riot nominates and executes the Exorcist-chosen player, good wins.', 'RIOT_EXEC_PROT_WIN'],
  ['riot', 'farmer', 'Each night*, Riot chooses an alive good player (different to previous nights): a chosen Farmer uses their ability but does not die.', 'RIOT_NIGHT_TRIGGER'],
  ['riot', 'grandmother', 'If Riot is in play and the Grandchild dies by execution, evil wins.', 'RIOT_GRANDCHILD_LOSS'],
  ['riot', 'innkeeper', 'If Riot nominates and executes an Innkeeper-protected player, good wins.', 'RIOT_EXEC_PROT_WIN'],
  ['riot', 'king', 'If Riot is in play, and at least 1 player is dead, the King learns an alive character each night.', 'KING_1_DEAD'],
  ['riot', 'mayor', 'The Mayor may choose to stop the riot. If they do so when only 1 Riot is alive, good wins. Otherwise, evil wins.', 'RIOT_MAYOR'],
  ['riot', 'monk', 'If Riot nominates and executes the Monk-protected player, good wins.', 'RIOT_EXEC_PROT_WIN'],
  ['riot', 'ravenkeeper', 'Each night*, Riot chooses an alive good player (different to previous nights): a chosen Ravenkeeper uses their ability but does not die.', 'RIOT_NIGHT_TRIGGER'],
  ['riot', 'sage', 'Each night*, Riot chooses an alive good player (different to previous nights): a chosen Sage uses their ability but does not die.', 'RIOT_NIGHT_TRIGGER'],
  ['riot', 'soldier', 'If Riot nominates and executes the Soldier, good wins.', 'RIOT_EXEC_PROT_WIN'],
  ['vortox', 'banshee', 'If the Vortox kills the Banshee, all players learn that the Banshee has died.', 'VORTOX_BANSHEE_ANNOUNCE'],
  ['yaggababble', 'exorcist', 'If the Exorcist chooses the Yaggababble, the Yaggababble does not kill tonight.', 'YAGGABABBLE_EXORCIST']
];

export const OFFICIAL_JINXES = Object.fromEntries(
  RAW_JINX_LIST.map(([a, b, reason, hook]) => [
    jinxPairKey(a, b),
    { a, b, reason, hook }
  ])
);

export function getActiveScriptJinxes(scriptCharIds, customJinxPairs = []) {
  const idSet = new Set(scriptCharIds);
  const results = new Map();

  for (const [key, j] of Object.entries(OFFICIAL_JINXES)) {
    if (idSet.has(j.a) && idSet.has(j.b)) {
      results.set(key, j);
    }
  }
  for (const cj of customJinxPairs) {
    if (idSet.has(cj.a) && idSet.has(cj.b)) {
      const key = jinxPairKey(cj.a, cj.b);
      results.set(key, { a: cj.a, b: cj.b, reason: cj.reason, hook: cj.hook || 'CUSTOM' });
    }
  }
  return Array.from(results.values());
}