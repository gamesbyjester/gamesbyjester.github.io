import { store } from '../state.js';
import { getCharDef } from '../scriptLoader.js';
import { ALL_CHARACTER_LIST } from '../data/characters.js';
import { bindIconImg, createFallbackBadgeDataUrl, GENERIC_SVGS, renderCustomIconHtml } from '../icons.js';
import { wakeLock } from '../hardware.js';
import { getBaseDistribution, getValidDemonBluffs } from '../bagLogic.js';
import {
  isActuallyAlive,
  registersAsAlive,
  isDroisoned,
  hasAbility,
  isDemonSeat,
  isPrincessBlockingDemonKill,
  isUnawareEvil,
  getEligibleEvilRecipients,
  getPossibleRegistrations,
  getAliveNeighbors,
  isLoricActive,
  hasJinx,
  seatHasCharacterOrAbility,
  isOnceAbilitySpent,
  canMayorBounce,
  transferBoffinAbility,
  refreshAcrobatWatches,
  recomputeAuras,
  attemptKill,
  resolvePukkaDelayedKill,
  resolveAlHadikhiaNight,
  applyAlignmentChange,
  applyCharacterChange,
  onPlayerTargeted,
  expireReminders,
  checkWinConditions,
  logTimeline
} from '../engine.js';
import {
  NIGHT_ACTION_SPEC,
  buildNightQueue,
  computeInfoOptions,
  buildSpyGrimSnapshot,
  getPairRoleSuggestions,
  insertFollowUpSubstep,
  scheduleGainedAbilityStep
} from '../nightLogic.js';
import { registerScreen, navigate, showToast, openModal, closeModal, escapeHtml } from './router.js';
import { attachSlideHandler } from './bagUI.js';
import { openEndGameModal } from './grimCanvas.js';

export function registerNightScreen() {
  registerScreen('night', renderNightScreen);
}

function startNewNightIfNeeded(state) {
  if (state.nightState.active) return;
  store.commit((d) => {
    d.phase = 'night';
    d.nightNumber += 1;
    expireReminders(d, 'next_night');
    for (const s of d.seats) {
      s.wokeDueToOwnAbility = false;
      s.malfunctionedTonight = false;
      s.organGrinderDrunkTonight = false;
    }
    d.nightState.goonTriggeredTonight = false;
    d.nightState.demonNoKillTonight = false;
    d.nightState.arbitraryDeathsTonight = false;
    d.nightState.acrobatWatches = [];
    d.nightState.kingKilledByDemonTonight = false;
    d.nightState.bountyHunterKnownDied = false;
    d.nightState.active = true;
    d.nightState.stepIndex = 0;
    d.nightState.queue = buildNightQueue(d);
    logTimeline(d, { phaseLabel: `Night ${d.nightNumber}`, kind: 'phase', text: `Night ${d.nightNumber} begins.` });
  }, { recordUndo: false });
  store.createNightBoundaryAutoSave('start');
}

function filterCharactersForSpec(state, pickCharMode, showAllOverride) {
  const baseList = showAllOverride
    ? ALL_CHARACTER_LIST.filter((c) => !['fabled', 'loric', 'traveller'].includes(c.team))
    : (state.script.charIds || []).map((id) => getCharDef(state.script, id)).filter(Boolean);

  if (pickCharMode === 'minion') return baseList.filter((c) => c.team === 'minion');
  if (pickCharMode === 'demon') return baseList.filter((c) => c.team === 'demon');
  if (pickCharMode === 'townsfolk') return baseList.filter((c) => c.team === 'townsfolk');
  if (pickCharMode === 'good') return baseList.filter((c) => c.team === 'townsfolk' || c.team === 'outsider');
  if (pickCharMode === 'evil') return baseList.filter((c) => c.team === 'minion' || c.team === 'demon');
  if (pickCharMode === 'cerenovus_list') {
    return baseList.filter((c) => c.team === 'townsfolk' || c.team === 'outsider' || c.id === 'goblin');
  }
  return baseList;
}

function surfaceKillOutcomes(events = []) {
  for (const ev of events) {
    if (ev?.message) showToast(ev.message, 3800);
  }
  const winEvt = events.find((e) => e?.type === 'WIN_TRIGGER');
  if (winEvt) {
    openEndGameModal({ team: winEvt.team, reason: winEvt.reason, hereticFlipped: winEvt.hereticFlipped });
    return true;
  }
  return false;
}

function resolveNightAcrobatsIfEnteringDawn(state) {
  const queue = state.nightState?.queue || [];
  const step = queue[state.nightState?.stepIndex || 0];
  if (!step || step.slotId !== 'dawn') return;

  const hasUnresolved = (state.nightState?.acrobatWatches || []).some((w) => {
    const acro = state.seats[w.acrobatSeatIndex];
    return acro && isActuallyAlive(acro);
  });
  if (!hasUnresolved) return;

  let events = [];
  store.commit((d) => {
    refreshAcrobatWatches(d);
    for (const w of d.nightState.acrobatWatches || []) {
      const acro = d.seats[w.acrobatSeatIndex];
      if (w.triggered && acro && isActuallyAlive(acro) && hasAbility(d, acro, 'acrobat')) {
        const res = attemptKill(d, acro, { cause: 'acrobat' });
        events.push(...res.events);
      }
    }
    d.nightState.acrobatWatches = [];
  }, { recordUndo: false });
  surfaceKillOutcomes(events);
}

