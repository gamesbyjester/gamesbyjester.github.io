import { getCharDef } from './scriptLoader.js';
import { registersAsAlive } from './engine.js';

export function generateGrimReveal(state) {
  const aliveFinal3Ids = new Set(
    state.seats.filter((s) => !s.isTraveller && registersAsAlive(s)).length <= 4
      ? state.seats.filter((s) => registersAsAlive(s)).map((s) => s.seatIndex)
      : []
  );

  const withheldSeats = new Set();
  for (const s of state.seats) {
    if (s.alignment === 'evil' || aliveFinal3Ids.has(s.seatIndex)) {
      withheldSeats.add(s.seatIndex);
    }
  }

  const maskNameAndRole = (seat) => {
    const def = getCharDef(state.script, seat.trueCharacterId);
    if (!withheldSeats.has(seat.seatIndex)) {
      if (seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'lunatic') {
        const pDef = getCharDef(state.script, seat.perceivedCharacterId);
        return `${seat.name} (who thought they were ${pDef?.name || 'another role'}, actually ${def?.name})`;
      }
      return `${seat.name} (${def?.name || '?'})`;
    }
    if (seat.bluffs && seat.bluffs.length > 0) {
      const bluffName = getCharDef(state.script, seat.bluffs[0])?.name || seat.bluffs[0];
      return `${seat.name} (claiming ${bluffName} — we'll get back to what they really were later!)`;
    }
    return `${seat.name} (whose real role we'll reveal at the end!)`;
  };

  const beats = [];

  // 1. Setup & Script Summary
  beats.push({
    title: `Setup — ${state.script.name}`,
    body: `${state.seats.length} players gathered in Ravenswood Bluff.` +
      (state.fabledIds?.length ? ` Active Fabled: ${state.fabledIds.map((id) => getCharDef(state.script, id)?.name || id).join(', ')}.` : '') +
      (state.loricIds?.length ? ` Active Loric: ${state.loricIds.map((id) => getCharDef(state.script, id)?.name || id).join(', ')}.` : '') +
      (state.demonBluffs?.length ? ` Demon bluffs were: ${state.demonBluffs.map((id) => getCharDef(state.script, id)?.name || id).join(', ')}.` : '')
  });

  // 2. Chronological Timeline
  for (const ev of state.timeline || []) {
    let text = ev.text || '';
    if (ev.seatIndex != null && state.seats[ev.seatIndex] && withheldSeats.has(ev.seatIndex) && ev.maskedText) {
      text = ev.maskedText;
    }
    beats.push({
      title: ev.phaseLabel || 'Event',
      body: text
    });
  }

  // Fallback seat summary if timeline was sparse
  if ((state.timeline || []).length === 0) {
    beats.push({
      title: 'Early Roles',
      body: state.seats
        .filter((s) => !withheldSeats.has(s.seatIndex))
        .map((s) => maskNameAndRole(s))
        .join(' • ') || 'All key players survived to the final climax!'
    });
  }

  // 3. Final Reveal Climax (unmask all withheld Evil, Final 3, Drunk, Marionette, Lunatic!)
  const unmaskLines = state.seats
    .filter((s) => withheldSeats.has(s.seatIndex) || s.trueCharacterId === 'drunk' || s.trueCharacterId === 'marionette' || s.trueCharacterId === 'lunatic')
    .map((s) => {
      const def = getCharDef(state.script, s.trueCharacterId);
      const extra = s.trueCharacterId === 'drunk' || s.trueCharacterId === 'marionette' || s.trueCharacterId === 'lunatic'
        ? ` (believed ${getCharDef(state.script, s.perceivedCharacterId)?.name})`
        : '';
      return `• ${s.name}: ${s.alignment.toUpperCase()} ${def?.name || s.trueCharacterId}${extra}`;
    });

  beats.push({
    title: 'Final Reveal!',
    isClimax: true,
    body: (state.winner ? `${state.winner.team.toUpperCase()} WINS! (${state.winner.reason})\n\n` : '') +
      unmaskLines.join('\n')
  });

  return beats;
}