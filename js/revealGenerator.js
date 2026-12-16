import { getCharDef } from './scriptLoader.js';
import { registersAsAlive } from './engine.js';

export function generateGrimReveal(state) {
  const aliveFinalSeats = state.seats.filter((s) => registersAsAlive(s));
  const aliveFinal3Ids = new Set(
    state.seats.filter((s) => !s.isTraveller && registersAsAlive(s)).length <= 4
      ? aliveFinalSeats.map((s) => s.seatIndex)
      : []
  );

  const withheldSeats = new Set();
  for (const s of state.seats) {
    if (s.alignment === 'evil' || aliveFinal3Ids.has(s.seatIndex)) {
      withheldSeats.add(s.seatIndex);
    }
  }

  const formatSeatRole = (s) => {
    const def = getCharDef(state.script, s.trueCharacterId);
    const baseName = def?.name || s.trueCharacterId || 'Unknown';
    if (s.trueCharacterId === 'drunk' || s.trueCharacterId === 'marionette' || s.trueCharacterId === 'lunatic') {
      const pDef = getCharDef(state.script, s.perceivedCharacterId);
      return `${s.alignment.toUpperCase()} ${baseName} (thought they were ${pDef?.name || 'another role'})`;
    }
    return `${s.alignment.toUpperCase()} ${baseName}`;
  };

  const beats = [];

  // 1. Setup Summary
  beats.push({
    title: `Setup — ${state.script.name}`,
    body: `${state.seats.length} players gathered in Ravenswood Bluff.` +
      (state.fabledIds?.length ? ` Active Fabled: ${state.fabledIds.map((id) => getCharDef(state.script, id)?.name || id).join(', ')}.` : '') +
      (state.loricIds?.length ? ` Active Loric: ${state.loricIds.map((id) => getCharDef(state.script, id)?.name || id).join(', ')}.` : '') +
      (state.demonBluffs?.length ? ` Demon bluffs were: ${state.demonBluffs.map((id) => getCharDef(state.script, id)?.name || id).join(', ')}.` : '')
  });

  // 2. Chronological Game Beats (Masking Evil & Final 3 until the end, while capturing ALL deaths, resurrections & executions)
  let lastExecutionEvent = null;
  for (const ev of state.timeline || []) {
    if (ev.kind === 'execution_death' || ev.kind === 'execution_survived') {
      lastExecutionEvent = ev;
    }
    let text = ev.text || '';
    if (ev.seatIndex != null && state.seats[ev.seatIndex] && withheldSeats.has(ev.seatIndex) && ev.maskedText) {
      const s = state.seats[ev.seatIndex];
      const bluffHint = s.bluffs?.length ? ` (claiming ${getCharDef(state.script, s.bluffs[0])?.name || s.bluffs[0]})` : '';
      text = ev.maskedText + bluffHint;
    }
    beats.push({
      title: ev.phaseLabel || 'Event',
      body: text
    });
  }

  // 3. Complete Death & Resurrection Ledger (every dead/resurrected player + when + character)
  const deathEntries = state.seats
    .filter((s) => (s.deathHistory || []).length > 0)
    .map((s) => `• ${s.name} — ${formatSeatRole(s)}: ${s.deathHistory.join(' → ')}`);

  if (deathEntries.length > 0) {
    beats.push({
      title: 'Deaths & Resurrections Throughout the Game',
      body: deathEntries.join('\n')
    });
  }

  // 4. Final Living Players & Climax (ending on the final execution if applicable!)
  const survivorLines = aliveFinalSeats.map((s) => `• ${s.name}: ${formatSeatRole(s)}`);
  const remainingWithheld = state.seats
    .filter((s) => withheldSeats.has(s.seatIndex) && !registersAsAlive(s))
    .map((s) => `• ${s.name} (Dead Evil): ${formatSeatRole(s)}`);

  const finalExecLine = lastExecutionEvent
    ? `\n\nFinal Execution: ${lastExecutionEvent.text}`
    : '';

  beats.push({
    title: 'Final Reveal & Survivors!',
    isClimax: true,
    body:
      `Final Living Players (${aliveFinalSeats.length}):\n` +
      (survivorLines.join('\n') || '• None') +
      (remainingWithheld.length ? `\n\nEarlier Dead Evil:\n${remainingWithheld.join('\n')}` : '') +
      finalExecLine +
      (state.winner ? `\n\n🏆 ${state.winner.team.toUpperCase()} WINS! — ${state.winner.reason}` : '')
  });

  return beats;
}