function renderNightScreen(root) {
  const s = store.state;
  if (!s) return navigate('menu');
  startNewNightIfNeeded(s);
  wakeLock.acquire();

  let lastRenderedStepKey = null;
  let pickedSeatIndices = [];
  let selectedInfoVal = null;
  let selectedInfoReason = null;
  let selectedCharId = '';
  let selectedChar2Id = '';
  let pairPrimaryIdx = null;
  let pairWrongIdx = null;
  let pairPickTarget = 'primary';
  let choiceRevealed = false;
  let overrideMode = false;
  let showAllCharPicker = false;
  let customOverrideText = '';
  let sailorDrunkSelf = true;
  let innkeeperDrunkPos = 0;
  let kazaliAssignments = {};
  let hatterDraft = {};

  const container = document.createElement('div');
  container.className = 'night-console';

  const resetStepLocalState = (state, step) => {
    pickedSeatIndices = [];
    selectedInfoVal = null;
    selectedInfoReason = null;
    selectedCharId = '';
    selectedChar2Id = '';
    pairPrimaryIdx = null;
    pairWrongIdx = null;
    pairPickTarget = 'primary';
    choiceRevealed = false;
    overrideMode = false;
    showAllCharPicker = false;
    customOverrideText = '';
    sailorDrunkSelf = true;
    innkeeperDrunkPos = 0;
    kazaliAssignments = {};
    hatterDraft = {};

    const spec = NIGHT_ACTION_SPEC[step?.slotId] || {};
    if (spec.defaultText) {
      customOverrideText = spec.defaultText;
    } else if (spec.numberRange) {
      selectedInfoVal = String(spec.numberRange[0]);
      selectedInfoReason = 'Select count for visitors';
    } else if (spec.booleanChoice) {
      selectedInfoVal = spec.booleanChoice[0];
      selectedInfoReason = 'Default choice';
    } else if (spec.mode === 'pair_role') {
      const sug = getPairRoleSuggestions(state, step.slotId);
      if (sug.prePrimarySeatIndex != null) {
        pairPrimaryIdx = sug.prePrimarySeatIndex;
        selectedCharId = state.seats[pairPrimaryIdx]?.trueCharacterId || '';
      }
      if (sug.preWrongSeatIndex != null) pairWrongIdx = sug.preWrongSeatIndex;
    } else if (step?.type === 'wake' && spec.hasInfo && (spec.pickPlayers || 0) === 0 && step.seatIndex != null) {
      const infoRes = computeInfoOptions(state, state.seats[step.seatIndex], step.slotId, []);
      if (infoRes.recommendedValue != null) {
        selectedInfoVal = infoRes.recommendedValue;
        selectedInfoReason = infoRes.recommendedReason || null;
      }
    } else if (step?.slotId === 'hatter') {
      for (const e of getEligibleEvilRecipients(state).filter((x) => isActuallyAlive(x))) {
        hatterDraft[e.seatIndex] = e.trueCharacterId;
      }
    } else if (step?.slotId === 'moonchild' && state.nightState?.moonchildTargetSeat != null) {
      pickedSeatIndices = [state.nightState.moonchildTargetSeat];
    } else if (step?.slotId === 'lordoftyphon' && state.nightNumber === 1 && step.seatIndex != null) {
      const nonTravCount = state.seats.filter((x) => !x.isTraveller).length;
      const needed = getBaseDistribution(nonTravCount).minion + 1;
      const minions = state.script.charIds.filter((id) => getCharDef(state.script, id)?.team === 'minion');
      const n = state.seats.length;
      const picked = [];
      for (let d = 1; picked.length < needed && d < n; d++) {
        for (const dir of [1, -1]) {
          if (picked.length >= needed) break;
          const cand = state.seats[(step.seatIndex + dir * d + n * 2) % n];
          if (cand && !cand.isTraveller && !picked.includes(cand.seatIndex)) {
            picked.push(cand.seatIndex);
            kazaliAssignments[cand.seatIndex] = minions[picked.length - 1] || minions[0] || 'poisoner';
          }
        }
      }
      pickedSeatIndices = picked;
    }
  };

  const draw = () => {
    const state = store.state;
    const ns = state.nightState;
    const queue = ns.queue || [];
    const step = queue[ns.stepIndex] || queue[queue.length - 1];
    if (!step) return;

    const stepKey = `${ns.stepIndex}_${step.slotId}_${step.type}`;
    if (stepKey !== lastRenderedStepKey) {
      lastRenderedStepKey = stepKey;
      resetStepLocalState(state, step);
    }

    const sideHtml = `
      <aside class="night-side">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>Night ${state.nightNumber}</strong>
          <button id="n-to-grim" class="btn btn-sm btn-ghost">Grim</button>
        </div>
        <button id="n-custom-card" class="btn btn-sm btn-primary">✨ Custom Nightcard</button>
        <div class="grim-sidebar-title" style="margin-top:4px;">Night Steps (${ns.stepIndex + 1}/${queue.length})</div>
        <div style="display:flex;flex-direction:column;gap:4px;overflow-y:auto;flex:1;">
          ${queue.map((q, i) => `
            <button class="btn btn-sm ${i === ns.stepIndex ? 'btn-primary' : i < ns.stepIndex ? 'btn-ghost' : ''}" data-jump="${i}" style="justify-content:flex-start;text-align:left;opacity:${i < ns.stepIndex ? 0.55 : 1};">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${i + 1}. ${escapeHtml(q.title)}</span>
            </button>
          `).join('')}
        </div>
      </aside>
    `;

    let mainHtml = '';
    let activeHintsRes = null;

    if (step.type === 'pad') {
      mainHtml = `
        <div class="card" style="background:#0a0d16;border-color:#262e42;">
          <span class="pill">Bluff Padding</span>
          <h2 style="margin:8px 0;">${escapeHtml(step.title)}</h2>
          <p class="muted">${escapeHtml(step.reminderText)}</p>
          <button id="n-next" class="btn btn-primary btn-lg">Continue →</button>
        </div>
      `;
    } else if (step.type === 'setup_reminder') {
      mainHtml = `
        <div class="card" style="background:#0a0d16;border-color:#eab308;">
          <span class="pill pill-warn">Setup Reminder Required</span>
          <h2 style="margin:6px 0;">${escapeHtml(step.title || `Setup ${step.slotId}`)}</h2>
          <p class="muted">${escapeHtml(step.description || step.reminderText)}</p>
          ${step.slotId === 'stormcatcher' ? `
            <select id="sr-char" style="width:100%;margin-bottom:8px;">
              ${state.script.charIds.filter((id) => ['townsfolk', 'outsider'].includes(getCharDef(state.script, id)?.team)).map((id) => `<option value="${id}">${escapeHtml(getCharDef(state.script, id)?.name)}</option>`).join('')}
            </select>
            <button id="sr-storm-ok" class="btn btn-primary">Set Stormcaught Character →</button>
          ` : `<div id="sr-grim-box" class="mini-grim-wrap" style="width:360px;height:250px;"></div>
               <button id="n-next" class="btn btn-sm btn-ghost" style="margin-top:6px;">Skip →</button>`}
        </div>
      `;
    } else if (step.type === 'fabled') {
      mainHtml = renderFabledStepHtml(state, step, selectedInfoVal);
    } else if (step.type === 'st_decision') {
      mainHtml = renderStDecisionStepHtml(state, step, pickedSeatIndices, selectedCharId, kazaliAssignments, hatterDraft);
    } else if (step.type === 'st_prep') {
      const target = state.seats[step.seatIndex];
      const droisoned = target ? (isDroisoned(state, target) || target.trueCharacterId === 'drunk') : false;
      mainHtml = `
        <div class="card" style="background:#0a0d16;border-color:#3b82f6;">
          <span class="pill pill-good">Prep Day Info Ahead of Dawn</span>
          <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
          <p class="muted">${escapeHtml(step.reminderText)} ${droisoned ? '<strong class="text-warn">(Player is Droisoned/Drunk!)</strong>' : ''}</p>
          <textarea id="n-prep-txt" rows="3" placeholder="Write statements/advice for tomorrow's private chat..." style="width:100%;"></textarea>
          <div style="display:flex;gap:8px;margin-top:8px;">
            <button id="n-save-prep" class="btn btn-primary">Save to Day Checklist &amp; Next →</button>
            <button id="n-next" class="btn btn-ghost">Skip →</button>
          </div>
        </div>
      `;
    } else if (step.type === 'system' && step.slotId === 'dusk') {
      mainHtml = `
        <div class="card" style="background:#0a0d16;">
          <h2 style="margin:0 0 6px 0;">${escapeHtml(step.title)}</h2>
          <p>${escapeHtml(step.reminderText)}</p>
          ${state.specialState.xaanNight === state.nightNumber ? `<div class="banner banner-evil">☠ Xaan Night ${state.nightNumber}: All Townsfolk poisoned until dusk!</div>` : ''}
          <button id="n-next" class="btn btn-primary btn-lg" style="margin-top:10px;">Start Night Wakes →</button>
        </div>
      `;
    } else if (step.type === 'system' && step.slotId === 'dawn') {
      const deadTonightNames = state.seats.filter((x) => x.deathHistory.some((h) => h.includes(`Night ${state.nightNumber}`))).map((x) => x.name);
      const pendingTor = state.seats.filter((x) => x.pendingTorReveal);
      const levAlive = state.seats.some((x) => x.trueCharacterId === 'leviathan' && isActuallyAlive(x));
      mainHtml = `
        <div class="card" style="background:#0a0d16;">
          <h2 style="margin:0 0 6px 0;">${escapeHtml(step.title)}</h2>
          <p>Resolve Dawn: expire night protections and wake the town.</p>
          <div class="banner ${deadTonightNames.length ? 'banner-evil' : 'banner-good'}">
            ${deadTonightNames.length ? `Died Tonight: <strong>${escapeHtml(deadTonightNames.join(', '))}</strong>` : 'No one died tonight.'}
          </div>
          ${levAlive ? `
            <div class="banner banner-warn" style="margin-top:8px;">
              🐲 <strong>Leviathan Announcement:</strong> Announce to the town that Leviathan is in play (Day ${state.dayNumber + 1}).
            </div>
          ` : ''}
          ${pendingTor.length > 0 ? `
            <div class="card" style="margin-top:8px;border-color:#a855f7;">
              <strong class="text-warn">⚠ Pending Tor Death Reveals (show before waking town):</strong>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">
                ${pendingTor.map((x) => `
                  <button class="btn btn-sm btn-primary" data-tor-reveal="${x.seatIndex}">
                    👁 Reveal to ${escapeHtml(x.name)} (${x.alignment.toUpperCase()} ${escapeHtml(getCharDef(state.script, x.trueCharacterId)?.name || x.trueCharacterId)})
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}
          <button id="n-finish-dawn" class="btn btn-green btn-lg" style="margin-top:12px;">☀️ End Night &amp; Begin Day ${state.dayNumber + 1}</button>
        </div>
      `;
    } else if (step.type === 'minioninfo') {
      const evils = getEligibleEvilRecipients(state);
      const minions = evils.filter((x) => getCharDef(state.script, x.trueCharacterId)?.team === 'minion');
      const demon = state.seats.find((x) => isDemonSeat(state, x));
      const magician = state.seats.find((x) => x.trueCharacterId === 'magician' && isActuallyAlive(x));
      const damselInPlay = state.seats.some((x) => seatHasCharacterOrAbility(state, x, 'damsel'));

      mainHtml = `
        <div class="card" style="background:#0a0d16;">
          <h2>${escapeHtml(step.title)}</h2>
          ${step.wraithAlert ? `<div class="banner banner-evil">👁 Wraith wakes with Minions!</div>` : ''}
          <p>Minions waking (Marionette excluded): <strong>${minions.map((m) => m.name).join(', ') || 'None'}</strong></p>
          <p>Demon shown: <strong>${demon ? demon.name : 'None'}${magician ? ` + Magician (${magician.name})` : ''}</strong></p>
          ${damselInPlay ? `<div class="banner banner-warn">Show Damsel card: "A Damsel is in play"</div>` : ''}
          <div style="display:flex;gap:8px;margin-top:10px;">
            <button id="n-show-minion-card" class="btn btn-primary btn-lg">Show Minion Info Card</button>
            <button id="n-next" class="btn btn-ghost">Continue →</button>
          </div>
        </div>
      `;
    } else if (step.type === 'demoninfo') {
      const minions = getEligibleEvilRecipients(state).filter((x) => getCharDef(state.script, x.trueCharacterId)?.team === 'minion');
      const demon = state.seats.find((x) => isDemonSeat(state, x));
      const magician = state.seats.find((x) => x.trueCharacterId === 'magician' && isActuallyAlive(x));
      const king = state.seats.find((x) => x.trueCharacterId === 'king');

      mainHtml = `
        <div class="card" style="background:#0a0d16;">
          <h2>${escapeHtml(step.title)} — ${escapeHtml(demon?.name || 'Demon')}</h2>
          ${step.wraithAlert ? `<div class="banner banner-evil">👁 Wraith wakes with Demon!</div>` : ''}
          <p>Minions shown: <strong>${[...minions, ...(magician ? [magician] : [])].map((x) => x.name).join(', ') || 'None'}</strong></p>
          <p>Bluffs: <strong>${(state.demonBluffs || []).map((id) => getCharDef(state.script, id)?.name || id).join(', ') || 'None'}</strong></p>
          ${king ? `<div class="banner banner-warn">Also show King: <strong>${escapeHtml(king.name)}</strong></div>` : ''}
          <div style="display:flex;gap:8px;margin-top:10px;">
            <button id="n-show-demon-card" class="btn btn-primary btn-lg">Show Paged Demon Cards</button>
            <button id="n-next" class="btn btn-ghost">Continue →</button>
          </div>
        </div>
      `;
    } else if (step.type === 'followup') {
      mainHtml = `
        <div class="card" style="background:#0a0d16;border-color:#a855f7;">
          <span class="pill pill-accent">Follow-Up Wake (Does not count for Chambermaid)</span>
          <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
          <p>${escapeHtml(step.reminderText)}</p>
          <div style="display:flex;gap:8px;margin-top:10px;">
            <button id="n-show-followup-card" class="btn btn-primary btn-lg">Show Nightcard</button>
            <button id="n-next" class="btn btn-green">Done / Next Step →</button>
          </div>
        </div>
      `;
    } else {
      const seat = step.seatIndex != null ? state.seats[step.seatIndex] : null;
      const isStaleRole = step.type === 'wake' && !step.isSimulated && seat && step.slotId !== 'barber' &&
        !seatHasCharacterOrAbility(state, seat, step.slotId);

      if (isStaleRole) {
        const def = getCharDef(state.script, step.slotId);
        mainHtml = `
          <div class="card" style="background:#0a0d16;border-color:#eab308;">
            <span class="pill pill-warn">Ability Lost Mid-Night</span>
            <h2 style="margin:6px 0;">${escapeHtml(seat.name)} is no longer ${escapeHtml(def?.name || step.slotId)}</h2>
            <p class="muted">Their character changed or reincarnated earlier tonight. Skip waking them for this slot.</p>
            <button id="n-next" class="btn btn-primary btn-lg">Skip →</button>
          </div>
        `;
      } else {
        const spec = NIGHT_ACTION_SPEC[step.slotId] || { pickPlayers: 0, hasInfo: false, fallbackTextCard: true };
        const droisoned = seat ? (isDroisoned(state, seat) || seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette') : false;
        const isGrimSeer = step.slotId === 'spy' || step.slotId === 'widow';
        const pickedSeats = pickedSeatIndices.map((idx) => state.seats[idx]).filter(Boolean);
        const infoRes = seat && spec.hasInfo ? computeInfoOptions(state, seat, step.slotId, pickedSeats) : { options: [], validSeatHints: {} };
        activeHintsRes = seat && spec.useHints ? computeInfoOptions(state, seat, step.slotId, pickedSeats) : infoRes;
        const demonKillBlocked = ns.demonNoKillTonight || isPrincessBlockingDemonKill(state);

        const isKazaliN1 = step.slotId === 'kazali' && state.nightNumber === 1 && !step.isSimulated;
        const isTyphonN1 = step.slotId === 'lordoftyphon' && state.nightNumber === 1 && !step.isSimulated;
        const isSummoner = step.slotId === 'summoner' && !step.isSimulated;
        const isAlchSummoner = isSummoner && seat?.trueCharacterId === 'alchemist';

        if (isKazaliN1 || isTyphonN1) {
          mainHtml = renderEvilSetupDemonN1Html(state, step, seat, isTyphonN1, pickedSeatIndices, kazaliAssignments);
        } else if (isSummoner && (state.nightNumber === 1 || (state.nightNumber === 2 && !selectedCharId))) {
          mainHtml = renderSummonerEarlyNightHtml(state, step, seat, isAlchSummoner);
        } else {
          const effectivePickPlayers = step.slotId === 'po'
            ? (ns.poCharged ? 3 : 1)
            : (isAlchSummoner ? 0 : (spec.pickPlayers || 0));
          const hasChoiceCard = Boolean(spec.choiceCardPrompt);
          const showMainInputs = spec.mode === 'pair_role' || !hasChoiceCard || choiceRevealed;
          const selectedOptObj = infoRes.options?.find((o) => o.value === selectedInfoVal);
          const activeReason = selectedOptObj?.recommendedReason || selectedInfoReason || infoRes.recommendedReason || null;

          const ojoNotInPlay = step.slotId === 'ojo' && selectedCharId &&
            !state.seats.some((x) => x.trueCharacterId === selectedCharId);

          mainHtml = `
            <div class="card" style="background:#0a0d16;border-color:#2c354f;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <h2 style="margin:0;">${escapeHtml(step.title)}</h2>
                <div style="display:flex;gap:4px;">
                  ${droisoned ? `<span class="pill pill-warn">${seat.trueCharacterId === 'drunk' ? 'THE DRUNK' : seat.trueCharacterId === 'marionette' ? 'MARIONETTE' : 'DROISONED!'}</span>` : ''}
                  ${step.wraithAlert ? `<span class="pill pill-evil">👁 WAKE WRAITH</span>` : ''}
                </div>
              </div>
              <p style="margin:6px 0 10px 0;color:#cbd5e1;">${escapeHtml(step.reminderText)}</p>

              ${step.slotId === 'pukka' && ns.pukkaPreviousTargetSeat != null ? `
                <div class="banner banner-warn" style="margin-bottom:8px;">
                  <span>Delayed Pukka victim: <strong>${escapeHtml(state.seats[ns.pukkaPreviousTargetSeat]?.name || '')}</strong></span>
                  <button id="n-pukka-resolve" class="btn btn-sm btn-evil">Resolve Delayed Kill</button>
                </div>
              ` : ''}

              ${step.slotId === 'po' ? `
                <div class="banner ${ns.poCharged ? 'banner-evil' : ''}" style="margin-bottom:8px;">
                  <span>${ns.poCharged ? '⚡ PO CHARGED: Choose up to 3 players to die!' : 'Po not charged: Choose 1 player (or 0 to charge for 3 attacks next night).'}</span>
                </div>
              ` : ''}

              ${step.slotId === 'shabaloth' ? renderShabalothRegurgHtml(state) : ''}

              ${isAlchSummoner ? `
                <div class="banner banner-warn" style="margin-bottom:8px;">
                  <span>Alchemist-Summoner Jinx: Alchemist chooses WHICH Demon; Storyteller chooses WHICH player below!</span>
                </div>
              ` : ''}

              ${demonKillBlocked && getCharDef(state.script, step.slotId)?.team === 'demon' ? `
                <div class="banner banner-good" style="margin-bottom:8px;">Princess / Lycanthrope Active: Demon wakes normally, but does NOT kill tonight!</div>
              ` : ''}

              ${isGrimSeer ? `
                <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
                  ${droisoned ? `<button id="n-edit-fake-grim" class="btn btn-sm btn-warn">✎ Edit Fake Grimoire</button>` : ''}
                  <button id="n-show-grim-card" class="btn btn-sm btn-primary">👁 Show Grimoire Nightcard</button>
                </div>
              ` : ''}

              ${step.slotId === 'cultleader' && seat ? renderCultLeaderPanelHtml(state, seat) : ''}

              ${spec.mode === 'pair_role' ? renderPairRoleSectionHtml(state, step.slotId, selectedCharId, pairPrimaryIdx, pairWrongIdx, pairPickTarget, droisoned, overrideMode) : ''}

              ${spec.mode !== 'pair_role' && hasChoiceCard && !choiceRevealed ? `
                <div style="display:flex;gap:8px;margin-bottom:8px;">
                  <button id="n-show-choice-card" class="btn btn-good">Show "Choose" Nightcard</button>
                  <button id="n-skip-choice-card" class="btn btn-ghost">Enter Player Choice Directly ↓</button>
                </div>
              ` : ''}

              ${spec.mode !== 'pair_role' && showMainInputs ? `
                ${(effectivePickPlayers > 0 || isAlchSummoner || ojoNotInPlay) ? `
                  <div style="margin-bottom:8px;">
                    <small class="muted">${isAlchSummoner ? 'Storyteller: Choose target player to become the Demon' : ojoNotInPlay ? `Ojo Miss ("${getCharDef(state.script, selectedCharId)?.name}" not in play) — ST chooses who dies:` : `Tap player(s) (${pickedSeatIndices.length}/${effectivePickPlayers}):`}</small>
                    <div id="mini-grim-box" class="mini-grim-wrap"></div>
                  </div>
                ` : ''}

                ${step.slotId === 'sailor' && pickedSeats.length === 1 && seat ? `
                  <div style="display:flex;gap:6px;margin-bottom:8px;">
                    <button id="slr-self" class="btn btn-sm ${sailorDrunkSelf ? 'btn-warn' : 'btn-ghost'}" style="flex:1;">Make Sailor (${escapeHtml(seat.name)}) Drunk</button>
                    <button id="slr-other" class="btn btn-sm ${!sailorDrunkSelf ? 'btn-warn' : 'btn-ghost'}" style="flex:1;">Make ${escapeHtml(pickedSeats[0].name)} Drunk</button>
                  </div>
                ` : ''}

                ${step.slotId === 'innkeeper' && pickedSeats.length === 2 ? `
                  <div style="display:flex;gap:6px;margin-bottom:8px;">
                    <button id="inn-d0" class="btn btn-sm ${innkeeperDrunkPos === 0 ? 'btn-warn' : 'btn-ghost'}" style="flex:1;">Make ${escapeHtml(pickedSeats[0].name)} Drunk</button>
                    <button id="inn-d1" class="btn btn-sm ${innkeeperDrunkPos === 1 ? 'btn-warn' : 'btn-ghost'}" style="flex:1;">Make ${escapeHtml(pickedSeats[1].name)} Drunk</button>
                  </div>
                ` : ''}

                ${spec.booleanChoice ? `
                  <div style="display:flex;gap:8px;margin-bottom:8px;">
                    ${spec.booleanChoice.map((opt) => `<button class="btn ${selectedInfoVal === opt ? 'btn-primary' : 'btn-ghost'}" data-bool-choice="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`).join('')}
                  </div>
                ` : ''}

                ${spec.numberRange ? `
                  <div style="display:flex;gap:8px;margin-bottom:8px;">
                    ${Array.from({ length: spec.numberRange[1] - spec.numberRange[0] + 1 }, (_, k) => String(spec.numberRange[0] + k)).map((v) => `
                      <button class="night-option-pill ${selectedInfoVal === v ? 'opt-blue opt-selected' : 'opt-grey'}" data-bool-choice="${v}"><strong>${v}</strong></button>
                    `).join('')}
                  </div>
                ` : ''}

                ${spec.pickTwoChars ? renderDreamerTwoCharsHtml(state, pickedSeats, selectedCharId, selectedChar2Id) : ''}

                ${spec.pickChar ? renderFilteredCharPickerHtml(state, spec, selectedCharId, showAllCharPicker, infoRes) : ''}

                ${(spec.textPrompt || spec.fallbackTextCard) ? `
                  <label style="display:block;margin-bottom:8px;">
                    <small class="muted">${escapeHtml(spec.textPrompt || 'Nightcard Message / Text')}:</small>
                    <input id="n-text-card" value="${escapeHtml(customOverrideText)}" placeholder="Enter message to display on Nightcard..." style="width:100%;margin-top:4px;" />
                  </label>
                ` : ''}

                ${spec.hasInfo && activeReason ? `
                  <div class="night-reason-banner">💡 <strong>${escapeHtml(selectedInfoVal || '')}:</strong> ${escapeHtml(activeReason)}</div>
                ` : ''}

                ${spec.hasInfo ? renderAllInfoOptionsHtml(infoRes, selectedInfoVal, overrideMode, customOverrideText) : ''}
              ` : ''}

              <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
                ${(spec.mode !== 'pair_role' && step.slotId !== 'cultleader' && (effectivePickPlayers > 0 || spec.pickChar || spec.booleanChoice || ojoNotInPlay) && !spec.hasInfo && !spec.gainedAbilityCard && !spec.showsTargetRole && !spec.pickTwoChars && showMainInputs)
                  ? `<button id="n-apply-choice" class="btn btn-green">Confirm &amp; Apply</button>` : ''}
                ${step.slotId === 'alhadikhia' && pickedSeatIndices.length === 3 && showMainInputs
                  ? `<button id="n-alhad-run" class="btn btn-evil">Run Al-Hadikhia Live/Die Sequence</button>` : ''}
                ${(showMainInputs && (seat || spec.numberRange || spec.textPrompt))
                  ? `<button id="n-show-info-card" class="btn btn-primary btn-lg">Show Nightcard</button>` : ''}
                <button id="n-toggle-override" class="btn btn-sm ${overrideMode ? 'btn-warn' : 'btn-ghost'}">ST Override</button>
                <button id="n-next" class="btn btn-green">Done / Next Step →</button>
              </div>
            </div>
          `;
        }
      }
    }

    container.innerHTML = `<div class="night-main">${mainHtml}</div>${sideHtml}`;

    container.querySelector('#n-to-grim')?.addEventListener('click', () => navigate('grim'));
    container.querySelector('#n-custom-card')?.addEventListener('click', openCustomNightcardModal);
    container.querySelectorAll('[data-jump]').forEach((b) => {
      b.onclick = () => {
        store.commit((d) => { d.nightState.stepIndex = Number(b.dataset.jump); });
        resolveNightAcrobatsIfEnteringDawn(store.state);
        draw();
      };
    });

    const advanceStep = () => {
      store.commit((d) => {
        if (step.seatIndex != null && step.type === 'wake') {
          d.seats[step.seatIndex].wokeDueToOwnAbility = true;
        }
        if (step.slotId === 'grandmother' && step.seatIndex != null) {
          d.seats[step.seatIndex].needsInitialGrandmotherWake = false;
        }
        if (d.nightState.stepIndex < d.nightState.queue.length - 1) {
          d.nightState.stepIndex += 1;
        }
      });
      resolveNightAcrobatsIfEnteringDawn(store.state);
      draw();
    };

    container.querySelector('#n-next')?.addEventListener('click', advanceStep);

    if (step.type === 'fabled') {
      bindFabledStepHandlers(container, state, step, selectedInfoVal, (v) => { selectedInfoVal = v; draw(); });
    } else if (step.type === 'st_decision') {
      bindStDecisionHandlers(
        container, state, step, pickedSeatIndices, selectedCharId, hatterDraft,
        (nextPicks) => { pickedSeatIndices = nextPicks; draw(); },
        (nextChar) => { selectedCharId = nextChar; draw(); },
        advanceStep, draw
      );
    }

    container.querySelectorAll('[data-kaz-role]').forEach((sel) => {
      sel.onchange = () => { kazaliAssignments[Number(sel.dataset.kazRole)] = sel.value; };
    });
    container.querySelector('#n-evil-n1-apply')?.addEventListener('click', () => {
      const nonTravCount = state.seats.filter((x) => !x.isTraveller).length;
      const expected = getBaseDistribution(nonTravCount).minion + (step.slotId === 'lordoftyphon' ? 1 : 0);
      if (pickedSeatIndices.length !== expected) {
        return showToast(`Pick exactly ${expected} non-Traveller player(s) to become Minions.`);
      }
      store.commit((d) => {
        const curStepIdx = d.nightState.stepIndex;

        if (step.slotId === 'kazali') {
          // Apply Kazali/Bounty Hunter jinx if Bounty Hunter is among converted players
          const bhConverted = pickedSeatIndices.some((sIdx) => d.seats[sIdx]?.trueCharacterId === 'bountyhunter');
          if (bhConverted) {
            for (const x of d.seats) {
              if (x.bountyHunterEvil) {
                x.alignment = 'good';
                x.bountyHunterEvil = false;
                x.needsBountyHunterEvilWake = false;
              }
            }
            d.nightState.queue = d.nightState.queue.filter((q) => q.slotId !== 'bountyhunter_evil');
          }
        }

        // Convert selected players, schedule their N1 Minion ability (if any), and insert immediate followup wakes
        for (const sIdx of [...pickedSeatIndices].reverse()) {
          const target = d.seats[sIdx];
          const minionId = kazaliAssignments[sIdx] || d.script.charIds.find((id) => getCharDef(d.script, id)?.team === 'minion') || 'poisoner';
          applyAlignmentChange(d, target, 'evil', { sourceChar: step.slotId });
          const res = applyCharacterChange(d, target, minionId, { sourceChar: step.slotId });
          if (res.ok && !res.silentConversion) {
            const mDef = getCharDef(d.script, minionId);
            const alreadyScheduled = d.nightState.queue.some(
              (q, qi) => qi > curStepIdx && q.type === 'wake' && q.slotId === minionId && q.seatIndex === sIdx
            );
            if (!alreadyScheduled && minionId !== 'marionette') {
              scheduleGainedAbilityStep(d, curStepIdx, minionId, sIdx);
            }
            insertFollowUpSubstep(d, curStepIdx, {
              type: 'followup',
              slotId: `${step.slotId}_m_${sIdx}`,
              seatIndex: sIdx,
              title: `Wake ${target.name} (New Evil ${mDef?.name})`,
              reminderText: `Inform ${target.name} they are now the Evil ${mDef?.name}.`,
              nightcardPayload: { title: 'YOU ARE', charId: minionId, alignment: 'evil', subtitle: `Evil ${mDef?.name}`, abilityText: mDef?.ability || '' }
            });
          }
        }
        recomputeAuras(d);
      });
      showToast(`Converted ${pickedSeatIndices.length} Minion(s)!`);
      advanceStep();
    });

    container.querySelector('#n-sum-bluffs-card')?.addEventListener('click', () => {
      showNightcardOverlay([{
        title: 'THESE CHARACTERS ARE NOT IN PLAY',
        charIds: state.demonBluffs || [],
        subtitle: (state.demonBluffs || []).map((id) => getCharDef(state.script, id)?.name || id).join(' • ')
      }], { stripRoleForTor: false }, () => draw());
    });
    container.querySelector('#n-sum-mark-night')?.addEventListener('click', () => {
      const lbl = `Night ${state.nightNumber}`;
      store.commit((d) => {
        const sSeat = d.seats[step.seatIndex];
        if (sSeat) sSeat.reminders.push({ uid: `sum_n${d.nightNumber}`, text: lbl, sourceChar: 'summoner', expires: 'permanent', color: '#ef4444' });
      });
      advanceStep();
    });
    container.querySelector('#n-sum-pukka-btn')?.addEventListener('click', () => {
      selectedCharId = 'pukka';
      draw();
    });

    const srBox = container.querySelector('#sr-grim-box');
    if (srBox) {
      const n = state.seats.length;
      state.seats.forEach((p, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
        const btn = document.createElement('button');
        const cName = getCharDef(state.script, p.trueCharacterId)?.name || '?';
        const isVI = step.slotId === 'villageidiot';
        const eligible = isVI ? p.trueCharacterId === 'villageidiot' : (step.slotId === 'puzzlemaster' || p.alignment === 'good');
        btn.className = `mini-seat ${eligible ? 'hint-blue' : 'hint-dim'} ${isVI && !eligible ? 'disabled' : ''}`;
        btn.style.left = `${50 + 42 * Math.cos(angle)}%`;
        btn.style.top = `${50 + 40 * Math.sin(angle)}%`;
        btn.textContent = `${p.name} (${cName})`;
        btn.onclick = () => {
          store.commit((d) => {
            d.seats[p.seatIndex].reminders.push({
              uid: `sr_${step.slotId}_${Date.now()}`,
              text: step.reminderText,
              sourceChar: step.slotId,
              expires: 'permanent',
              color: '#eab308'
            });
            if (step.slotId === 'puzzlemaster' || step.slotId === 'villageidiot') {
              d.seats[p.seatIndex].droisonSources.push({
                id: `sr_drk_${step.slotId}_${Date.now()}`,
                sourceSeatIndex: null,
                sourceChar: step.slotId,
                type: 'drunk',
                expires: 'permanent',
                endsOnSourceLoss: false
              });
              recomputeAuras(d);
            }
          });
          showToast(`Placed "${step.reminderText}" on ${p.name}`);
          advanceStep();
        };
        srBox.appendChild(btn);
      });
    }

    container.querySelector('#sr-storm-ok')?.addEventListener('click', () => {
      const cid = container.querySelector('#sr-char').value;
      store.commit((d) => { d.specialState.stormcaughtCharId = cid; });
      showToast(`Stormcaught set to ${getCharDef(state.script, cid)?.name}`);
      advanceStep();
    });

    container.querySelector('#n-save-prep')?.addEventListener('click', () => {
      const txt = container.querySelector('#n-prep-txt').value.trim();
      if (txt) {
        store.commit((d) => {
          const entry = `[Prep ${getCharDef(d.script, step.slotId)?.name}] ${d.seats[step.seatIndex]?.name}: ${txt}`;
          d.dayState.dayEvents.push(entry);
          d.dayState.checklist.push({ id: `prep_${Date.now()}`, text: entry, done: false, isCustom: true });
        });
        showToast('Saved prep info to Day Checklist!');
      }
      advanceStep();
    });

    container.querySelector('#n-show-followup-card')?.addEventListener('click', () => {
      showNightcardOverlay([step.nightcardPayload], { stripRoleForTor: step.stripRoleForTor }, () => draw());
    });

    container.querySelector('#n-pukka-resolve')?.addEventListener('click', () => {
      const targetIdx = state.nightState.pukkaPreviousTargetSeat;
      const target = state.seats[targetIdx];
      if (target && canMayorBounce(state, target, 'demon', false)) {
        openMayorBounceModal(target, 'demon', step.seatIndex, () => {
          store.commit((d) => {
            const v = d.seats[targetIdx];
            d.nightState.pukkaPreviousTargetSeat = null;
            if (v) {
              v.droisonSources = (v.droisonSources || []).filter((x) => x.sourceChar !== 'pukka');
              v.reminders = (v.reminders || []).filter((r) => !(r.sourceChar === 'pukka' && r.text === 'Poisoned'));
            }
          });
          draw();
        });
        return;
      }
      let events = [];
      store.commit((d) => {
        const res = resolvePukkaDelayedKill(d, d.seats[step.seatIndex]);
        events = res.events || [];
      });
      if (!surfaceKillOutcomes(events)) draw();
    });

    container.querySelector('#n-alhad-run')?.addEventListener('click', () => {
      const picks = pickedSeatIndices.map((idx) => state.seats[idx]);
      openModal({
        title: 'Al-Hadikhia Choices (Live / Die)',
        bodyHtml: picks.map((p) => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;">
            <strong>${escapeHtml(p.name)}</strong>
            <select data-alhad="${p.seatIndex}">
              <option value="live">LIVE</option>
              <option value="die">DIE</option>
            </select>
          </div>
        `).join(''),
        footerHtml: `<button id="alhad-go" class="btn btn-evil">Resolve Al-Hadikhia</button>`,
        onMount: (m) => {
          m.querySelector('#alhad-go').onclick = () => {
            const choices = picks.map((p) => ({
              seatIndex: p.seatIndex,
              choice: m.querySelector(`[data-alhad="${p.seatIndex}"]`).value
            }));
            let events = [];
            let allLived = false;
            store.commit((d) => {
              const res = resolveAlHadikhiaNight(d, d.seats[step.seatIndex], choices);
              events = res.events || [];
              allLived = res.allLivedTriggered;
            });
            closeModal();
            if (allLived) showToast('All 3 lived -> ALL 3 DIE!');
            if (!surfaceKillOutcomes(events)) draw();
          };
        }
      });
    });

    container.querySelectorAll('[data-tor-reveal]').forEach((b) => {
      b.onclick = () => {
        const tIdx = Number(b.dataset.torReveal);
        const tSeat = state.seats[tIdx];
        const tDef = getCharDef(state.script, tSeat.trueCharacterId);
        showNightcardOverlay([{
          title: 'YOU ARE',
          charId: tSeat.trueCharacterId,
          alignment: tSeat.alignment,
          subtitle: `${tSeat.alignment.toUpperCase()} ${tDef?.name || tSeat.trueCharacterId}`,
          abilityText: tDef?.ability || ''
        }], { stripRoleForTor: false }, () => {
          store.commit((d) => { d.seats[tIdx].pendingTorReveal = false; });
          draw();
        });
      };
    });

    container.querySelector('#n-finish-dawn')?.addEventListener('click', async () => {
      let winRes = null;
      let killEvents = [];
      store.commit((d) => {
        refreshAcrobatWatches(d);
        for (const w of d.nightState.acrobatWatches || []) {
          const acro = d.seats[w.acrobatSeatIndex];
          if (w.triggered && acro && isActuallyAlive(acro) && hasAbility(d, acro, 'acrobat')) {
            const k = attemptKill(d, acro, { cause: 'acrobat' });
            killEvents.push(...k.events);
          }
        }
        for (const x of d.seats) {
          x.pendingNightDeathTrigger = false;
          x.pendingTriggerAbilities = [];
        }
        expireReminders(d, 'dawn');
        d.nightState.active = false;
        d.nightState.poppyGrowerDiedPendingEvilInfo = false;
        d.nightState.princessTriggeredBySeat = null;
        d.nightState.cannibalPrincessTriggeredBySeat = null;
        d.nightState.gossipStatementTrue = false;
        d.nightState.gossipStatementText = '';
        d.nightState.cannibalLearnedJinxRole = null;
        d.nightState.cannibalJugglerActive = false;
        d.nightState.cannibalLearnedJinxSeat = null;
        d.dayNumber += 1;
        d.phase = 'day';
        d.dayState.nominationsToday = [];
        d.dayState.currentOnBlock = null;
        d.dayState.executionsToday = 0;
        d.nightState.executedAndDiedToday = [];
        d.nightState.outsiderDiedToday = false;
        d.nightState.diedToday = false;
        d.dayState.timers.stage = 'private';
        d.dayState.timers.remaining = d.dayState.timers.presets.private;
        d.dayState.timers.running = false;
        const prepItems = (d.dayState.checklist || []).filter((c) => c.text.startsWith('[Prep '));
        d.dayState.checklist = [...generateDailyChecklist(d), ...prepItems];
        logTimeline(d, { phaseLabel: `Dawn — Day ${d.dayNumber}`, kind: 'phase', text: `Town wakes on Day ${d.dayNumber}.` });
        winRes = checkWinConditions(d);
      });
      await store.createNightBoundaryAutoSave('end');
      if (surfaceKillOutcomes(killEvents)) return;
      if (winRes) openEndGameModal(winRes);
      else navigate('day');
    });

    container.querySelector('#n-show-minion-card')?.addEventListener('click', () => {
      const demon = state.seats.find((x) => isDemonSeat(state, x));
      const magician = state.seats.find((x) => x.trueCharacterId === 'magician' && isActuallyAlive(x));
      const damselInPlay = state.seats.some((x) => seatHasCharacterOrAbility(state, x, 'damsel'));
      const pages = [{ title: 'THIS IS YOUR DEMON', subtitle: [demon?.name, magician?.name].filter(Boolean).join(' / ') || 'None' }];
      if (damselInPlay) pages.push({ title: 'THESE CHARACTERS ARE IN PLAY', charId: 'damsel', subtitle: 'A Damsel is in play' });
      showNightcardOverlay(pages, { stripRoleForTor: false }, () => draw());
    });

    container.querySelector('#n-show-demon-card')?.addEventListener('click', () => {
      const minions = getEligibleEvilRecipients(state).filter((x) => getCharDef(state.script, x.trueCharacterId)?.team === 'minion');
      const magician = state.seats.find((x) => x.trueCharacterId === 'magician' && isActuallyAlive(x));
      const king = state.seats.find((x) => x.trueCharacterId === 'king');
      const pages = [
        { title: 'THESE ARE YOUR MINIONS', subtitle: [...minions, ...(magician ? [magician] : [])].map((x) => x.name).join(', ') || 'None' },
        { title: 'THESE CHARACTERS ARE NOT IN PLAY', charIds: state.demonBluffs || [], subtitle: (state.demonBluffs || []).map((id) => getCharDef(state.script, id)?.name || id).join(' • ') }
      ];
      if (king) pages.push({ title: 'THIS PLAYER IS THE KING', subtitle: king.name });
      showNightcardOverlay(pages, { stripRoleForTor: false }, () => draw());
    });

    container.querySelector('#n-edit-fake-grim')?.addEventListener('click', openFakeGrimEditorModal);
    container.querySelector('#n-show-grim-card')?.addEventListener('click', () => {
      const seat = state.seats[step.seatIndex];
      const useFake = isDroisoned(state, seat);
      const snap = buildSpyGrimSnapshot(state, useFake);
      if (snap.blockedByPoppyGrower) {
        showNightcardOverlay([{ title: 'GRIMOIRE BLOCKED', subtitle: 'Poppy Grower is in play.' }], { stripRoleForTor: false }, () => draw());
      } else {
        showNightcardOverlay([{ title: 'GRIMOIRE', grimSeats: snap.seats }], { stripRoleForTor: false }, () => draw());
      }
    });

    container.querySelector('#n-show-choice-card')?.addEventListener('click', () => {
      const def = getCharDef(state.script, step.slotId);
      const seat = state.seats[step.seatIndex];
      const spec = NIGHT_ACTION_SPEC[step.slotId] || {};
      showNightcardOverlay(
        [{ title: def?.name || 'Ability', charId: step.slotId, alignment: seat?.alignment, subtitle: spec.choiceCardPrompt || 'Make your choice' }],
        { stripRoleForTor: isLoricActive(state, 'tor') && !seat?.isDead },
        () => { choiceRevealed = true; draw(); }
      );
    });

    container.querySelector('#n-skip-choice-card')?.addEventListener('click', () => { choiceRevealed = true; draw(); });

    container.querySelector('#pr-role-sel')?.addEventListener('change', (e) => {
      selectedCharId = e.target.value;
      const sug = getPairRoleSuggestions(state, step.slotId);
      const holders = sug.inPlayRoleHolders[selectedCharId];
      if (holders && holders.length > 0 && selectedCharId !== 'zero_outsiders') {
        pairPrimaryIdx = holders[0];
        if (pairWrongIdx === pairPrimaryIdx) pairWrongIdx = null;
      }
      draw();
    });
    container.querySelector('#pr-mode-primary')?.addEventListener('click', () => { pairPickTarget = 'primary'; draw(); });
    container.querySelector('#pr-mode-wrong')?.addEventListener('click', () => { pairPickTarget = 'wrong'; draw(); });
    const prBox = container.querySelector('#pr-grim-box');
    if (prBox) {
      const n = state.seats.length;
      state.seats.forEach((p, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
        const btn = document.createElement('button');
        const cls = p.seatIndex === pairPrimaryIdx ? 'selected-alt' : p.seatIndex === pairWrongIdx ? 'selected-wrong' : '';
        btn.className = `mini-seat ${cls}`;
        btn.style.left = `${50 + 42 * Math.cos(angle)}%`;
        btn.style.top = `${50 + 40 * Math.sin(angle)}%`;
        btn.textContent = p.name;
        btn.onclick = () => {
          if (pairPickTarget === 'primary') {
            pairPrimaryIdx = p.seatIndex;
            if (pairWrongIdx === pairPrimaryIdx) pairWrongIdx = null;
          } else {
            pairWrongIdx = p.seatIndex;
            if (pairPrimaryIdx === pairWrongIdx) pairPrimaryIdx = null;
          }
          draw();
        };
        prBox.appendChild(btn);
      });
    }

    const miniBox = container.querySelector('#mini-grim-box');
    if (miniBox && step.type !== 'st_decision') {
      const spec = NIGHT_ACTION_SPEC[step.slotId] || {};
      const hints = activeHintsRes?.validSeatHints || {};
      const isAlchSummoner = step.slotId === 'summoner' && state.seats[step.seatIndex]?.trueCharacterId === 'alchemist';
      const maxPicks = step.slotId === 'po'
        ? (state.nightState.poCharged ? 3 : 1)
        : (isAlchSummoner ? 1 : (spec.pickPlayers || 1));
      const n = state.seats.length;
      state.seats.forEach((p, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
        const btn = document.createElement('button');
        const selfDisallowed = spec.excludeSelf && p.seatIndex === step.seatIndex;
        const travDisallowed = spec.excludeTravellers && p.isTraveller;
        const aliveDisallowed = spec.aliveOnly && !registersAsAlive(p);
        const deadDisallowed = spec.deadOnly && registersAsAlive(p);
        const lastNightDisallowed = spec.excludeLastNight && state.seats[step.seatIndex]?.lastNightChoice === p.seatIndex;
        const barberDemonDisallowed = step.slotId === 'barber' && isDemonSeat(state, p);
        const hardDisabled = !overrideMode && (selfDisallowed || travDisallowed || aliveDisallowed || deadDisallowed || lastNightDisallowed || barberDemonDisallowed);

        let hintClass = '';
        if (spec.useHints && p.seatIndex in hints) {
          hintClass = hints[p.seatIndex] ? 'hint-good' : (overrideMode ? '' : 'hint-dim');
        }

        btn.className = `mini-seat ${hintClass} ${pickedSeatIndices.includes(p.seatIndex) ? 'selected' : ''} ${hardDisabled ? 'disabled' : ''} ${!registersAsAlive(p) ? 'dead' : ''}`;
        btn.style.left = `${50 + 42 * Math.cos(angle)}%`;
        btn.style.top = `${50 + 40 * Math.sin(angle)}%`;
        btn.textContent = p.name;
        btn.onclick = () => {
          if (pickedSeatIndices.includes(p.seatIndex)) {
            pickedSeatIndices = pickedSeatIndices.filter((x) => x !== p.seatIndex);
          } else {
            if (maxPicks === 1) pickedSeatIndices = [p.seatIndex];
            else if (pickedSeatIndices.length < maxPicks) pickedSeatIndices.push(p.seatIndex);
          }
          if (step.slotId === 'pixie' && pickedSeatIndices.length === 1) {
            const tSeat = state.seats[pickedSeatIndices[0]];
            const tDef = getCharDef(state.script, tSeat?.trueCharacterId);
            if (tDef?.team === 'townsfolk') selectedCharId = tDef.id;
          }
          if (spec.hasInfo && step.seatIndex != null) {
            const curPicked = pickedSeatIndices.map((i) => state.seats[i]).filter(Boolean);
            const newInfo = computeInfoOptions(state, state.seats[step.seatIndex], step.slotId, curPicked);
            selectedInfoVal = newInfo.recommendedValue;
            selectedInfoReason = newInfo.recommendedReason;
          }
          if (spec.pickTwoChars && pickedSeatIndices.length === 1) {
            const t = state.seats[pickedSeatIndices[0]];
            const tDef = getCharDef(state.script, t.trueCharacterId);
            if (tDef?.team === 'townsfolk' || tDef?.team === 'outsider') selectedCharId = t.trueCharacterId;
            else if (tDef?.team === 'minion' || tDef?.team === 'demon') selectedChar2Id = t.trueCharacterId;
          }
          draw();
        };
        miniBox.appendChild(btn);
      });
    }

    container.querySelector('#slr-self')?.addEventListener('click', () => { sailorDrunkSelf = true; draw(); });
    container.querySelector('#slr-other')?.addEventListener('click', () => { sailorDrunkSelf = false; draw(); });
    container.querySelector('#inn-d0')?.addEventListener('click', () => { innkeeperDrunkPos = 0; draw(); });
    container.querySelector('#inn-d1')?.addEventListener('click', () => { innkeeperDrunkPos = 1; draw(); });

    container.querySelectorAll('[data-shab-reg]').forEach((b) => {
      b.onclick = () => {
        const rIdx = Number(b.dataset.shabReg);
        store.commit((d) => {
          const v = d.seats[rIdx];
          if (v && v.isDead) {
            v.isDead = false;
            v.registersAsDead = false;
            v.reminders.push({ uid: `shab_al_${Date.now()}`, text: 'Alive', sourceChar: 'shabaloth', expires: 'dawn', color: '#22c55e' });
            v.deathHistory.push(`Regurgitated by Shabaloth Night ${d.nightNumber}`);
            logTimeline(d, { seatIndex: rIdx, kind: 'resurrection', text: `${v.name} was regurgitated by Shabaloth on Night ${d.nightNumber}.` });
          }
        });
        showToast(`${state.seats[rIdx]?.name} regurgitated!`);
        draw();
      };
    });

    container.querySelectorAll('[data-cult-align]').forEach((b) => {
      b.onclick = () => {
        const newAl = b.dataset.cultAlign;
        const cSeat = state.seats[step.seatIndex];
        let changed = false;
        let blocked = null;
        store.commit((d) => {
          const target = d.seats[step.seatIndex];
          if (!hasAbility(d, target, 'cultleader')) {
            showToast(`${target.name} is droisoned — alignment does not change.`);
            return;
          }
          const res = applyAlignmentChange(d, target, newAl, { sourceChar: 'cultleader' });
          changed = res.changed;
          blocked = res.blockedBy || null;
        });
        if (blocked) showToast(blocked);
        else if (changed) {
          showNightcardOverlay([{
            title: `YOU ARE ${newAl.toUpperCase()}`,
            alignment: newAl,
            subtitle: `Cult Leader (${cSeat.name})`
          }], { stripRoleForTor: false }, () => draw());
        } else {
          showToast('Alignment unchanged.');
          draw();
        }
      };
    });

    container.querySelectorAll('[data-bool-choice]').forEach((b) => {
      b.onclick = () => { selectedInfoVal = b.dataset.boolChoice; draw(); };
    });
    container.querySelector('#n-char-pick')?.addEventListener('change', (e) => {
      selectedCharId = e.target.value;
      if (step.slotId === 'ojo') draw();
    });
    container.querySelector('#n-char-good')?.addEventListener('change', (e) => { selectedCharId = e.target.value; });
    container.querySelector('#n-char-evil')?.addEventListener('change', (e) => { selectedChar2Id = e.target.value; });
    container.querySelector('#n-toggle-all-chars')?.addEventListener('click', () => { showAllCharPicker = !showAllCharPicker; draw(); });
    container.querySelector('#n-text-card')?.addEventListener('input', (e) => { customOverrideText = e.target.value; });
    container.querySelectorAll('[data-info-opt]').forEach((b) => {
      b.onclick = () => { selectedInfoVal = b.dataset.infoOpt; draw(); };
    });
    container.querySelector('#n-override-txt')?.addEventListener('input', (e) => { customOverrideText = e.target.value; });
    container.querySelector('#n-toggle-override')?.addEventListener('click', () => { overrideMode = !overrideMode; draw(); });

    container.querySelector('#n-apply-choice')?.addEventListener('click', () => {
      if (step.slotId === 'pithag' && selectedCharId === 'damsel' && hasJinx(state, 'pithag', 'damsel') && !state.seats.some((x) => x.trueCharacterId === 'damsel')) {
        openPitHagDamselModal(step, () => draw());
        return;
      }
      applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal, {
        sailorDrunkSelf,
        innkeeperDrunkPos,
        onDone: () => draw()
      });
    });

    container.querySelector('#n-show-info-card')?.addEventListener('click', () => {
      const curState = store.state;
      const seat = step.seatIndex != null ? curState.seats[step.seatIndex] : null;
      const def = getCharDef(curState.script, step.slotId);
      const spec = NIGHT_ACTION_SPEC[step.slotId] || { fallbackTextCard: true };
      const currentPickedSeats = pickedSeatIndices.map((i) => curState.seats[i]).filter(Boolean);

      if (spec.mode === 'pair_role') {
        if (!selectedCharId) return showToast('Select a character (or 0 Outsiders) first.');
        if (selectedCharId === 'zero_outsiders') {
          showNightcardOverlay([{ title: def?.name, subtitle: '0 Outsiders in play' }], { stripRoleForTor: isLoricActive(curState, 'tor') && !seat?.isDead }, () => draw());
          return;
        }
        if (pairPrimaryIdx == null || pairWrongIdx == null) return showToast('Pick both Target Player and Wrong Player.');
        const p1 = curState.seats[pairPrimaryIdx];
        const p2 = curState.seats[pairWrongIdx];
        store.commit((d) => {
          for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== step.slotId);
          d.seats[pairPrimaryIdx].reminders.push({ uid: `pr1_${Date.now()}`, text: spec.remPrimary, sourceChar: step.slotId, expires: 'permanent', color: '#3b82f6' });
          d.seats[pairWrongIdx].reminders.push({ uid: `pr2_${Date.now()}`, text: spec.remWrong, sourceChar: step.slotId, expires: 'permanent', color: '#64748b' });
        });
        const rDef = getCharDef(curState.script, selectedCharId);
        showNightcardOverlay([{
          title: `${p1.name} & ${p2.name}`,
          charId: selectedCharId,
          subtitle: `One of these is the ${rDef?.name || selectedCharId}`
        }], { stripRoleForTor: isLoricActive(curState, 'tor') && !seat?.isDead }, () => draw());
        return;
      }

      if (step.slotId === 'pixie') {
        if (!selectedCharId || currentPickedSeats.length === 0) return showToast('Pick an in-play Townsfolk player & role first.');
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal, { onDone: () => {} });
        const pDef = getCharDef(curState.script, selectedCharId);
        showNightcardOverlay([{
          title: 'THIS CHARACTER IS IN PLAY',
          charId: selectedCharId,
          alignment: 'good',
          subtitle: pDef?.name || selectedCharId,
          abilityText: pDef?.ability || ''
        }], { stripRoleForTor: isLoricActive(curState, 'tor') && !seat?.isDead }, () => draw());
        return;
      }

      if (step.slotId === 'boffin') {
        if (!selectedCharId) return showToast('Select a Good character for the Demon.');
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal, {
          onDone: () => {
            const bDef = getCharDef(curState.script, selectedCharId);
            showNightcardOverlay([{
              title: 'THE DEMON HAS THIS ABILITY',
              charId: selectedCharId,
              alignment: 'good',
              subtitle: bDef?.name || selectedCharId,
              abilityText: bDef?.ability || ''
            }], { stripRoleForTor: false }, () => draw());
          }
        });
        return;
      }

      if (spec.pickTwoChars) {
        if (!selectedCharId || !selectedChar2Id) return showToast('Select both a Good and an Evil character.');
        const gDef = getCharDef(curState.script, selectedCharId);
        const eDef = getCharDef(curState.script, selectedChar2Id);
        showNightcardOverlay([{
          title: `${currentPickedSeats[0]?.name || 'Target'}`,
          charIds: [selectedCharId, selectedChar2Id],
          subtitle: `${gDef?.name}  OR  ${eDef?.name}`
        }], { stripRoleForTor: isLoricActive(curState, 'tor') && !seat?.isDead }, () => draw());
        return;
      }

      if (spec.gainedAbilityCard) {
        if (!selectedCharId) return showToast('Select a character first.');
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal, { onDone: () => {} });
        const gDef = getCharDef(curState.script, selectedCharId);
        showNightcardOverlay([{
          title: `YOU ARE THE ${gDef?.name?.toUpperCase() || selectedCharId}`,
          charId: selectedCharId,
          alignment: seat?.alignment,
          abilityText: gDef?.ability || ''
        }], { stripRoleForTor: isLoricActive(curState, 'tor') && !seat?.isDead }, () => draw());
        return;
      }

      if (spec.showsTargetRole) {
        if (pickedSeatIndices.length === 0) return showToast('Pick a player on the Mini-Grim first.');
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal, { onDone: () => {} });
        const tSeat = curState.seats[pickedSeatIndices[0]];
        const tDef = getCharDef(curState.script, tSeat.trueCharacterId);
        showNightcardOverlay([{
          title: tSeat.name,
          charId: tSeat.trueCharacterId,
          alignment: tSeat.alignment,
          subtitle: tDef?.name || ''
        }], { stripRoleForTor: isLoricActive(curState, 'tor') && !seat?.isDead }, () => draw());
        return;
      }

      const val = (overrideMode || spec.textPrompt || spec.fallbackTextCard) && customOverrideText
        ? customOverrideText
        : selectedInfoVal || (selectedCharId ? getCharDef(curState.script, selectedCharId)?.name : '') || currentPickedSeats.map((x) => x.name).join(' & ');

      if (!val) {
        return showToast('Select an info option, target, or enter text before showing the Nightcard.');
      }

      if (spec.reminderOnPick) {
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal, { onDone: () => {} });
      }

      const infoData = spec.hasInfo && seat ? computeInfoOptions(curState, seat, step.slotId, currentPickedSeats) : null;
      const chosenOpt = infoData?.options?.find((o) => o.value === selectedInfoVal);
      if (chosenOpt && !chosenOpt.isTrue && seat && isDroisoned(curState, seat)) {
        store.commit((d) => { d.seats[seat.seatIndex].malfunctionedTonight = true; });
      }

      const pages = [{
        title: def?.name || step.slotId,
        charId: selectedCharId || step.slotId,
        alignment: seat?.alignment,
        subtitle: val
      }];
      showNightcardOverlay(pages, { stripRoleForTor: isLoricActive(curState, 'tor') && !seat?.isDead }, () => draw());
    });
  };

  draw();
  root.appendChild(container);
}

