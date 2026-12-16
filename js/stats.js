import { getCharDef } from './scriptLoader.js';

export function buildGameHistoryRecord(state, playerWinnerOverrides = {}) {
  const winnerTeam = state.winner?.team || 'good';
  const seats = state.seats.map((s) => {
    const won = s.seatIndex in playerWinnerOverrides
      ? Boolean(playerWinnerOverrides[s.seatIndex])
      : s.alignment === winnerTeam;
    return {
      playerId: s.playerId,
      name: s.name,
      trueCharacterId: s.trueCharacterId,
      perceivedCharacterId: s.perceivedCharacterId,
      startingAlignment: s.characterHistory?.[0]?.includes('evil') ? 'evil' : (
        ['minion', 'demon'].includes(getCharDef(state.script, s.trueCharacterId)?.team) ? 'evil' : s.alignment
      ),
      endingAlignment: s.alignment,
      won,
      bluffs: [...(s.bluffs || [])],
      isTraveller: Boolean(s.isTraveller),
      diedDay: s.deathHistory?.[0] || null
    };
  });

  return {
    id: state.id,
    mode: state.mode, // 'st' | 'player'
    date: Date.now(),
    scriptId: state.script.id,
    scriptName: state.script.name,
    playerCount: state.seats.length,
    dayCount: state.dayNumber,
    winnerTeam,
    winReason: state.winner?.reason || '',
    hereticFlipped: Boolean(state.winner?.hereticFlipped),
    seats,
    timeline: state.timeline || [],
    revealText: null
  };
}

export function computeGlobalGameStats(history, modeFilter = 'st') {
  const games = history.filter((g) => modeFilter === 'all' || g.mode === modeFilter);
  const total = games.length;
  const goodWins = games.filter((g) => g.winnerTeam === 'good').length;
  const evilWins = games.filter((g) => g.winnerTeam === 'evil').length;

  const byScript = {};
  const byCharacter = {};
  const bluffCounts = {};

  for (const g of games) {
    byScript[g.scriptName] = (byScript[g.scriptName] || 0) + 1;
    for (const s of g.seats || []) {
      const cid = s.trueCharacterId || 'unknown';
      if (!byCharacter[cid]) byCharacter[cid] = { id: cid, played: 0, wins: 0 };
      byCharacter[cid].played += 1;
      if (s.won) byCharacter[cid].wins += 1;

      for (const b of s.bluffs || []) {
        bluffCounts[b] = (bluffCounts[b] || 0) + 1;
      }
    }
  }

  return {
    totalGames: total,
    goodWins,
    evilWins,
    goodWinPct: total ? Math.round((goodWins / total) * 100) : 0,
    evilWinPct: total ? Math.round((evilWins / total) * 100) : 0,
    topScripts: Object.entries(byScript).sort((a, b) => b[1] - a[1]),
    characterStats: Object.values(byCharacter).sort((a, b) => b.played - a.played),
    commonBluffs: Object.entries(bluffCounts).sort((a, b) => b[1] - a[1])
  };
}

export function computePlayerStats(history, players, modeFilter = 'st') {
  const games = history.filter((g) => modeFilter === 'all' || g.mode === modeFilter);
  const map = new Map();

  for (const p of players) {
    map.set(p.id, {
      playerId: p.id,
      name: p.name,
      games: 0,
      wins: 0,
      goodGames: 0,
      goodWins: 0,
      evilGames: 0,
      evilWins: 0,
      chars: {},
      bluffs: {},
      scripts: {}
    });
  }

  for (const g of games) {
    for (const s of g.seats || []) {
      let rec = map.get(s.playerId);
      if (!rec) {
        rec = {
          playerId: s.playerId,
          name: s.name,
          games: 0,
          wins: 0,
          goodGames: 0,
          goodWins: 0,
          evilGames: 0,
          evilWins: 0,
          chars: {},
          bluffs: {},
          scripts: {}
        };
        map.set(s.playerId, rec);
      }
      rec.games += 1;
      if (s.won) rec.wins += 1;
      if (s.endingAlignment === 'evil') {
        rec.evilGames += 1;
        if (s.won) rec.evilWins += 1;
      } else {
        rec.goodGames += 1;
        if (s.won) rec.goodWins += 1;
      }
      const cid = s.trueCharacterId || 'unknown';
      rec.chars[cid] = (rec.chars[cid] || 0) + 1;
      rec.scripts[g.scriptName] = (rec.scripts[g.scriptName] || 0) + 1;
      for (const b of s.bluffs || []) {
        rec.bluffs[b] = (rec.bluffs[b] || 0) + 1;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
}