// ---------- Fabled / Loric Step Rendering & Binding ----------

function renderFabledStepHtml(state, step, selectedInfoVal) {
  const def = getCharDef(state.script, step.slotId);
  let extraHtml = '';

  if (step.slotId === 'tor') {
    const pendingTor = state.seats.filter((s) => s.pendingTorReveal);
    extraHtml = pendingTor.length > 0
      ? `<div class="card" style="margin:8px 0;border-color:#a855f7;">
           <strong>Players Who Died Tonight (${pendingTor.length}):</strong>
           <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">
             ${pendingTor.map((x) => `
               <button class="btn btn-sm btn-primary" data-tor-reveal="${x.seatIndex}">
                 👁 Reveal to ${escapeHtml(x.name)} (${x.alignment.toUpperCase()} ${escapeHtml(getCharDef(state.script, x.trueCharacterId)?.name || x.trueCharacterId)})
               </button>
             `).join('')}
           </div>
         </div>`
      : `<div class="banner" style="margin:8px 0;">No players have pending Tor night reveals right now.</div>`;
  } else if (step.slotId === 'stormcatcher') {
    const scId = state.specialState?.stormcaughtCharId;
    const scDef = scId ? getCharDef(state.script, scId) : null;
    const holders = scId ? state.seats.filter((s) => s.trueCharacterId === scId) : [];
    const evils = getEligibleEvilRecipients(state);
    extraHtml = `
      <div class="banner banner-good" style="margin:8px 0;">
        Stormcaught: <strong>${escapeHtml(scDef?.name || scId || 'Not set')}</strong>
        — ${holders.length ? `Held by <strong>${escapeHtml(holders.map((h) => h.name).join(', '))}</strong>` : '<strong>Not In Play</strong>'}
      </div>
      ${state.nightNumber === 1 ? `
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          ${evils.map((e) => `<button class="btn btn-sm btn-primary" data-sc-wake="${e.seatIndex}">Show Card to ${escapeHtml(e.name)}</button>`).join('')}
        </div>
      ` : ''}
    `;
  } else if (step.slotId === 'duchess') {
    extraHtml = `
      <div style="margin:8px 0;">
        <small class="muted">Evil visitor count to show:</small>
        <div style="display:flex;gap:8px;margin-top:4px;">
          ${['0', '1', '2', '3'].map((v) => `
            <button class="night-option-pill ${selectedInfoVal === v ? 'opt-blue opt-selected' : 'opt-grey'}" data-fab-duchess="${v}"><strong>${v}</strong></button>
          `).join('')}
        </div>
        <button id="fab-duchess-card" class="btn btn-primary" style="margin-top:8px;">Show Duchess Nightcard (${escapeHtml(selectedInfoVal || '0')})</button>
      </div>
    `;
  } else if (step.slotId === 'angel' || step.slotId === 'buddhist') {
    const rText = step.slotId === 'angel' ? 'Protected' : 'Buddhist';
    extraHtml = `
      <div style="margin:8px 0;">
        <small class="muted">Tap players to toggle "${rText}":</small>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;">
          ${state.seats.map((s) => {
            const hasR = s.reminders.some((r) => r.text === rText && r.sourceChar === step.slotId);
            return `<button class="btn btn-sm ${hasR ? 'btn-primary' : 'btn-ghost'}" data-fab-tog="${s.seatIndex}">${escapeHtml(s.name)}${hasR ? ` (${rText})` : ''}</button>`;
          }).join('')}
        </div>
      </div>
    `;
  }

  return `
    <div class="card" style="background:#0a0d16;border-color:#a855f7;">
      <span class="pill pill-accent">Fabled / Loric Rule</span>
      <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
      <p style="color:#cbd5e1;">${escapeHtml(step.reminderText)}</p>
      ${def?.ability ? `<p class="muted" style="font-size:12px;">${escapeHtml(def.ability)}</p>` : ''}
      ${extraHtml}
      <button id="n-next" class="btn btn-green btn-lg" style="margin-top:8px;">Done / Continue →</button>
    </div>
  `;
}

function bindFabledStepHandlers(container, state, step, selectedInfoVal, setInfoVal) {
  container.querySelectorAll('[data-sc-wake]').forEach((b) => {
    b.onclick = () => {
      const scId = state.specialState?.stormcaughtCharId;
      const holders = scId ? state.seats.filter((s) => s.trueCharacterId === scId) : [];
      showNightcardOverlay([{
        title: 'STORM CATCHER',
        charId: scId || 'stormcatcher',
        subtitle: holders.length ? holders.map((h) => h.name).join(', ') : 'Not in Play'
      }], { stripRoleForTor: false });
    };
  });
  container.querySelectorAll('[data-fab-duchess]').forEach((b) => {
    b.onclick = () => setInfoVal(b.dataset.fabDuchess);
  });
  container.querySelector('#fab-duchess-card')?.addEventListener('click', () => {
    showNightcardOverlay([{
      title: 'DUCHESS VISITORS',
      charId: 'duchess',
      subtitle: `${selectedInfoVal || '0'} Evil Visitor(s)`
    }], { stripRoleForTor: false });
  });
  container.querySelectorAll('[data-fab-tog]').forEach((b) => {
    b.onclick = () => {
      const idx = Number(b.dataset.fabTog);
      const rText = step.slotId === 'angel' ? 'Protected' : 'Buddhist';
      store.commit((d) => {
        const seat = d.seats[idx];
        const exists = seat.reminders.some((r) => r.text === rText && r.sourceChar === step.slotId);
        if (exists) seat.reminders = seat.reminders.filter((r) => !(r.text === rText && r.sourceChar === step.slotId));
        else seat.reminders.push({ uid: `fab_${idx}_${Date.now()}`, text: rText, sourceChar: step.slotId, expires: 'permanent', color: '#a855f7' });
      });
      setInfoVal(selectedInfoVal);
    };
  });
}

// ---------- ST Decision Step Rendering & Binding ----------

function renderStDecisionStepHtml(state, step, pickedSeatIndices, selectedCharId, kazaliAssignments, hatterDraft) {
  const seat = step.seatIndex != null ? state.seats[step.seatIndex] : null;
  const slot = step.slotId;

  if (slot === 'tinker') {
    return `
      <div class="card" style="background:#0a0d16;border-color:#a855f7;">
        <span class="pill pill-accent">Storyteller Decision (Does Not Wake)</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p class="muted">${escapeHtml(step.reminderText)}</p>
        <div style="display:flex;gap:10px;margin-top:10px;">
          <button id="n-kill-tinker" class="btn btn-evil btn-lg">☠ Kill ${escapeHtml(seat?.name)} Tonight</button>
          <button id="n-next" class="btn btn-green btn-lg">Keep Alive / Next →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'bountyhunter_evil' && seat) {
    return `
      <div class="card" style="background:#0a0d16;border-color:#ef4444;">
        <span class="pill pill-evil">Bounty Hunter Setup Wake</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        <div style="display:flex;gap:8px;margin-top:10px;">
          <button id="st-bh-card" class="btn btn-evil btn-lg">Show "YOU ARE EVIL" Card</button>
          <button id="n-next" class="btn btn-ghost">Done / Next →</button>
        </div>
      </div>
    `;
  }

  if ((slot === 'cannibal_jinx' || slot === 'cannibal_juggler') && seat) {
    const jRole = state.nightState?.cannibalLearnedJinxRole;
    const jDef = jRole ? getCharDef(state.script, jRole) : null;
    const jugInfo = slot === 'cannibal_juggler' ? computeInfoOptions(state, seat, 'juggler', []) : null;
    return `
      <div class="card" style="background:#0a0d16;border-color:#3b82f6;">
        <span class="pill pill-good">Cannibal Jinx Wake</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        ${jugInfo ? `<div class="night-reason-banner">💡 Juggler Score: <strong>${escapeHtml(jugInfo.recommendedValue || '0')}</strong> (${escapeHtml(jugInfo.recommendedReason || '')})</div>` : ''}
        <div style="display:flex;gap:8px;margin-top:10px;">
          <button id="st-can-card" class="btn btn-primary btn-lg" data-can-val="${escapeHtml(jugInfo ? (jugInfo.recommendedValue || '0') : (jDef?.name || ''))}">Show Cannibal Nightcard</button>
          <button id="n-next" class="btn btn-ghost">Done / Next →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'sweetheart') {
    return `
      <div class="card" style="background:#0a0d16;border-color:#eab308;">
        <span class="pill pill-warn">Storyteller Decision (Does Not Wake)</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        <div id="st-grim-box" class="mini-grim-wrap"></div>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button id="st-sweetheart-ok" class="btn btn-warn">Mark Selected Player Permanently Drunk →</button>
          <button id="n-next" class="btn btn-ghost">Skip →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'plaguedoctor') {
    const minions = state.script.charIds.map((id) => getCharDef(state.script, id)).filter((c) => c?.team === 'minion');
    const jinxHit = selectedCharId && hasJinx(state, 'plaguedoctor', selectedCharId);
    const needsPlayerTarget = ['boomdandy', 'eviltwin', 'fearmonger', 'goblin', 'marionette', 'scarletwoman', 'spy', 'wraith'].includes(selectedCharId);
    return `
      <div class="card" style="background:#0a0d16;border-color:#a855f7;">
        <span class="pill pill-accent">Storyteller Decision (Does Not Wake)</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        <select id="st-pd-minion" style="width:100%;margin-bottom:8px;">
          <option value="">-- Choose Minion Ability for Storyteller --</option>
          ${minions.map((m) => `<option value="${m.id}" ${selectedCharId === m.id ? 'selected' : ''}>${escapeHtml(m.name)}${hasJinx(state, 'plaguedoctor', m.id) ? ' ★ (Jinx)' : ''}</option>`).join('')}
        </select>
        ${jinxHit ? `<div class="banner banner-warn" style="margin-bottom:8px;">Plague Doctor Jinx active for ${escapeHtml(getCharDef(state.script, selectedCharId)?.name)}!</div>` : ''}
        ${needsPlayerTarget ? `<div style="margin-bottom:8px;"><small class="muted">Optional Jinx Target Player:</small><div id="st-grim-box" class="mini-grim-wrap"></div></div>` : ''}
        <div style="display:flex;gap:8px;">
          <button id="st-pd-apply" class="btn btn-primary">Apply Plague Doctor Ability →</button>
          <button id="n-next" class="btn btn-ghost">Skip →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'moonchild') {
    const preTarget = state.nightState?.moonchildTargetSeat != null ? state.seats[state.nightState.moonchildTargetSeat] : null;
    return `
      <div class="card" style="background:#0a0d16;border-color:#ef4444;">
        <span class="pill pill-evil">Storyteller Decision (Does Not Wake)</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        ${preTarget ? `<div class="banner ${preTarget.alignment === 'good' ? 'banner-evil' : 'banner-good'}" style="margin-bottom:8px;">Logged Day Pick: <strong>${escapeHtml(preTarget.name)}</strong> (${preTarget.alignment.toUpperCase()})</div>` : ''}
        <div id="st-grim-box" class="mini-grim-wrap"></div>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button id="st-moon-kill" class="btn btn-evil">☠ Resolve Moonchild Pick (Kill if Good)</button>
          <button id="n-next" class="btn btn-ghost">Wait Until Day / No Kill →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'gossip') {
    const isTrue = Boolean(state.nightState?.gossipStatementTrue);
    return `
      <div class="card" style="background:#0a0d16;border-color:${isTrue ? '#ef4444' : '#3e4e76'};">
        <span class="pill ${isTrue ? 'pill-evil' : ''}">Storyteller Decision (Does Not Wake)</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        ${state.nightState?.gossipStatementText ? `<div class="banner" style="margin-bottom:8px;">"${escapeHtml(state.nightState.gossipStatementText)}"</div>` : ''}
        <div id="st-grim-box" class="mini-grim-wrap"></div>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button id="st-gossip-kill" class="btn btn-evil">☠ Kill Selected Player</button>
          <button id="n-next" class="btn btn-green">Statement False / No Kill →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'snitch') {
    const minions = getEligibleEvilRecipients(state).filter((x) => getCharDef(state.script, x.trueCharacterId)?.team === 'minion');
    const validBluffs = getValidDemonBluffs(state);
    return `
      <div class="card" style="background:#0a0d16;border-color:#a855f7;">
        <span class="pill pill-accent">Snitch — Minion Bluffs</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        <button id="st-snitch-auto" class="btn btn-sm btn-primary" style="margin-bottom:8px;">🎲 Auto-Assign 3 Bluffs Per Minion</button>
        ${minions.map((m) => {
          const list = state.snitchBluffs?.[m.seatIndex] || [];
          return `
            <div class="card" style="padding:8px;margin-bottom:6px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>${escapeHtml(m.name)} (${escapeHtml(getCharDef(state.script, m.trueCharacterId)?.name)})</strong>
                <button class="btn btn-sm btn-primary" data-snitch-card="${m.seatIndex}">Show Bluffs Card</button>
              </div>
              <div style="font-size:12px;margin-top:4px;" class="muted">
                ${list.length ? list.map((id) => getCharDef(state.script, id)?.name || id).join(' • ') : `Available: ${validBluffs.slice(0, 6).map((id) => getCharDef(state.script, id)?.name).join(', ')}...`}
              </div>
            </div>
          `;
        }).join('') || '<p class="muted">No eligible Minions.</p>'}
        <button id="n-next" class="btn btn-green">Done / Next →</button>
      </div>
    `;
  }

  if (slot === 'damsel') {
    const minions = getEligibleEvilRecipients(state).filter((x) => getCharDef(state.script, x.trueCharacterId)?.team === 'minion');
    return `
      <div class="card" style="background:#0a0d16;border-color:#ef4444;">
        <span class="pill pill-evil">Damsel Minion Alert</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        <p class="muted">Minions: <strong>${minions.map((m) => m.name).join(', ') || 'None'}</strong></p>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button id="st-damsel-card" class="btn btn-primary">Show "A Damsel is in Play" Card</button>
          <button id="st-damsel-done" class="btn btn-green">Mark Informed &amp; Next →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'hatter') {
    const evils = getEligibleEvilRecipients(state).filter((x) => isActuallyAlive(x));
    const minionOpts = state.script.charIds.map((id) => getCharDef(state.script, id)).filter((c) => c?.team === 'minion');
    const demonOpts = state.script.charIds.map((id) => getCharDef(state.script, id)).filter((c) => c?.team === 'demon');
    return `
      <div class="card" style="background:#0a0d16;border-color:#ef4444;">
        <span class="pill pill-evil">Hatter Tea Party</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        ${state.dayNumber >= 5 ? `<div class="banner banner-warn" style="margin-bottom:6px;">Leviathan/Hatter Jinx: Leviathan cannot enter play after Day 5!</div>` : ''}
        <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
          ${evils.map((e) => {
            const curTeam = isDemonSeat(state, e) ? 'demon' : 'minion';
            const opts = curTeam === 'demon' ? demonOpts : minionOpts;
            return `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <span><strong>${escapeHtml(e.name)}</strong> (${curTeam})</span>
                <select data-hatter-sel="${e.seatIndex}" style="flex:1;">
                  ${opts.map((c) => `<option value="${c.id}" ${(hatterDraft[e.seatIndex] || e.trueCharacterId) === c.id ? 'selected' : ''} ${state.dayNumber >= 5 && c.id === 'leviathan' ? 'disabled' : ''}>${escapeHtml(c.name)}</option>`).join('')}
                </select>
              </div>
            `;
          }).join('')}
        </div>
        <div style="display:flex;gap:8px;">
          <button id="st-hatter-apply" class="btn btn-evil">Apply Evil Swaps →</button>
          <button id="n-next" class="btn btn-ghost">No Changes / Next →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'legion') {
    return `
      <div class="card" style="background:#0a0d16;border-color:#ef4444;">
        <span class="pill pill-evil">Storyteller Decision (Legion Does Not Wake)</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        <div id="st-grim-box" class="mini-grim-wrap"></div>
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button id="st-legion-kill" class="btn btn-evil">☠ Kill Selected (${pickedSeatIndices.length})</button>
          <button id="n-next" class="btn btn-green">No Kills / Next →</button>
        </div>
      </div>
    `;
  }

  if (slot === 'lilmonsta') {
    const lockedSW = state.seats.find((s) => s.lilMonstaLocked && isActuallyAlive(s));
    const currentHolder = state.seats.find((s) => (s.reminders || []).some((r) => r.text === 'Is The Demon'));
    const magicianAlive = state.seats.some((s) => s.trueCharacterId === 'magician' && isActuallyAlive(s));
    const pgAlive = state.seats.some((s) => s.trueCharacterId === 'poppygrower' && isActuallyAlive(s) && hasAbility(state, s));
    return `
      <div class="card" style="background:#0a0d16;border-color:#ef4444;">
        <span class="pill pill-evil">Lil' Monsta</span>
        <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
        <p>${escapeHtml(step.reminderText)}</p>
        ${lockedSW ? `<div class="banner banner-evil" style="margin-bottom:6px;">Scarlet Woman (${escapeHtml(lockedSW.name)}) is locked as Lil' Monsta babysitter for the rest of the game!</div>` : ''}
        ${magicianAlive ? `<div class="banner banner-warn" style="margin-bottom:6px;">Magician Jinx: Storyteller chooses which Minion babysits Lil' Monsta!</div>` : ''}
        ${pgAlive ? `<div class="banner banner-warn" style="margin-bottom:6px;">Poppy Grower Jinx: Wake Minions one by one until one takes Lil' Monsta!</div>` : ''}
        <label style="display:block;margin-bottom:8px;">
          <small class="muted">Babysitter holding "Is The Demon":</small>
          <select id="st-lm-holder" style="width:100%;margin-top:4px;" ${lockedSW ? 'disabled' : ''}>
            ${state.seats.filter((x) => isActuallyAlive(x)).map((x) => `
              <option value="${x.seatIndex}" ${(lockedSW ? lockedSW.seatIndex : currentHolder?.seatIndex) === x.seatIndex ? 'selected' : ''}>
                ${escapeHtml(x.name)} (${escapeHtml(getCharDef(state.script, x.trueCharacterId)?.name || x.trueCharacterId)})
              </option>
            `).join('')}
          </select>
        </label>
        ${state.nightNumber > 1 ? `
          <div style="margin-bottom:8px;">
            <small class="muted">Optional Night Kill (Storyteller choice):</small>
            <div id="st-grim-box" class="mini-grim-wrap"></div>
          </div>
        ` : ''}
        <div style="display:flex;gap:8px;">
          <button id="st-lm-apply" class="btn btn-evil">Confirm Babysitter${state.nightNumber > 1 && pickedSeatIndices.length ? ' & Kill' : ''} →</button>
          <button id="n-next" class="btn btn-ghost">Skip →</button>
        </div>
      </div>
    `;
  }

  const prevIds = slot === 'leviathan' ? (state.nightState.leviathanPickedIds || []) : (state.nightState.riotPickedIds || []);
  return `
    <div class="card" style="background:#0a0d16;border-color:#ef4444;">
      <span class="pill pill-evil">${escapeHtml(step.title)}</span>
      <p style="margin-top:6px;">${escapeHtml(step.reminderText)}</p>
      <div id="st-grim-box" class="mini-grim-wrap"></div>
      ${prevIds.length ? `<small class="muted">Previously chosen: ${prevIds.map((id) => escapeHtml(state.seats[id]?.name)).join(', ')}</small>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button id="st-lev-pick" class="btn btn-primary">Confirm Jinx Pick →</button>
        <button id="n-next" class="btn btn-ghost">Skip →</button>
      </div>
    </div>
  `;
}

function bindStDecisionHandlers(container, state, step, pickedSeatIndices, selectedCharId, hatterDraft, setPicks, setChar, advanceStep, draw) {
  const slot = step.slotId;

  container.querySelector('#n-kill-tinker')?.addEventListener('click', () => {
    let events = [];
    store.commit((d) => {
      const k = attemptKill(d, d.seats[step.seatIndex], { cause: 'tinker' });
      events = k.events || [];
    });
    if (!surfaceKillOutcomes(events)) advanceStep();
  });

  container.querySelector('#st-bh-card')?.addEventListener('click', () => {
    showNightcardOverlay([{
      title: 'YOU ARE EVIL',
      alignment: 'evil',
      subtitle: 'Bounty Hunter Setup'
    }], { stripRoleForTor: false }, () => {
      store.commit((d) => { d.seats[step.seatIndex].needsBountyHunterEvilWake = false; });
      advanceStep();
    });
  });

  container.querySelector('#st-can-card')?.addEventListener('click', (e) => {
    const val = e.currentTarget.dataset.canVal;
    const isJuggler = slot === 'cannibal_juggler';
    showNightcardOverlay([{
      title: isJuggler ? 'CANNIBAL / JUGGLER' : 'YOU GAINED AN ABILITY',
      charId: isJuggler ? 'juggler' : state.nightState.cannibalLearnedJinxRole,
      subtitle: val
    }], { stripRoleForTor: false }, () => {
      store.commit((d) => {
        if (isJuggler) d.nightState.cannibalJugglerActive = false;
        else d.nightState.cannibalLearnedJinxRole = null;
      });
      advanceStep();
    });
  });

  const stBox = container.querySelector('#st-grim-box');
  if (stBox) {
    const n = state.seats.length;
    const maxPicks = slot === 'legion' ? n : 1;
    const prevJinxIds = slot === 'leviathan' ? (state.nightState.leviathanPickedIds || []) : slot === 'riot' ? (state.nightState.riotPickedIds || []) : [];

    state.seats.forEach((p, idx) => {
      const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
      const btn = document.createElement('button');
      const isJinxInvalid = (slot === 'leviathan' || slot === 'riot') && (!registersAsAlive(p) || p.alignment !== 'good' || prevJinxIds.includes(p.seatIndex));
      btn.className = `mini-seat ${pickedSeatIndices.includes(p.seatIndex) ? 'selected' : ''} ${isJinxInvalid ? 'disabled' : ''} ${!registersAsAlive(p) ? 'dead' : ''}`;
      btn.style.left = `${50 + 42 * Math.cos(angle)}%`;
      btn.style.top = `${50 + 40 * Math.sin(angle)}%`;
      btn.textContent = p.name;
      btn.onclick = () => {
        if (pickedSeatIndices.includes(p.seatIndex)) {
          setPicks(pickedSeatIndices.filter((x) => x !== p.seatIndex));
        } else if (maxPicks === 1) {
          setPicks([p.seatIndex]);
        } else {
          setPicks([...pickedSeatIndices, p.seatIndex]);
        }
      };
      stBox.appendChild(btn);
    });
  }

  container.querySelector('#st-sweetheart-ok')?.addEventListener('click', () => {
    if (pickedSeatIndices.length === 0) return showToast('Pick 1 player to become Sweetheart Drunk.');
    const tIdx = pickedSeatIndices[0];
    store.commit((d) => {
      const target = d.seats[tIdx];
      target.reminders.push({ uid: `sw_drk_${Date.now()}`, text: 'Drunk', sourceChar: 'sweetheart', expires: 'permanent', color: '#eab308' });
      target.droisonSources.push({ id: `sw_drk_${Date.now()}`, sourceSeatIndex: null, sourceChar: 'sweetheart', type: 'drunk', expires: 'permanent', endsOnSourceLoss: false });
      recomputeAuras(d);
    });
    showToast(`${state.seats[tIdx]?.name} is now permanently Drunk.`);
    advanceStep();
  });

  container.querySelector('#st-pd-minion')?.addEventListener('change', (e) => setChar(e.target.value));
  container.querySelector('#st-pd-apply')?.addEventListener('click', () => {
    if (!selectedCharId) return showToast('Pick a Minion ability first.');
    const tIdx = pickedSeatIndices[0];
    store.commit((d) => {
      const curIdx = d.nightState.stepIndex;
      d.specialState.storytellerMinionAbilityId = selectedCharId;
      if (tIdx != null) {
        const target = d.seats[tIdx];
        if (['boomdandy', 'eviltwin', 'marionette'].includes(selectedCharId)) {
          applyCharacterChange(d, target, selectedCharId, { sourceChar: 'plaguedoctor' });
        } else {
          target.gainedAbilityIds = target.gainedAbilityIds || [];
          if (!target.gainedAbilityIds.includes(selectedCharId)) target.gainedAbilityIds.push(selectedCharId);
        }
        const mDef = getCharDef(d.script, selectedCharId);
        insertFollowUpSubstep(d, curIdx, {
          type: 'followup',
          slotId: `pd_wake_${tIdx}`,
          seatIndex: tIdx,
          title: `Wake ${target.name} (Plague Doctor -> ${mDef?.name})`,
          reminderText: `Inform ${target.name} they gained ${mDef?.name}.`,
          nightcardPayload: { title: 'YOU GAINED THIS ABILITY', charId: selectedCharId, alignment: target.alignment, subtitle: mDef?.name, abilityText: mDef?.ability || '' }
        });
      }
      recomputeAuras(d);
    });
    showToast(`Plague Doctor applied ${getCharDef(state.script, selectedCharId)?.name}!`);
    advanceStep();
  });

  container.querySelector('#st-moon-kill')?.addEventListener('click', () => {
    const tIdx = pickedSeatIndices[0] ?? state.nightState?.moonchildTargetSeat;
    if (tIdx == null) return showToast('Select a target player first.');
    const target = state.seats[tIdx];
    const regs = getPossibleRegistrations(state, target);
    if (!regs.alignments.has('good')) {
      store.commit((d) => { d.nightState.moonchildTargetSeat = null; d.nightState.moonchildArmedSeat = null; });
      showToast(`${target.name} is Evil — Moonchild causes no death!`);
      return advanceStep();
    }
    if (canMayorBounce(state, target, 'moonchild', false)) {
      openMayorBounceModal(target, 'moonchild', step.seatIndex, () => {
        store.commit((d) => { d.nightState.moonchildTargetSeat = null; d.nightState.moonchildArmedSeat = null; });
        advanceStep();
      });
      return;
    }
    let events = [];
    store.commit((d) => {
      const k = attemptKill(d, d.seats[tIdx], { cause: 'moonchild' });
      events = k.events || [];
      d.nightState.moonchildTargetSeat = null;
      d.nightState.moonchildArmedSeat = null;
    });
    if (!surfaceKillOutcomes(events)) advanceStep();
  });

  container.querySelector('#st-gossip-kill')?.addEventListener('click', () => {
    if (pickedSeatIndices.length === 0) return showToast('Pick 1 player to die to Gossip.');
    const tIdx = pickedSeatIndices[0];
    const gossipSeat = step.seatIndex != null ? state.seats[step.seatIndex] : null;
    if (gossipSeat && !hasAbility(state, gossipSeat, 'gossip')) {
      store.commit((d) => { d.seats[gossipSeat.seatIndex].malfunctionedTonight = true; });
      showToast('Gossip is droisoned — no death occurs.');
      return advanceStep();
    }
    const target = state.seats[tIdx];
    if (canMayorBounce(state, target, 'gossip', false)) {
      openMayorBounceModal(target, 'gossip', step.seatIndex, () => advanceStep());
      return;
    }
    let events = [];
    store.commit((d) => {
      const k = attemptKill(d, d.seats[tIdx], { cause: 'gossip', sourceSeat: d.seats[step.seatIndex] });
      events = k.events || [];
    });
    if (!surfaceKillOutcomes(events)) advanceStep();
  });

  container.querySelector('#st-snitch-auto')?.addEventListener('click', () => {
    const valid = getValidDemonBluffs(state);
    const minions = getEligibleEvilRecipients(state).filter((x) => getCharDef(state.script, x.trueCharacterId)?.team === 'minion');
    store.commit((d) => {
      d.snitchBluffs = d.snitchBluffs || {};
      minions.forEach((m, mIdx) => {
        const shuffled = [...valid].sort(() => Math.random() - 0.5);
        d.snitchBluffs[m.seatIndex] = shuffled.slice(0, 3);
        if (d.snitchBluffs[m.seatIndex].length < 3 && valid.length >= 3) {
          d.snitchBluffs[m.seatIndex] = valid.slice((mIdx * 3) % Math.max(1, valid.length - 2), ((mIdx * 3) % Math.max(1, valid.length - 2)) + 3);
        }
      });
    });
    draw();
  });

  container.querySelectorAll('[data-snitch-card]').forEach((b) => {
    b.onclick = () => {
      const mIdx = Number(b.dataset.snitchCard);
      const list = state.snitchBluffs?.[mIdx] || getValidDemonBluffs(state).slice(0, 3);
      showNightcardOverlay([{
        title: 'THESE CHARACTERS ARE NOT IN PLAY',
        charIds: list,
        subtitle: list.map((id) => getCharDef(state.script, id)?.name || id).join(' • ')
      }], { stripRoleForTor: false }, () => draw());
    };
  });

  container.querySelector('#st-damsel-card')?.addEventListener('click', () => {
    showNightcardOverlay([{
      title: 'THESE CHARACTERS ARE IN PLAY',
      charId: 'damsel',
      subtitle: 'A Damsel is in play'
    }], { stripRoleForTor: false }, () => draw());
  });
  container.querySelector('#st-damsel-done')?.addEventListener('click', () => {
    store.commit((d) => { d.nightState.damselMinionsInformed = true; });
    advanceStep();
  });

  container.querySelectorAll('[data-hatter-sel]').forEach((sel) => {
    sel.onchange = () => { hatterDraft[Number(sel.dataset.hatterSel)] = sel.value; };
  });
  container.querySelector('#st-hatter-apply')?.addEventListener('click', () => {
    store.commit((d) => {
      const curIdx = d.nightState.stepIndex;
      const legionSelected = Object.values(hatterDraft).includes('legion');
      for (const [sIdxStr, newRoleId] of Object.entries(hatterDraft)) {
        const sIdx = Number(sIdxStr);
        const target = d.seats[sIdx];
        if (!target) continue;

        if (!legionSelected && newRoleId === 'lilmonsta') {
          d.specialState.lilMonstaActive = true;
          const fallbackMinion =
            d.script.charIds.find((id) => getCharDef(d.script, id)?.team === 'minion' && !d.seats.some((x) => x.trueCharacterId === id)) ||
            d.script.charIds.find((id) => getCharDef(d.script, id)?.team === 'minion') ||
            'poisoner';
          applyCharacterChange(d, target, fallbackMinion, { sourceChar: 'hatter' });
          for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Is The Demon');
          target.reminders.push({ uid: `lm_hat_${Date.now()}`, text: 'Is The Demon', sourceChar: 'lilmonsta', expires: 'permanent', color: '#ef4444' });
          const mDef = getCharDef(d.script, fallbackMinion);
          insertFollowUpSubstep(d, curIdx, {
            type: 'followup',
            slotId: `hatter_w_${sIdx}`,
            seatIndex: sIdx,
            title: `Wake ${target.name} (Hatter -> Lil' Monsta / ${mDef?.name})`,
            reminderText: `Inform ${target.name} Lil' Monsta is in play & they are now ${mDef?.name} babysitting Lil' Monsta.`,
            nightcardPayload: { title: 'YOU ARE', charId: fallbackMinion, alignment: 'evil', subtitle: `${mDef?.name} (Babysitting Lil' Monsta)`, abilityText: mDef?.ability || '' }
          });
          continue;
        }

        const finalId = legionSelected ? 'legion' : newRoleId;
        if (target.trueCharacterId !== finalId) {
          const res = applyCharacterChange(d, target, finalId, { sourceChar: 'hatter' });
          if (res.ok && !res.silentConversion) {
            const cDef = getCharDef(d.script, finalId);
            insertFollowUpSubstep(d, curIdx, {
              type: 'followup',
              slotId: `hatter_w_${sIdx}`,
              seatIndex: sIdx,
              title: `Wake ${target.name} (Hatter -> ${cDef?.name})`,
              reminderText: `Inform ${target.name} of their new character.`,
              nightcardPayload: { title: 'YOU ARE', charId: finalId, alignment: target.alignment, subtitle: cDef?.name, abilityText: cDef?.ability || '' }
            });
          }
        }
      }
      recomputeAuras(d);
    });
    showToast('Hatter character swaps applied!');
    advanceStep();
  });

  container.querySelector('#st-legion-kill')?.addEventListener('click', () => {
    const picks = [...pickedSeatIndices];
    if (picks.length === 1 && canMayorBounce(state, state.seats[picks[0]], 'demon', false)) {
      openMayorBounceModal(state.seats[picks[0]], 'demon', null, () => advanceStep());
      return;
    }
    let events = [];
    store.commit((d) => {
      for (const tIdx of picks) {
        const k = attemptKill(d, d.seats[tIdx], { cause: 'demon' });
        events.push(...k.events);
      }
    });
    if (!surfaceKillOutcomes(events)) advanceStep();
  });

  container.querySelector('#st-lm-apply')?.addEventListener('click', () => {
    const holderSel = container.querySelector('#st-lm-holder');
    const holderIdx = holderSel ? Number(holderSel.value) : null;
    const killIdx = state.nightNumber > 1 ? pickedSeatIndices[0] : null;

    if (killIdx != null && canMayorBounce(state, state.seats[killIdx], 'demon', false)) {
      openMayorBounceModal(state.seats[killIdx], 'demon', holderIdx, () => {
        store.commit((d) => {
          const lockedSW = d.seats.find((s) => s.lilMonstaLocked && isActuallyAlive(s));
          const finalHolder = lockedSW ? lockedSW.seatIndex : holderIdx;
          for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Is The Demon');
          if (finalHolder != null && d.seats[finalHolder]) {
            d.seats[finalHolder].reminders.push({ uid: `lm_${Date.now()}`, text: 'Is The Demon', sourceChar: 'lilmonsta', expires: 'permanent', color: '#ef4444' });
          }
        });
        advanceStep();
      });
      return;
    }

    let events = [];
    store.commit((d) => {
      const lockedSW = d.seats.find((s) => s.lilMonstaLocked && isActuallyAlive(s));
      const finalHolder = lockedSW ? lockedSW.seatIndex : holderIdx;
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Is The Demon');
      if (finalHolder != null && d.seats[finalHolder]) {
        d.seats[finalHolder].reminders.push({ uid: `lm_${Date.now()}`, text: 'Is The Demon', sourceChar: 'lilmonsta', expires: 'permanent', color: '#ef4444' });
      }
      if (killIdx != null && !d.nightState.demonNoKillTonight && !isPrincessBlockingDemonKill(d)) {
        const k = attemptKill(d, d.seats[killIdx], { cause: 'demon', sourceSeat: d.seats[finalHolder] });
        events = k.events || [];
      }
    });
    if (!surfaceKillOutcomes(events)) advanceStep();
  });

  container.querySelector('#st-lev-pick')?.addEventListener('click', () => {
    if (pickedSeatIndices.length === 0) return showToast('Pick 1 alive Good player or Skip.');
    const tIdx = pickedSeatIndices[0];
    let events = [];
    store.commit((d) => {
      const curIdx = d.nightState.stepIndex;
      const arr = slot === 'leviathan' ? (d.nightState.leviathanPickedIds = d.nightState.leviathanPickedIds || []) : (d.nightState.riotPickedIds = d.nightState.riotPickedIds || []);
      if (!arr.includes(tIdx)) arr.push(tIdx);
      const tSeat = d.seats[tIdx];
      const matchRole = ['banshee', 'farmer', 'ravenkeeper', 'sage'].find((rId) => seatHasCharacterOrAbility(d, tSeat, rId) && hasAbility(d, tSeat, rId));
      if (matchRole === 'banshee') {
        const k = attemptKill(d, tSeat, { cause: 'demon' });
        events = k.events || [];
        tSeat.reminders.push({ uid: `ban_j_${Date.now()}`, text: 'Has Ability', sourceChar: 'banshee', expires: 'permanent', color: '#3b82f6' });
        const bDef = getCharDef(d.script, 'banshee');
        insertFollowUpSubstep(d, curIdx, {
          type: 'followup',
          slotId: 'jinx_banshee',
          seatIndex: tIdx,
          title: `Wake ${tSeat.name} (Banshee Jinx Triggered)`,
          reminderText: bDef?.otherNightReminder || 'Inform Banshee they died & gained double vote/nom.',
          nightcardPayload: { title: 'BANSHEE ACTIVATED', charId: 'banshee', subtitle: 'You were chosen & died!' }
        });
      } else if (matchRole) {
        tSeat.pendingNightDeathTrigger = true;
        tSeat.pendingTriggerAbilities = tSeat.pendingTriggerAbilities || [];
        if (!tSeat.pendingTriggerAbilities.includes(matchRole)) tSeat.pendingTriggerAbilities.push(matchRole);
        const rDef = getCharDef(d.script, matchRole);
        insertFollowUpSubstep(d, curIdx, {
          type: 'wake',
          slotId: matchRole,
          seatIndex: tIdx,
          isSimulated: false,
          title: `Wake the ${rDef?.name}, ${tSeat.name} (Jinx Trigger!)`,
          reminderText: rDef?.otherNightReminder || rDef?.ability || ''
        });
      }
    });
    if (!surfaceKillOutcomes(events)) advanceStep();
  });
}

// ---------- Specialized Night Card HTML Helpers ----------

function renderEvilSetupDemonN1Html(state, step, seat, isTyphon, pickedSeatIndices, kazaliAssignments) {
  const nonTravCount = state.seats.filter((x) => !x.isTraveller).length;
  const needed = getBaseDistribution(nonTravCount).minion + (isTyphon ? 1 : 0);
  const minions = state.script.charIds.map((id) => getCharDef(state.script, id)).filter((c) => c?.team === 'minion');

  return `
    <div class="card" style="background:#0a0d16;border-color:#ef4444;">
      <span class="pill pill-evil">Night 1 Minion Assignment</span>
      <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
      <p>${escapeHtml(step.reminderText)}</p>
      <p class="muted">Select <strong>${needed}</strong> non-Traveller player(s) to become Evil Minions (${pickedSeatIndices.length}/${needed}):</p>
      <div id="mini-grim-box" class="mini-grim-wrap"></div>
      <div style="display:flex;flex-direction:column;gap:6px;margin:8px 0;">
        ${pickedSeatIndices.map((idx) => {
          const p = state.seats[idx];
          return `
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="width:110px;">${escapeHtml(p?.name)}</strong>
              <select data-kaz-role="${idx}" style="flex:1;">
                ${minions.map((m) => `<option value="${m.id}" ${kazaliAssignments[idx] === m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
              </select>
            </div>
          `;
        }).join('')}
      </div>
      <div style="display:flex;gap:8px;">
        <button id="n-evil-n1-apply" class="btn btn-evil">Convert Selected Minions &amp; Continue →</button>
        <button id="n-next" class="btn btn-ghost">Skip →</button>
      </div>
    </div>
  `;
}

function renderSummonerEarlyNightHtml(state, step, seat, isAlchSummoner) {
  return `
    <div class="card" style="background:#0a0d16;border-color:#ef4444;">
      <span class="pill pill-evil">Summoner — Night ${state.nightNumber}</span>
      <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
      ${state.nightNumber === 1 ? `
        ${isAlchSummoner
          ? `<div class="banner banner-warn">Alchemist-Summoner Jinx: Does NOT receive 3 Demon Bluffs and waits until Night 3 to choose a Demon.</div>`
          : `<p>Show Summoner 3 Demon Bluffs: <strong>${(state.demonBluffs || []).map((id) => getCharDef(state.script, id)?.name || id).join(', ') || 'None'}</strong></p>
             <button id="n-sum-bluffs-card" class="btn btn-primary" style="margin-bottom:8px;">Show 3 Bluffs Nightcard</button>`}
      ` : `
        <div class="banner banner-warn" style="margin-bottom:8px;">
          Night 2: Summoner waits until Night 3 unless choosing Pukka now (Summoner / Pukka jinx).
        </div>
        <button id="n-sum-pukka-btn" class="btn btn-sm btn-evil" style="margin-bottom:8px;">Summon Pukka on Night 2 (Jinx)</button>
      `}
      <div style="display:flex;gap:8px;margin-top:6px;">
        <button id="n-sum-mark-night" class="btn btn-green">Mark Night ${state.nightNumber} &amp; Continue →</button>
      </div>
    </div>
  `;
}

function renderShabalothRegurgHtml(state) {
  const prevKills = (state.nightState?.shabalothLastNightKills || []).filter((idx) => state.seats[idx]?.isDead);
  if (prevKills.length === 0) return '';
  return `
    <div class="banner banner-good" style="margin-bottom:8px;flex-wrap:wrap;">
      <span>Shabaloth Regurgitation (last night's victims):</span>
      <div style="display:flex;gap:6px;">
        ${prevKills.map((idx) => `<button class="btn btn-sm btn-green" data-shab-reg="${idx}">💚 Regurgitate ${escapeHtml(state.seats[idx]?.name)}</button>`).join('')}
      </div>
    </div>
  `;
}

function renderCultLeaderPanelHtml(state, seat) {
  const nbs = getAliveNeighbors(state, seat.seatIndex);
  return `
    <div class="card" style="margin-bottom:8px;border-color:#3b82f6;">
      <div>Current Alignment: <strong class="${seat.alignment === 'evil' ? 'text-evil' : 'text-good'}">${seat.alignment.toUpperCase()}</strong></div>
      <div class="muted" style="font-size:12px;margin:4px 0;">
        Alive Neighbors: ${nbs.map((n) => `${escapeHtml(n.name)} (${n.alignment.toUpperCase()})`).join(' & ') || 'None'}
      </div>
      <div style="display:flex;gap:6px;margin-top:6px;">
        <button class="btn btn-sm btn-good" data-cult-align="good">Turn GOOD</button>
        <button class="btn btn-sm btn-evil" data-cult-align="evil">Turn EVIL</button>
      </div>
    </div>
  `;
}

function renderDreamerTwoCharsHtml(state, pickedSeats, selectedGood, selectedEvil) {
  const target = pickedSeats[0];
  const goodChars = state.script.charIds.map((id) => getCharDef(state.script, id)).filter((c) => c && (c.team === 'townsfolk' || c.team === 'outsider'));
  const evilChars = state.script.charIds.map((id) => getCharDef(state.script, id)).filter((c) => c && (c.team === 'minion' || c.team === 'demon'));
  return `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px;">
      <label><small class="muted">Good Character:</small>
        <select id="n-char-good" style="width:100%;">
          <option value="">-- Pick Good --</option>
          ${goodChars.map((c) => {
            const match = target?.trueCharacterId === c.id;
            const bluff = (target?.bluffs || []).includes(c.id);
            return `<option value="${c.id}" ${selectedGood === c.id ? 'selected' : ''}>${escapeHtml(c.name)}${match ? ' ★ (True)' : bluff ? ' (Bluff)' : ''}</option>`;
          }).join('')}
        </select>
      </label>
      <label><small class="muted">Evil Character:</small>
        <select id="n-char-evil" style="width:100%;">
          <option value="">-- Pick Evil --</option>
          ${evilChars.map((c) => {
            const match = target?.trueCharacterId === c.id;
            const acc = (target?.accusedOf || []).includes(c.id);
            return `<option value="${c.id}" ${selectedEvil === c.id ? 'selected' : ''}>${escapeHtml(c.name)}${match ? ' ★ (True)' : acc ? ' (Accused)' : ''}</option>`;
          }).join('')}
        </select>
      </label>
    </div>
  `;
}

function renderPairRoleSectionHtml(state, roleId, selectedCharId, pairPrimaryIdx, pairWrongIdx, pairPickTarget, droisoned, overrideMode) {
  const sug = getPairRoleSuggestions(state, roleId);
  const spec = NIGHT_ACTION_SPEC[roleId];
  const allTeamRoles = state.script.charIds.filter((id) => getCharDef(state.script, id)?.team === spec.team);
  const displayRoles = (droisoned || overrideMode)
    ? allTeamRoles
    : allTeamRoles.filter((id) => id in sug.inPlayRoleHolders);

  return `
    <div style="margin-bottom:8px;">
      <label><small class="muted">1. Pick ${spec.team} (${droisoned ? 'Droisoned: any script role' : 'In-Play Detected'}):</small>
        <select id="pr-role-sel" style="width:100%;margin-top:4px;">
          <option value="">-- Choose Role --</option>
          ${roleId === 'librarian' ? `<option value="zero_outsiders" ${selectedCharId === 'zero_outsiders' ? 'selected' : ''}>0 Outsiders in play</option>` : ''}
          ${(displayRoles.length ? displayRoles : allTeamRoles).map((cid) => `
            <option value="${cid}" ${selectedCharId === cid ? 'selected' : ''}>
              ${escapeHtml(getCharDef(state.script, cid)?.name || cid)}${cid in sug.inPlayRoleHolders ? ' ★ (In Play)' : ''}
            </option>
          `).join('')}
        </select>
      </label>
      <div style="display:flex;gap:6px;margin-top:6px;">
        <button id="pr-mode-primary" class="btn btn-sm ${pairPickTarget === 'primary' ? 'btn-good' : 'btn-ghost'}" style="flex:1;">
          Target: ${pairPrimaryIdx != null ? escapeHtml(state.seats[pairPrimaryIdx]?.name) : '(Tap Grim)'}
        </button>
        <button id="pr-mode-wrong" class="btn btn-sm ${pairPickTarget === 'wrong' ? 'btn-evil' : 'btn-ghost'}" style="flex:1;">
          Wrong: ${pairWrongIdx != null ? escapeHtml(state.seats[pairWrongIdx]?.name) : '(Tap Grim)'}
        </button>
      </div>
      <div id="pr-grim-box" class="mini-grim-wrap"></div>
    </div>
  `;
}

function renderFilteredCharPickerHtml(state, spec, selectedCharId, showAllCharPicker, infoRes) {
  const list = filterCharactersForSpec(state, spec.pickChar, showAllCharPicker);
  return `
    <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;">
      <select id="n-char-pick" style="flex:1;">
        <option value="">-- Select Character (${spec.pickChar}) --</option>
        ${list.map((c) => {
          const optMeta = infoRes?.roleOptions?.find((o) => o.value === c.id);
          const boffinForbidden = spec.pickChar === 'good' && ['drunk', 'heretic', 'ogre', 'politician'].includes(c.id);
          return `<option value="${c.id}" ${selectedCharId === c.id ? 'selected' : ''}>${escapeHtml(optMeta ? optMeta.label : c.name)}${boffinForbidden ? ' (Forbidden w/ Boffin)' : ''}</option>`;
        }).join('')}
      </select>
      ${spec.allowAllToggle ? `<button id="n-toggle-all-chars" class="btn btn-sm ${showAllCharPicker ? 'btn-primary' : 'btn-ghost'}">${showAllCharPicker ? 'All Chars' : 'Script'}</button>` : ''}
    </div>
  `;
}

function renderAllInfoOptionsHtml(infoRes, selectedInfoVal, overrideMode, customOverrideText) {
  if (overrideMode) {
    return `<input id="n-override-txt" placeholder="ST Override: type any text/value to show..." value="${escapeHtml(customOverrideText)}" style="width:100%;" />`;
  }
  if (!infoRes.options || infoRes.options.length === 0) return '';
  return `
    <div style="display:flex;flex-wrap:wrap;gap:6px;">
      ${infoRes.options.map((opt) => {
        const tierCls = opt.tier === 'blue' ? 'opt-blue' : opt.tier === 'green' ? 'opt-green' : 'opt-grey';
        const sel = selectedInfoVal === opt.value ? 'opt-selected' : '';
        return `
          <button class="night-option-pill ${tierCls} ${sel}" data-info-opt="${escapeHtml(opt.value)}">
            <strong>${escapeHtml(opt.label)}</strong>
            ${opt.tier === 'green' && opt.recommendedReason ? `<small class="text-green">${escapeHtml(opt.recommendedReason)}</small>` : ''}
          </button>
        `;
      }).join('')}
    </div>
  `;
}

// ---------- Mayor Night Bounce & Pit-Hag/Damsel Modals ----------

function openMayorBounceModal(mayorSeat, cause, sourceSeatIdx, onDone = null) {
  const s = store.state;
  openModal({
    title: `Mayor Ability — ${mayorSeat.name}`,
    closeOnBackdrop: false,
    bodyHtml: `
      <p><strong>${escapeHtml(mayorSeat.name)}</strong> is the sober Mayor and was targeted at night (${escapeHtml(cause)}). Kill the Mayor or bounce the kill to another player?</p>
      <div style="display:flex;flex-direction:column;gap:6px;">
        <button id="mb-self" class="btn btn-evil">☠ Kill Mayor (${escapeHtml(mayorSeat.name)}) Anyway</button>
        <div class="bag-team-grid" style="margin-top:4px;">
          ${s.seats.filter((x) => x.seatIndex !== mayorSeat.seatIndex && isActuallyAlive(x)).map((x) => `
            <button class="btn btn-warn" data-mb-bounce="${x.seatIndex}">↪ Bounce to ${escapeHtml(x.name)}</button>
          `).join('')}
        </div>
      </div>
    `,
    onMount: (m) => {
      const execOn = (targetIdx) => {
        let events = [];
        store.commit((d) => {
          const src = sourceSeatIdx != null ? d.seats[sourceSeatIdx] : null;
          const k = attemptKill(d, d.seats[targetIdx], { cause, sourceSeat: src });
          events = k.events || [];
        });
        closeModal();
        if (!surfaceKillOutcomes(events) && onDone) onDone();
      };
      m.querySelector('#mb-self').onclick = () => execOn(mayorSeat.seatIndex);
      m.querySelectorAll('[data-mb-bounce]').forEach((b) => {
        b.onclick = () => execOn(Number(b.dataset.mbBounce));
      });
    }
  });
}

function openPitHagDamselModal(step, onDone) {
  const s = store.state;
  openModal({
    title: 'Pit-Hag / Damsel Jinx',
    closeOnBackdrop: false,
    bodyHtml: `
      <p>Because of the <strong>Pit-Hag / Damsel Jinx</strong>, the Storyteller chooses which player becomes the Damsel:</p>
      <div class="bag-team-grid">
        ${s.seats.filter((x) => !x.isTraveller && isActuallyAlive(x)).map((x) => `
          <button class="btn btn-good" data-phd="${x.seatIndex}">${escapeHtml(x.name)} (${escapeHtml(getCharDef(s.script, x.trueCharacterId)?.name || x.trueCharacterId)})</button>
        `).join('')}
      </div>
    `,
    onMount: (m) => {
      m.querySelectorAll('[data-phd]').forEach((b) => {
        b.onclick = () => {
          const chosenIdx = Number(b.dataset.phd);
          store.commit((d) => {
            const curIdx = d.nightState.stepIndex;
            const target = d.seats[chosenIdx];
            const res = applyCharacterChange(d, target, 'damsel', { sourceChar: 'pithag' });
            if (res.ok) {
              const dDef = getCharDef(d.script, 'damsel');
              insertFollowUpSubstep(d, curIdx, {
                type: 'followup',
                slotId: 'pithag_damsel_wake',
                seatIndex: chosenIdx,
                title: `Wake ${target.name} (ST Chose as New Damsel)`,
                reminderText: `Inform ${target.name} they are now the Damsel.`,
                nightcardPayload: { title: 'YOU ARE', charId: 'damsel', alignment: target.alignment, subtitle: `${target.alignment.toUpperCase()} Damsel`, abilityText: dDef?.ability || '' }
              });
            }
            recomputeAuras(d);
          });
          closeModal();
          showToast(`Storyteller converted ${s.seats[chosenIdx]?.name} to Damsel!`);
          if (onDone) onDone();
        };
      });
    }
  });
}

// ---------- Core Night Step Choice Executor ----------

function applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal, opts = {}) {
  const s = store.state;
  const actor = step.seatIndex != null ? s.seats[step.seatIndex] : null;
  const slot = step.slotId;
  const onDone = opts.onDone || (() => {});

  const killRoles = new Set(['lycanthrope', 'ojo', 'imp', 'zombuul', 'fanggu', 'nodashii', 'vortox', 'lordoftyphon', 'vigormortis', 'kazali']);
  if (killRoles.has(slot) && actor && hasAbility(s, actor, slot) && !s.nightState.demonNoKillTonight && !isPrincessBlockingDemonKill(s)) {
    const cause = slot === 'lycanthrope' ? 'lycanthrope' : slot === 'ojo' ? 'ojo' : 'demon';
    let candidateTarget = null;
    if (slot === 'ojo') {
      candidateTarget = s.seats.find((x) => x.trueCharacterId === selectedCharId) || (pickedSeatIndices[0] != null ? s.seats[pickedSeatIndices[0]] : null);
    } else if (slot === 'lycanthrope') {
      const t = s.seats[pickedSeatIndices[0]];
      const regs = t ? getPossibleRegistrations(s, t) : null;
      if (t && !(t.reminders || []).some((r) => r.text === 'Faux Paw') && regs?.alignments.has('good')) {
        candidateTarget = t;
      }
    } else if (pickedSeatIndices.length === 1 && pickedSeatIndices[0] !== actor.seatIndex) {
      candidateTarget = s.seats[pickedSeatIndices[0]];
    }

    if (candidateTarget && canMayorBounce(s, candidateTarget, cause, false)) {
      if (slot === 'lycanthrope') {
        store.commit((d) => { d.nightState.demonNoKillTonight = true; });
      }
      openMayorBounceModal(candidateTarget, cause, actor.seatIndex, onDone);
      return;
    }
  }

  let killEvents = [];

  store.commit((d) => {
    const curStepIdx = d.nightState.stepIndex;
    const chooser = actor ? d.seats[actor.seatIndex] : null;
    const targets = pickedSeatIndices.map((idx) => d.seats[idx]).filter(Boolean);

    if (chooser && targets.length > 0 && !NIGHT_ACTION_SPEC[slot]?.reminderOnPick) {
      for (const t of targets) {
        const alerts = onPlayerTargeted(d, chooser, t, { isPlayerChoice: true });
        alerts.forEach((a) => showToast(a));
      }
    }

    if (slot === 'alchemist' && selectedCharId && chooser) {
      chooser.gainedAbilityIds = [selectedCharId];
      scheduleGainedAbilityStep(d, curStepIdx, selectedCharId, chooser.seatIndex);
      showToast(`Alchemist gained ${getCharDef(d.script, selectedCharId)?.name} (wake step added if applicable)!`);
    } else if (slot === 'philosopher' && selectedCharId && chooser && hasAbility(d, chooser, 'philosopher')) {
      chooser.gainedAbilityIds = [selectedCharId];
      recomputeAuras(d);
      scheduleGainedAbilityStep(d, curStepIdx, selectedCharId, chooser.seatIndex);
      showToast(`Philosopher gained ${getCharDef(d.script, selectedCharId)?.name}!`);
    } else if (slot === 'boffin' && selectedCharId && chooser && hasAbility(d, chooser, 'boffin')) {
      const demonSeat = d.seats.find((x) => isDemonSeat(d, x) && isActuallyAlive(x));
      if (!demonSeat) {
        showToast('No living Demon found for Boffin.');
      } else {
        const res = transferBoffinAbility(d, demonSeat, selectedCharId);
        if (!res.ok) showToast(res.error || 'Cannot grant that ability to Demon.');
        else {
          showToast(`Demon (${demonSeat.name}) gained ${getCharDef(d.script, selectedCharId)?.name}!`);
          if (selectedCharId === 'damsel') {
            showToast('Boffin/Damsel Jinx: Minions will learn Damsel is in play.');
          }
        }
      }
    } else if (slot === 'pixie' && targets[0] && selectedCharId && chooser) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => !(r.sourceChar === 'pixie' && r.text === 'Mad'));
      targets[0].reminders.push({ uid: `pix_${Date.now()}`, text: 'Mad', sourceChar: 'pixie', expires: 'permanent', color: '#3b82f6' });
      showToast(`Marked ${targets[0].name} Mad for Pixie.`);
    } else if (slot === 'sailor' && targets[0] && chooser) {
      for (const x of d.seats) {
        x.reminders = x.reminders.filter((r) => r.sourceChar !== 'sailor');
        x.droisonSources = x.droisonSources.filter((src) => src.sourceChar !== 'sailor');
      }
      if (hasAbility(d, chooser, 'sailor')) {
        const drunkSeat = opts.sailorDrunkSelf ? chooser : targets[0];
        drunkSeat.reminders.push({ uid: `slr_${Date.now()}`, text: 'Drunk', sourceChar: 'sailor', expires: 'dusk', color: '#eab308' });
        drunkSeat.droisonSources.push({ id: `slr_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'sailor', type: 'drunk', expires: 'dusk', endsOnSourceLoss: true });
        showToast(`${drunkSeat.name} is Sailor Drunk until dusk!`);
      } else {
        chooser.malfunctionedTonight = true;
      }
    } else if (slot === 'bureaucrat' && targets[0] && chooser && hasAbility(d, chooser, 'bureaucrat')) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'bureaucrat');
      targets[0].reminders.push({ uid: `bur_${Date.now()}`, text: '3 Votes', sourceChar: 'bureaucrat', expires: 'dusk', color: '#eab308' });
      showToast(`${targets[0].name} has 3 Votes tomorrow!`);
    } else if (slot === 'thief' && targets[0] && chooser && hasAbility(d, chooser, 'thief')) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'thief');
      targets[0].reminders.push({ uid: `thf_${Date.now()}`, text: 'Negative Vote', sourceChar: 'thief', expires: 'dusk', color: '#ef4444' });
      showToast(`${targets[0].name} has Negative Vote tomorrow!`);
    } else if (slot === 'fearmonger' && targets[0] && chooser && hasAbility(d, chooser, 'fearmonger')) {
      const prevTarget = d.seats.find((x) => x.reminders.some((r) => r.sourceChar === 'fearmonger' && r.text === 'Fear'));
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'fearmonger');
      targets[0].reminders.push({ uid: `fear_${Date.now()}`, text: 'Fear', sourceChar: 'fearmonger', expires: 'permanent', color: '#ef4444' });
      if (!prevTarget || prevTarget.seatIndex !== targets[0].seatIndex) {
        showToast('Fearmonger picked a new player — ANNOUNCE PUBLICLY AT DAWN!');
      }
    } else if (slot === 'ogre' && targets[0] && chooser) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'ogre');
      targets[0].reminders.push({ uid: `ogre_${Date.now()}`, text: 'Friend', sourceChar: 'ogre', expires: 'permanent', color: '#eab308' });
      const regs = getPossibleRegistrations(d, targets[0], 'ogre');
      const align = regs.alignments.has('evil') ? 'evil' : 'good';
      applyAlignmentChange(d, chooser, align, { sourceChar: 'ogre' });
      showToast(`Ogre silently set Friend (${targets[0].name}).`);
    } else if (slot === 'courtier' && selectedCharId && chooser && hasAbility(d, chooser, 'courtier') && !isOnceAbilitySpent(chooser, 'courtier')) {
      chooser.reminders.push({ uid: `ct_na_${Date.now()}`, text: 'No Ability', sourceChar: 'courtier', expires: 'permanent', color: '#3b82f6' });
      for (const x of d.seats) {
        if (x.trueCharacterId === selectedCharId) {
          x.droisonSources.push({ id: `ct_drk_${Date.now()}`, sourceSeatIndex: null, sourceChar: 'courtier', type: 'drunk', expires: 'permanent', daysRemaining: 3, endsOnSourceLoss: false });
          x.reminders.push({ uid: `ct_r_${Date.now()}`, text: 'Drunk 3', sourceChar: 'courtier', expires: 'permanent', daysRemaining: 3, color: '#eab308' });
          showToast(`${x.name} marked Courtier Drunk (3 days)!`);
        }
      }
    } else if (slot === 'professor' && targets[0] && chooser && !isOnceAbilitySpent(chooser, 'professor')) {
      chooser.reminders.push({ uid: `prof_na_${Date.now()}`, text: 'No Ability', sourceChar: 'professor', expires: 'permanent', color: '#3b82f6' });
      const regs = getPossibleRegistrations(d, targets[0]);
      if (hasAbility(d, chooser, 'professor') && regs.teams.has('townsfolk') && targets[0].isDead) {
        targets[0].isDead = false;
        targets[0].registersAsDead = false;
        targets[0].reminders = targets[0].reminders.filter((r) => r.text !== 'No Ability');
        targets[0].deathHistory.push(`Resurrected Night ${d.nightNumber} by Professor`);
        logTimeline(d, { seatIndex: targets[0].seatIndex, kind: 'resurrection', text: `${targets[0].name} was resurrected by Professor on Night ${d.nightNumber}.` });
        showToast(`${targets[0].name} resurrected!`);
      }
    } else if (slot === 'bonecollector' && targets[0] && chooser && hasAbility(d, chooser, 'bonecollector')) {
      if (isOnceAbilitySpent(chooser, 'bonecollector')) {
        showToast('Bone Collector already used their once-per-game ability.');
      } else {
        chooser.reminders.push({ uid: `bc_na_${Date.now()}`, text: 'No Ability', sourceChar: 'bonecollector', expires: 'permanent', color: '#eab308' });
        targets[0].reminders.push({ uid: `bc_ha_${Date.now()}`, text: 'Has Ability', sourceChar: 'bonecollector', expires: 'dusk', color: '#22c55e' });
        scheduleGainedAbilityStep(d, curStepIdx, targets[0].trueCharacterId, targets[0].seatIndex);
        showToast(`${targets[0].name} regained their ability until dusk!`);
      }
    } else if (slot === 'barista' && targets[0] && chooser) {
      const mode2 = (selectedInfoVal || '').includes('2');
      targets[0].reminders.push({ uid: `bar_${Date.now()}`, text: mode2 ? 'Acts Twice' : 'Sober & Healthy', sourceChar: 'barista', expires: 'dusk', color: '#22c55e' });
      showToast(`${targets[0].name} received Barista ${mode2 ? 'Acts Twice' : 'Sober & Healthy'}!`);
    } else if (slot === 'barber' && targets.length === 2) {
      const [a, b] = targets;
      const aRole = a.trueCharacterId;
      const bRole = b.trueCharacterId;
      const resA = applyCharacterChange(d, a, bRole, { sourceChar: 'barber' });
      const resB = applyCharacterChange(d, b, aRole, { sourceChar: 'barber' });
      if (resA.ok && !resA.silentConversion) {
        insertFollowUpSubstep(d, curStepIdx, {
          type: 'followup', slotId: 'barber_w1', seatIndex: a.seatIndex,
          title: `Wake ${a.name} (Barber Swap -> ${getCharDef(d.script, bRole)?.name})`,
          reminderText: `Inform ${a.name} of their new role.`,
          nightcardPayload: { title: 'YOU ARE', charId: bRole, alignment: a.alignment, subtitle: getCharDef(d.script, bRole)?.name, abilityText: getCharDef(d.script, bRole)?.ability }
        });
      }
      if (resB.ok && !resB.silentConversion) {
        insertFollowUpSubstep(d, curStepIdx, {
          type: 'followup', slotId: 'barber_w2', seatIndex: b.seatIndex,
          title: `Wake ${b.name} (Barber Swap -> ${getCharDef(d.script, aRole)?.name})`,
          reminderText: `Inform ${b.name} of their new role.`,
          nightcardPayload: { title: 'YOU ARE', charId: aRole, alignment: b.alignment, subtitle: getCharDef(d.script, aRole)?.name, abilityText: getCharDef(d.script, aRole)?.ability }
        });
      }
    } else if (slot === 'cacklejack' && targets[0] && selectedCharId) {
      const res = applyCharacterChange(d, targets[0], selectedCharId, { sourceChar: 'cacklejack' });
      if (res.ok && !res.silentConversion) {
        const cDef = getCharDef(d.script, selectedCharId);
        insertFollowUpSubstep(d, curStepIdx, {
          type: 'followup', slotId: 'cack_w', seatIndex: targets[0].seatIndex,
          title: `Wake ${targets[0].name} (Cacklejack -> ${cDef?.name})`,
          reminderText: `Inform ${targets[0].name} of their new character.`,
          nightcardPayload: { title: 'YOU ARE', charId: selectedCharId, alignment: targets[0].alignment, subtitle: cDef?.name, abilityText: cDef?.ability }
        });
      }
    } else if (slot === 'summoner' && targets[0] && selectedCharId && chooser && (hasAbility(d, chooser, 'summoner') || (chooser.trueCharacterId === 'alchemist' && hasAbility(d, chooser, 'alchemist')))) {
      d.nightState.summonerSummoned = true;
      const wasDead = targets[0].isDead;
      applyAlignmentChange(d, targets[0], 'evil', { sourceChar: 'summoner' });
      applyCharacterChange(d, targets[0], selectedCharId, { sourceChar: 'summoner' });
      if (selectedCharId === 'zombuul' && wasDead && hasJinx(d, 'summoner', 'zombuul')) {
        targets[0].isDead = false;
        targets[0].registersAsDead = true;
      }
      if (selectedCharId === 'legion' && hasJinx(d, 'summoner', 'legion')) {
        for (const ev of d.seats) {
          if (ev.alignment === 'evil') applyCharacterChange(d, ev, 'legion', { sourceChar: 'summoner' });
        }
      }
      const dDef = getCharDef(d.script, selectedCharId);
      insertFollowUpSubstep(d, curStepIdx, {
        type: 'followup', slotId: 'sum_w', seatIndex: targets[0].seatIndex,
        title: `Wake ${targets[0].name} (Summoned Evil ${dDef?.name})`,
        reminderText: `Inform ${targets[0].name} they are now the Evil ${dDef?.name}.${selectedCharId === 'lordoftyphon' ? ' (Remember Lord of Typhon neighbor Minion jinx!)' : ''}`,
        nightcardPayload: { title: 'YOU ARE', charId: selectedCharId, alignment: 'evil', subtitle: `Evil ${dDef?.name}`, abilityText: dDef?.ability }
      });
    } else if (slot === 'organgrinder' && chooser && selectedInfoVal) {
      chooser.organGrinderDrunkTonight = selectedInfoVal.toLowerCase().includes('drunk');
    } else if (slot === 'poisoner' && targets[0]) {
      for (const x of d.seats) x.droisonSources = x.droisonSources.filter((src) => src.sourceChar !== 'poisoner');
      if (chooser && hasAbility(d, chooser, 'poisoner')) {
        targets[0].droisonSources.push({ id: `pois_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'poisoner', type: 'poison', expires: 'next_night', endsOnSourceLoss: true });
        showToast(`${targets[0].name} marked Poisoned!`);
      } else if (chooser) {
        chooser.malfunctionedTonight = true;
      }
    } else if (slot === 'preacher' && targets[0] && chooser && hasAbility(d, chooser, 'preacher')) {
      const def = getCharDef(d.script, targets[0].trueCharacterId);
      if (def?.team === 'minion' && !isUnawareEvil(targets[0])) {
        targets[0].reminders.push({ uid: `pre_${Date.now()}`, text: 'At A Sermon', sourceChar: 'preacher', expires: 'permanent', color: '#3b82f6' });
        insertFollowUpSubstep(d, curStepIdx, {
          type: 'followup',
          slotId: 'preacher_wake',
          seatIndex: targets[0].seatIndex,
          title: `Wake ${targets[0].name} (Preacher Sermon)`,
          reminderText: `Inform ${targets[0].name} that the Preacher chose them (they have no ability).`,
          stripRoleForTor: false,
          nightcardPayload: { title: 'THIS CHARACTER SELECTED YOU', charId: 'preacher', subtitle: 'The Preacher chose you!' }
        });
        showToast(`Preacher silenced ${targets[0].name} — follow-up wake added!`);
      }
    } else if (slot === 'nightwatchman' && targets[0] && chooser && hasAbility(d, chooser, 'nightwatchman')) {
      chooser.reminders.push({ uid: `nw_${Date.now()}`, text: 'No Ability', sourceChar: 'nightwatchman', expires: 'permanent', color: '#3b82f6' });
      insertFollowUpSubstep(d, curStepIdx, {
        type: 'followup',
        slotId: 'nw_wake',
        seatIndex: targets[0].seatIndex,
        title: `Wake ${targets[0].name} (Nightwatchman)`,
        reminderText: `Tell ${targets[0].name} that ${chooser.name} is the Nightwatchman.`,
        nightcardPayload: { title: 'THIS PLAYER IS THE NIGHTWATCHMAN', charId: 'nightwatchman', subtitle: chooser.name }
      });
    } else if (slot === 'cerenovus' && targets[0] && selectedCharId && chooser && hasAbility(d, chooser, 'cerenovus')) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'cerenovus');
      targets[0].reminders.push({ uid: `cera_${Date.now()}`, text: 'Mad', sourceChar: 'cerenovus', expires: 'dusk', color: '#ef4444' });
      const roleName = getCharDef(d.script, selectedCharId)?.name || selectedCharId;
      insertFollowUpSubstep(d, curStepIdx, {
        type: 'followup',
        slotId: 'cera_wake',
        seatIndex: targets[0].seatIndex,
        title: `Wake ${targets[0].name} (Cerenovus Mad)`,
        reminderText: `${targets[0].name} is mad they are ${roleName} tomorrow.`,
        nightcardPayload: { title: 'YOU ARE MAD THAT YOU ARE', charId: selectedCharId, subtitle: roleName }
      });
    } else if (slot === 'harpy' && targets.length === 2 && chooser && hasAbility(d, chooser, 'harpy')) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'harpy');
      targets[0].reminders.push({ uid: `hp1_${Date.now()}`, text: 'Mad', sourceChar: 'harpy', expires: 'dusk', color: '#ef4444' });
      targets[1].reminders.push({ uid: `hp2_${Date.now()}`, text: '2nd', sourceChar: 'harpy', expires: 'dusk', color: '#ef4444' });
      insertFollowUpSubstep(d, curStepIdx, {
        type: 'followup',
        slotId: 'harpy_wake',
        seatIndex: targets[0].seatIndex,
        title: `Wake ${targets[0].name} (Harpy Mad)`,
        reminderText: `${targets[0].name} is mad that ${targets[1].name} is Evil.`,
        nightcardPayload: { title: 'THIS CHARACTER SELECTED YOU', charId: 'harpy', subtitle: `Be mad that ${targets[1].name} is EVIL` }
      });
    } else if (slot === 'widow' && targets[0] && chooser && hasAbility(d, chooser, 'widow')) {
      targets[0].droisonSources.push({ id: `wid_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'widow', type: 'poison', expires: 'permanent', endsOnSourceLoss: true });
      targets[0].reminders.push({ uid: `widr_${Date.now()}`, text: 'Poisoned', sourceChar: 'widow', expires: 'permanent', color: '#ef4444' });
      insertFollowUpSubstep(d, curStepIdx, {
        type: 'followup',
        slotId: 'widow_knows',
        title: 'Wake 1 Good Player (Widow Knows)',
        reminderText: 'Wake 1 Good player and show them Widow is in play.',
        nightcardPayload: { title: 'THESE CHARACTERS ARE IN PLAY', charId: 'widow', subtitle: 'Widow' }
      });
    } else if (['knight', 'noble', 'steward', 'bountyhunter', 'grandmother', 'balloonist'].includes(slot)) {
      const remName = NIGHT_ACTION_SPEC[slot].reminderOnPick;
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => !(r.sourceChar === slot && r.text === remName));
      targets.forEach((t) => {
        t.reminders.push({ uid: `${slot}_${t.seatIndex}_${Date.now()}`, text: remName, sourceChar: slot, expires: 'permanent', color: '#3b82f6' });
      });
      if (slot === 'balloonist' && targets[0] && chooser) {
        chooser.balloonistLastType = getCharDef(d.script, targets[0].trueCharacterId)?.team || null;
      }
      showToast(`Placed ${remName} reminder(s)!`);
    } else if (slot === 'pukka' && targets[0] && chooser && hasAbility(d, chooser, 'pukka')) {
      targets[0].droisonSources.push({ id: `pukka_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'pukka', type: 'poison', expires: 'permanent', endsOnSourceLoss: true });
      targets[0].reminders.push({ uid: `puk_${Date.now()}`, text: 'Poisoned', sourceChar: 'pukka', expires: 'permanent', color: '#ef4444' });
      d.nightState.pukkaPreviousTargetSeat = targets[0].seatIndex;
    } else if (slot === 'monk' && targets[0] && chooser && hasAbility(d, chooser, 'monk')) {
      targets[0].reminders.push({ uid: `monk_${Date.now()}`, text: 'Safe', sourceChar: 'monk', expires: 'dawn', color: '#3b82f6' });
    } else if (slot === 'innkeeper' && targets.length === 2 && chooser && hasAbility(d, chooser, 'innkeeper')) {
      const dPos = opts.innkeeperDrunkPos === 1 ? 1 : 0;
      const drunkTarget = targets[dPos];
      targets.forEach((t) => t.reminders.push({ uid: `inn_${t.seatIndex}_${Date.now()}`, text: 'Protected', sourceChar: 'innkeeper', expires: 'dawn', color: '#3b82f6' }));
      drunkTarget.reminders.push({ uid: `innd_r_${Date.now()}`, text: 'Drunk', sourceChar: 'innkeeper', expires: 'dusk', color: '#eab308' });
      drunkTarget.droisonSources.push({ id: `innd_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'innkeeper', type: 'drunk', expires: 'dusk', endsOnSourceLoss: true });
      showToast(`Both protected; ${drunkTarget.name} marked Drunk until dusk.`);
    } else if (slot === 'witch' && targets[0] && chooser && hasAbility(d, chooser, 'witch')) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => !(r.sourceChar === 'witch' && r.text === 'Cursed'));
      targets[0].reminders.push({ uid: `witch_${Date.now()}`, text: 'Cursed', sourceChar: 'witch', expires: 'next_night', color: '#ef4444' });
    } else if (slot === 'devilsadvocate' && targets[0] && chooser && hasAbility(d, chooser, 'devilsadvocate')) {
      chooser.lastNightChoice = targets[0].seatIndex;
      targets[0].reminders.push({ uid: `da_${Date.now()}`, text: 'Survives Execution', sourceChar: 'devilsadvocate', expires: 'dusk', color: '#ef4444' });
    } else if (slot === 'exorcist' && targets[0] && chooser) {
      chooser.lastNightChoice = targets[0].seatIndex;
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'exorcist');
      targets[0].reminders.push({ uid: `exo_${Date.now()}`, text: 'Chosen', sourceChar: 'exorcist', expires: 'next_night', color: '#3b82f6' });
      if (hasAbility(d, chooser, 'exorcist') && isDemonSeat(d, targets[0])) {
        d.nightState.demonNoKillTonight = true;
        for (let qi = d.nightState.queue.length - 1; qi > curStepIdx; qi--) {
          const qStep = d.nightState.queue[qi];
          if (qStep.type === 'wake' && !qStep.isSimulated && qStep.seatIndex === targets[0].seatIndex &&
              getCharDef(d.script, qStep.slotId)?.team === 'demon') {
            if (qStep.slotId === 'pukka' && d.nightState.pukkaPreviousTargetSeat != null) {
              const res = resolvePukkaDelayedKill(d, targets[0]);
              killEvents.push(...res.events);
            }
            d.nightState.queue.splice(qi, 1);
          }
        }
        insertFollowUpSubstep(d, curStepIdx, {
          type: 'followup',
          slotId: 'exorcist_wake',
          seatIndex: targets[0].seatIndex,
          title: `Exorcist Selected Demon (${targets[0].name})`,
          reminderText: 'Demon learns Exorcist and does not wake to attack tonight.',
          nightcardPayload: { title: 'THIS CHARACTER SELECTED YOU', charId: 'exorcist', subtitle: chooser.name }
        });
      }
    } else if (slot === 'butler' && targets[0] && chooser) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Master');
      targets[0].reminders.push({ uid: `but_${Date.now()}`, text: 'Master', sourceChar: 'butler', expires: 'next_night', color: '#3b82f6' });
    } else if (slot === 'acrobat' && targets[0] && chooser) {
      if (hasAbility(d, chooser, 'acrobat')) {
        d.nightState.acrobatWatches.push({
          acrobatSeatIndex: chooser.seatIndex,
          targetSeatIndex: targets[0].seatIndex,
          triggered: isDroisoned(d, targets[0]) || targets[0].trueCharacterId === 'drunk'
        });
      }
    } else if (slot === 'lycanthrope' && targets[0] && chooser) {
      if (!hasAbility(d, chooser, 'lycanthrope')) {
        chooser.malfunctionedTonight = true;
        showToast('Lycanthrope is droisoned — no kill occurs.');
      } else {
        const isFauxPaw = (targets[0].reminders || []).some((r) => r.text === 'Faux Paw');
        const regs = getPossibleRegistrations(d, targets[0]);
        if (!isFauxPaw && regs.alignments.has('good')) {
          const k = attemptKill(d, targets[0], { cause: 'lycanthrope', sourceSeat: chooser });
          killEvents.push(...k.events);
          if (k.died) {
            d.nightState.demonNoKillTonight = true;
            showToast(`Lycanthrope killed ${targets[0].name} — Demon does not kill tonight!`);
          }
        } else {
          showToast(`${targets[0].name} registered as Evil — no one dies!`);
        }
      }
    } else if (slot === 'ojo' && selectedCharId && chooser) {
      if (!hasAbility(d, chooser, 'ojo')) {
        chooser.malfunctionedTonight = true;
        showToast('Ojo is droisoned — no kill occurs.');
      } else if (d.nightState.demonNoKillTonight || isPrincessBlockingDemonKill(d)) {
        showToast('Demon kill blocked (Princess/Lycanthrope).');
      } else {
        const matchingHolders = d.seats.filter((x) => x.trueCharacterId === selectedCharId);
        const killList = matchingHolders.length > 0 ? matchingHolders : (targets[0] ? [targets[0]] : []);
        for (const victim of killList) {
          const k = attemptKill(d, victim, { cause: 'ojo', sourceSeat: chooser });
          killEvents.push(...k.events);
        }
      }
    } else if (slot === 'pithag' && targets[0] && selectedCharId && chooser && hasAbility(d, chooser, 'pithag')) {
      const alreadyInPlay = d.seats.some((x) => x.trueCharacterId === selectedCharId);
      if (alreadyInPlay && selectedCharId !== 'villageidiot') {
        showToast('Character already in play — Pit-Hag makes no change.');
      } else {
        const res = applyCharacterChange(d, targets[0], selectedCharId, { sourceChar: 'pithag' });
        if (!res.ok) showToast(res.error);
        else {
          const newDef = getCharDef(d.script, selectedCharId);
          showToast(`${targets[0].name} became ${newDef?.name}!`);
          if (newDef?.team === 'demon') d.nightState.arbitraryDeathsTonight = true;
          if (!res.silentConversion) {
            insertFollowUpSubstep(d, curStepIdx, {
              type: 'followup',
              slotId: 'pithag_wake',
              seatIndex: targets[0].seatIndex,
              title: `Wake ${targets[0].name} (New Role: ${newDef?.name})`,
              reminderText: `Inform ${targets[0].name} of their new character.`,
              nightcardPayload: { title: 'YOU ARE', charId: selectedCharId, alignment: targets[0].alignment, subtitle: `${targets[0].alignment.toUpperCase()} ${newDef?.name}`, abilityText: newDef?.ability || '' }
            });
          }
        }
      }
    } else if (slot === 'huntsman' && targets[0] && chooser && hasAbility(d, chooser, 'huntsman') && !isOnceAbilitySpent(chooser, 'huntsman')) {
      chooser.reminders.push({ uid: `hunts_${Date.now()}`, text: 'No Ability', sourceChar: 'huntsman', expires: 'permanent', color: '#3b82f6' });
      if (targets[0].trueCharacterId === 'damsel') {
        const replacement = d.script.charIds.find((id) => getCharDef(d.script, id)?.team === 'townsfolk' && !d.seats.some((x) => x.trueCharacterId === id));
        if (replacement) {
          applyCharacterChange(d, targets[0], replacement, { sourceChar: 'huntsman' });
          const rDef = getCharDef(d.script, replacement);
          insertFollowUpSubstep(d, curStepIdx, {
            type: 'followup',
            slotId: 'huntsman_wake',
            seatIndex: targets[0].seatIndex,
            title: `Wake ${targets[0].name} (Damsel -> ${rDef?.name})`,
            reminderText: 'Show Damsel their new Townsfolk character.',
            nightcardPayload: { title: 'YOU ARE', charId: replacement, alignment: 'good', subtitle: rDef?.name, abilityText: rDef?.ability || '' }
          });
        }
      }
    } else if (slot === 'snakecharmer' && targets[0] && chooser && hasAbility(d, chooser, 'snakecharmer')) {
      if (isDemonSeat(d, targets[0])) {
        const demonId = targets[0].trueCharacterId;
        applyAlignmentChange(d, chooser, 'evil', { sourceChar: 'snakecharmer' });
        applyCharacterChange(d, chooser, demonId, { sourceChar: 'snakecharmer' });
        applyAlignmentChange(d, targets[0], 'good', { sourceChar: 'snakecharmer' });
        applyCharacterChange(d, targets[0], 'snakecharmer', { sourceChar: 'snakecharmer' });
        targets[0].droisonSources.push({ id: `sc_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'snakecharmer', type: 'poison', expires: 'permanent', endsOnSourceLoss: true });
        insertFollowUpSubstep(d, curStepIdx, {
          type: 'followup',
          slotId: 'sc_wake',
          seatIndex: targets[0].seatIndex,
          title: `Wake ${targets[0].name} (Old Demon -> Snake Charmer)`,
          reminderText: 'Tell old Demon they are now Good Snake Charmer (Poisoned).',
          nightcardPayload: { title: 'YOU ARE', charId: 'snakecharmer', alignment: 'good', subtitle: 'Good Snake Charmer', abilityText: getCharDef(d.script, 'snakecharmer')?.ability }
        });
      }
    } else if (slot === 'assassin' && targets[0] && chooser && hasAbility(d, chooser, 'assassin') && !isOnceAbilitySpent(chooser, 'assassin')) {
      const k = attemptKill(d, targets[0], { cause: 'assassin', sourceSeat: chooser, piercesProtection: true });
      killEvents.push(...k.events);
      chooser.reminders.push({ uid: `assn_${Date.now()}`, text: 'No Ability', sourceChar: 'assassin', expires: 'permanent', color: '#ef4444' });
    } else if (['imp', 'zombuul', 'shabaloth', 'po', 'fanggu', 'nodashii', 'vortox', 'lordoftyphon', 'vigormortis', 'kazali'].includes(slot)) {
      if (chooser && !hasAbility(d, chooser, slot)) {
        chooser.malfunctionedTonight = true;
        showToast('Demon is drunk/poisoned — no kill occurs.');
      } else if (d.nightState.demonNoKillTonight || isPrincessBlockingDemonKill(d)) {
        showToast('Demon kill blocked (Princess/Lycanthrope).');
      } else {
        if (slot === 'po') {
          if (targets.length === 0) {
            d.nightState.poCharged = true;
            if (chooser && !chooser.reminders.some((r) => r.text === '3 Attacks')) {
              chooser.reminders.push({ uid: `po_3_${Date.now()}`, text: '3 Attacks', sourceChar: 'po', expires: 'permanent', color: '#ef4444' });
            }
            showToast('Po chose no one — charged for 3 attacks next night!');
          } else {
            d.nightState.poCharged = false;
            if (chooser) chooser.reminders = chooser.reminders.filter((r) => r.text !== '3 Attacks');
          }
        }
        if (slot === 'shabaloth') {
          d.nightState.shabalothLastNightKills = targets.map((t) => t.seatIndex);
        }
        for (const t of targets) {
          if (slot === 'imp' && t.seatIndex === chooser?.seatIndex) {
            const k = attemptKill(d, chooser, { cause: 'demon', sourceSeat: chooser });
            killEvents.push(...k.events);
            if (k.died && !k.events.some((e) => e.type === 'SCARLET_WOMAN_PROMOTED')) {
              const minion = d.seats.find((m) => m.seatIndex !== chooser.seatIndex && isActuallyAlive(m) && getCharDef(d.script, m.trueCharacterId)?.team === 'minion');
              if (minion) {
                minion.trueCharacterId = 'imp';
                minion.perceivedCharacterId = 'imp';
                insertFollowUpSubstep(d, curStepIdx, {
                  type: 'followup',
                  slotId: 'imp_pass',
                  seatIndex: minion.seatIndex,
                  title: `Wake ${minion.name} (New Imp!)`,
                  reminderText: 'Imp starpassed — tell Minion they are the new Imp.',
                  nightcardPayload: { title: 'YOU ARE', charId: 'imp', alignment: 'evil', subtitle: 'Evil Imp', abilityText: getCharDef(d.script, 'imp')?.ability }
                });
              }
            }
          } else if (slot === 'fanggu' && getCharDef(d.script, t.trueCharacterId)?.team === 'outsider' && !(chooser?.reminders || []).some((r) => r.text === 'Once')) {
            if (chooser) chooser.reminders.push({ uid: 'fg_once', text: 'Once', sourceChar: 'fanggu', expires: 'permanent', color: '#ef4444' });
            const k = attemptKill(d, chooser, { cause: 'demon', sourceSeat: chooser });
            killEvents.push(...k.events);
            applyAlignmentChange(d, t, 'evil', { sourceChar: 'fanggu' });
            applyCharacterChange(d, t, 'fanggu', { sourceChar: 'fanggu' });
            insertFollowUpSubstep(d, curStepIdx, {
              type: 'followup',
              slotId: 'fg_jump',
              seatIndex: t.seatIndex,
              title: `Wake ${t.name} (Fang Gu Jump!)`,
              reminderText: 'Tell Outsider they are now the Evil Fang Gu.',
              nightcardPayload: { title: 'YOU ARE', charId: 'fanggu', alignment: 'evil', subtitle: 'Evil Fang Gu', abilityText: getCharDef(d.script, 'fanggu')?.ability }
            });
          } else {
            const k = attemptKill(d, t, { cause: 'demon', sourceSeat: chooser });
            killEvents.push(...k.events);
          }
        }
      }
    }
    recomputeAuras(d);
  });

  if (!surfaceKillOutcomes(killEvents)) {
    onDone();
  }
}

function openFakeGrimEditorModal() {
  const s = store.state;
  if (!s.spyFakeGrim) {
    store.commit((d) => { d.spyFakeGrim = JSON.parse(JSON.stringify(d.seats)); });
  }
  const draw = () => {
    const fake = store.state.spyFakeGrim || [];
    openModal({
      title: 'Edit Spy / Widow Fake Grimoire',
      bodyHtml: `
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
          <small class="muted">Saved for future nights while droisoned.</small>
          <button id="fg-reset" class="btn btn-sm btn-ghost">Reset to Real Grim</button>
        </div>
        <div style="max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;">
          ${fake.map((seat, idx) => `
            <div style="display:flex;gap:6px;align-items:center;">
              <strong style="width:95px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(seat.name)}</strong>
              <select data-fg-role="${idx}" style="flex:1;min-height:32px;padding:2px 6px;">
                ${store.state.script.charIds.map((id) => `<option value="${id}" ${seat.trueCharacterId === id ? 'selected' : ''}>${escapeHtml(getCharDef(store.state.script, id)?.name || id)}</option>`).join('')}
              </select>
              <button class="btn btn-sm ${seat.alignment === 'good' ? 'btn-good' : 'btn-evil'}" data-fg-al="${idx}">${seat.alignment}</button>
              <button class="btn btn-sm ${seat.isDead ? 'btn-evil' : 'btn-ghost'}" data-fg-dead="${idx}">${seat.isDead ? 'Dead' : 'Alive'}</button>
            </div>
          `).join('')}
        </div>
      `,
      footerHtml: `<button id="fg-done" class="btn btn-primary">Save Fake Grim</button>`,
      onMount: (m) => {
        m.querySelector('#fg-reset').onclick = () => {
          store.commit((d) => { d.spyFakeGrim = JSON.parse(JSON.stringify(d.seats)); });
          draw();
        };
        m.querySelectorAll('[data-fg-role]').forEach((sel) => {
          sel.onchange = () => {
            store.commit((d) => { d.spyFakeGrim[Number(sel.dataset.fgRole)].trueCharacterId = sel.value; });
          };
        });
        m.querySelectorAll('[data-fg-al]').forEach((b) => {
          b.onclick = () => {
            store.commit((d) => {
              const target = d.spyFakeGrim[Number(b.dataset.fgAl)];
              target.alignment = target.alignment === 'good' ? 'evil' : 'good';
            });
            draw();
          };
        });
        m.querySelectorAll('[data-fg-dead]').forEach((b) => {
          b.onclick = () => {
            store.commit((d) => {
              const target = d.spyFakeGrim[Number(b.dataset.fgDead)];
              target.isDead = !target.isDead;
            });
            draw();
          };
        });
        m.querySelector('#fg-done').onclick = closeModal;
      }
    });
  };
  draw();
}

function openCustomNightcardModal() {
  openModal({
    title: 'Custom Nightcard',
    bodyHtml: `
      <input id="cnc-title" placeholder="Header (e.g. AMNESIAC / WIZARD)" style="width:100%;margin-bottom:8px;" />
      <textarea id="cnc-body" rows="4" placeholder="Message to display to the player..." style="width:100%;"></textarea>
    `,
    footerHtml: `<button id="cnc-show" class="btn btn-primary">Show Nightcard</button>`,
    onMount: (m) => {
      m.querySelector('#cnc-show').onclick = () => {
        const title = m.querySelector('#cnc-title').value.trim() || 'STORYTELLER';
        const subtitle = m.querySelector('#cnc-body').value.trim() || '';
        closeModal();
        showNightcardOverlay([{ title, subtitle }], { stripRoleForTor: false });
      };
    }
  });
}

export function showNightcardOverlay(pages = [], { stripRoleForTor = false } = {}, onDone = null) {
  let pageIdx = 0;
  store.setPlayerFacingLocked(true);

  const overlay = document.createElement('div');
  overlay.className = 'nightcard-screen';
  document.body.appendChild(overlay);

  const renderPage = () => {
    const p = pages[pageIdx] || {};
    const state = store.state;
    const charIds = p.charIds || (p.charId ? [p.charId] : []);
    const isFinalPage = pageIdx === pages.length - 1;

    overlay.innerHTML = `
      <div class="nightcard-pager-dots">
        ${pages.length > 1 ? `<span>Page ${pageIdx + 1} / ${pages.length}</span>` : '<span></span>'}
      </div>
      <div class="nightcard-content">
        ${pages.length > 1 ? `<div class="nightcard-tap-left"></div><div class="nightcard-tap-right"></div>` : ''}
        ${p.grimSeats ? `<div class="grim-nightcard-stage" id="nc-grim-stage"></div>` : `
          ${!stripRoleForTor ? `<div class="nightcard-big-text">${escapeHtml(p.title || '')}</div>` : ''}
          ${(!stripRoleForTor && charIds.length > 0) ? `<div class="nightcard-icons-row" id="nc-icons"></div>` : ''}
          ${p.subtitle ? `<div class="nightcard-big-text" style="font-size:clamp(22px,4.5vw,38px);color:#e2e8f0;">${escapeHtml(p.subtitle)}</div>` : ''}
          ${p.abilityText ? `<div class="nightcard-ability-desc">${escapeHtml(p.abilityText)}</div>` : ''}
        `}
      </div>
      ${isFinalPage ? `
        <div id="nc-slider" class="slide-track">
          <span>slide to hide</span>
          <div class="slide-thumb">»</div>
        </div>
      ` : `
        <div class="muted" style="font-size:12px;padding:8px;">Tap right side for next page (${pageIdx + 1}/${pages.length}) →</div>
      `}
    `;

    const grimStage = overlay.querySelector('#nc-grim-stage');
    if (grimStage && p.grimSeats) {
      for (const seat of p.grimSeats) {
        const def = getCharDef(state.script, seat.trueCharacterId);
        const token = document.createElement('div');
        token.className = 'grim-nightcard-token';
        token.style.left = `${seat.x}%`;
        token.style.top = `${seat.y}%`;

        const deadApparent = seat.isDead || seat.registersAsDead;
        const disc = document.createElement('div');
        disc.className = `token-disc align-${seat.alignment} ${deadApparent ? 'dead-apparent' : ''}`;

        const iconImg = document.createElement('img');
        iconImg.className = 'token-icon';
        bindIconImg(iconImg, def, seat.alignment);
        disc.appendChild(iconImg);

        if (deadApparent) {
          const shroud = document.createElement('div');
          shroud.className = 'token-shroud';
          shroud.innerHTML = GENERIC_SVGS.shroud;
          disc.appendChild(shroud);
          if (seat.hasGhostVote) {
            const gv = document.createElement('div');
            gv.className = 'token-ghost-vote';
            gv.innerHTML = GENERIC_SVGS.ghostVote;
            disc.appendChild(gv);
          }
        }

        const nEl = document.createElement('div');
        nEl.className = 'token-name';
        nEl.textContent = seat.name;

        const rEl = document.createElement('div');
        rEl.className = 'token-role-label';
        rEl.textContent = def?.name || '?';

        token.appendChild(disc);
        token.appendChild(nEl);
        token.appendChild(rEl);

        if ((seat.reminders || []).length > 0) {
          const remRow = document.createElement('div');
          remRow.style.cssText = 'display:flex;gap:2px;margin-top:1px;';
          for (const r of seat.reminders.slice(0, 3)) {
            const chip = document.createElement('div');
            chip.className = 'reminder-chip';
            chip.style.cssText = `width:16px;height:16px;font-size:8px;border-color:${r.color || '#eab308'};`;
            chip.innerHTML = r.iconType
              ? renderCustomIconHtml(r.iconType, r.iconValue, state.script.customChars)
              : escapeHtml(r.text.slice(0, 2));
            remRow.appendChild(chip);
          }
          token.appendChild(remRow);
        }

        grimStage.appendChild(token);
      }
    }

    const iconRow = overlay.querySelector('#nc-icons');
    if (iconRow) {
      for (const cid of charIds) {
        const def = getCharDef(state.script, cid);
        const img = document.createElement('img');
        if (def) bindIconImg(img, def, p.alignment || null);
        else img.src = createFallbackBadgeDataUrl(cid);
        iconRow.appendChild(img);
      }
    }

    overlay.querySelector('.nightcard-tap-left')?.addEventListener('click', () => {
      if (pageIdx > 0) {
        pageIdx--;
        renderPage();
      }
    });
    overlay.querySelector('.nightcard-tap-right')?.addEventListener('click', () => {
      if (pageIdx < pages.length - 1) {
        pageIdx++;
        renderPage();
      }
    });

    if (isFinalPage) {
      attachSlideHandler(overlay.querySelector('#nc-slider'), () => {
        overlay.remove();
        store.setPlayerFacingLocked(false);
        if (onDone) onDone();
      });
    }
  };

  renderPage();
}

export function generateDailyChecklist(state) {
  const customKeep = (state.dayState.checklist || []).filter((c) => c.isCustom && !c.text.startsWith('[Prep ')).map((c) => ({ ...c, done: false }));
  const autoItems = [];

  for (const seat of state.seats) {
    if (seat.alignment === 'evil' && !isUnawareEvil(seat)) {
      autoItems.push({ id: `chk_bluff_${seat.seatIndex}`, text: `Listen to ${seat.name} for their bluff`, done: false, isCustom: false });
    }
    if ((seat.reminders || []).some((r) => r.text === 'Mad')) {
      autoItems.push({ id: `chk_mad_${seat.seatIndex}`, text: `Check ${seat.name}'s madness`, done: false, isCustom: false });
    }
    if (seat.trueCharacterId === 'mutant' && isActuallyAlive(seat)) {
      autoItems.push({ id: `chk_mut_${seat.seatIndex}`, text: `Watch ${seat.name} for Outsider madness`, done: false, isCustom: false });
    }
    if (seat.trueCharacterId === 'damsel' && isActuallyAlive(seat)) {
      autoItems.push({ id: `chk_dam_${seat.seatIndex}`, text: `Watch for Minion Damsel guesses on ${seat.name}`, done: false, isCustom: false });
    }
  }
  return [...autoItems, ...customKeep];
}