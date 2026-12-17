import { store } from '../state.js';
import { getCharDef } from '../scriptLoader.js';
import { ALL_CHARACTER_LIST } from '../data/characters.js';
import { bindIconImg, createFallbackBadgeDataUrl, GENERIC_SVGS, renderCustomIconHtml } from '../icons.js';
import { wakeLock } from '../hardware.js';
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
  isLoricActive,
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
  if (pickCharMode === 'good') return baseList.filter((c) => c.team === 'townsfolk' || c.team === 'outsider');
  if (pickCharMode === 'evil') return baseList.filter((c) => c.team === 'minion' || c.team === 'demon');
  if (pickCharMode === 'cerenovus_list') {
    return baseList.filter((c) => c.team === 'townsfolk' || c.team === 'outsider' || c.id === 'goblin');
  }
  return baseList;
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
    } else if (step.type === 'st_decision') {
      const target = state.seats[step.seatIndex];
      mainHtml = `
        <div class="card" style="background:#0a0d16;border-color:#a855f7;">
          <span class="pill pill-accent">Storyteller Decision (Does Not Wake)</span>
          <h2 style="margin:6px 0;">${escapeHtml(step.title)}</h2>
          <p class="muted">${escapeHtml(step.reminderText)}</p>
          <div style="display:flex;gap:10px;margin-top:10px;">
            <button id="n-kill-tinker" class="btn btn-evil btn-lg">☠ Kill ${escapeHtml(target?.name)} Tonight</button>
            <button id="n-next" class="btn btn-green btn-lg">Keep Alive / Next →</button>
          </div>
        </div>
      `;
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
      mainHtml = `
        <div class="card" style="background:#0a0d16;">
          <h2 style="margin:0 0 6px 0;">${escapeHtml(step.title)}</h2>
          <p>Resolve Dawn: expire night protections, check Acrobat watches, and wake the town.</p>
          <div class="banner ${deadTonightNames.length ? 'banner-evil' : 'banner-good'}">
            ${deadTonightNames.length ? `Died Tonight: <strong>${escapeHtml(deadTonightNames.join(', '))}</strong>` : 'No one died tonight.'}
          </div>
          <button id="n-finish-dawn" class="btn btn-green btn-lg" style="margin-top:12px;">☀️ End Night &amp; Begin Day ${state.dayNumber + 1}</button>
        </div>
      `;
    } else if (step.type === 'minioninfo') {
      const evils = getEligibleEvilRecipients(state);
      const minions = evils.filter((x) => getCharDef(state.script, x.trueCharacterId)?.team === 'minion');
      const demon = state.seats.find((x) => isDemonSeat(state, x));
      const magician = state.seats.find((x) => x.trueCharacterId === 'magician' && isActuallyAlive(x));
      const damselInPlay = state.seats.some((x) => x.trueCharacterId === 'damsel');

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
      const spec = NIGHT_ACTION_SPEC[step.slotId] || { pickPlayers: 0, hasInfo: false, fallbackTextCard: true };
      const droisoned = seat ? (isDroisoned(state, seat) || seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette') : false;
      const isGrimSeer = step.slotId === 'spy' || step.slotId === 'widow';
      const pickedSeats = pickedSeatIndices.map((idx) => state.seats[idx]).filter(Boolean);
      const infoRes = seat && spec.hasInfo ? computeInfoOptions(state, seat, step.slotId, pickedSeats) : { options: [], validSeatHints: {} };
      activeHintsRes = seat && spec.useHints ? computeInfoOptions(state, seat, step.slotId, pickedSeats) : infoRes;
      const demonKillBlocked = ns.demonNoKillTonight || isPrincessBlockingDemonKill(state);
      const hasChoiceCard = Boolean(spec.choiceCardPrompt);
      const showMainInputs = spec.mode === 'pair_role' || !hasChoiceCard || choiceRevealed;

      const selectedOptObj = infoRes.options?.find((o) => o.value === selectedInfoVal);
      const activeReason = selectedOptObj?.recommendedReason || selectedInfoReason || infoRes.recommendedReason || null;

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

          ${demonKillBlocked && getCharDef(state.script, step.slotId)?.team === 'demon' ? `
            <div class="banner banner-good" style="margin-bottom:8px;">Princess / Lycanthrope Active: Demon wakes normally, but does NOT kill tonight!</div>
          ` : ''}

          ${isGrimSeer ? `
            <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
              ${droisoned ? `<button id="n-edit-fake-grim" class="btn btn-sm btn-warn">✎ Edit Fake Grimoire</button>` : ''}
              <button id="n-show-grim-card" class="btn btn-sm btn-primary">👁 Show Grimoire Nightcard</button>
            </div>
          ` : ''}

          ${spec.mode === 'pair_role' ? renderPairRoleSectionHtml(state, step.slotId, selectedCharId, pairPrimaryIdx, pairWrongIdx, pairPickTarget, droisoned, overrideMode) : ''}

          ${spec.mode !== 'pair_role' && hasChoiceCard && !choiceRevealed ? `
            <div style="display:flex;gap:8px;margin-bottom:8px;">
              <button id="n-show-choice-card" class="btn btn-good">Show "Choose" Nightcard</button>
              <button id="n-skip-choice-card" class="btn btn-ghost">Enter Player Choice Directly ↓</button>
            </div>
          ` : ''}

          ${spec.mode !== 'pair_role' && showMainInputs ? `
            ${spec.pickPlayers > 0 ? `
              <div style="margin-bottom:8px;">
                <small class="muted">Tap player(s) (${pickedSeatIndices.length}/${spec.pickPlayers}):</small>
                <div id="mini-grim-box" class="mini-grim-wrap"></div>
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
            ${(spec.mode !== 'pair_role' && (spec.pickPlayers > 0 || spec.pickChar || spec.booleanChoice) && !spec.hasInfo && !spec.gainedAbilityCard && !spec.showsTargetRole && !spec.pickTwoChars && showMainInputs)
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

    container.innerHTML = `<div class="night-main">${mainHtml}</div>${sideHtml}`;

    container.querySelector('#n-to-grim')?.addEventListener('click', () => navigate('grim'));
    container.querySelector('#n-custom-card')?.addEventListener('click', openCustomNightcardModal);
    container.querySelectorAll('[data-jump]').forEach((b) => {
      b.onclick = () => {
        store.commit((d) => { d.nightState.stepIndex = Number(b.dataset.jump); });
        draw();
      };
    });

    const advanceStep = () => {
      store.commit((d) => {
        if (step.seatIndex != null && step.type === 'wake') {
          d.seats[step.seatIndex].wokeDueToOwnAbility = true;
        }
        if (d.nightState.stepIndex < d.nightState.queue.length - 1) {
          d.nightState.stepIndex += 1;
        }
      });
      draw();
    };

    container.querySelector('#n-next')?.addEventListener('click', advanceStep);

    const srBox = container.querySelector('#sr-grim-box');
    if (srBox) {
      const n = state.seats.length;
      state.seats.forEach((p, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
        const btn = document.createElement('button');
        const cName = getCharDef(state.script, p.trueCharacterId)?.name || '?';
        const preferGood = step.slotId !== 'puzzlemaster';
        btn.className = `mini-seat ${preferGood ? (p.alignment === 'good' ? 'hint-blue' : 'hint-dim') : 'hint-blue'}`;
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
            if (step.slotId === 'puzzlemaster') {
              d.seats[p.seatIndex].droisonSources.push({
                id: `pm_drk_${Date.now()}`,
                sourceSeatIndex: null,
                sourceChar: 'puzzlemaster',
                type: 'drunk',
                expires: 'permanent',
                endsOnSourceLoss: false
              });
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

    container.querySelector('#n-kill-tinker')?.addEventListener('click', () => {
      store.commit((d) => {
        const k = attemptKill(d, d.seats[step.seatIndex], { cause: 'tinker' });
        k.events.forEach((e) => showToast(e.message));
      });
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
      store.commit((d) => {
        const res = resolvePukkaDelayedKill(d, d.seats[step.seatIndex]);
        res.events.forEach((ev) => showToast(ev.message));
      });
      draw();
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
            store.commit((d) => {
              const res = resolveAlHadikhiaNight(d, d.seats[step.seatIndex], choices);
              if (res.allLivedTriggered) showToast('All 3 lived -> ALL 3 DIE!');
              else res.events.forEach((ev) => showToast(ev.message));
            });
            closeModal();
            draw();
          };
        }
      });
    });

    container.querySelector('#n-finish-dawn')?.addEventListener('click', async () => {
      let winRes = null;
      store.commit((d) => {
        for (const w of d.nightState.acrobatWatches || []) {
          if (w.triggered && isActuallyAlive(d.seats[w.acrobatSeatIndex])) {
            attemptKill(d, d.seats[w.acrobatSeatIndex], { cause: 'acrobat' });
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
      if (winRes) openEndGameModal(winRes);
      else navigate('day');
    });

    container.querySelector('#n-show-minion-card')?.addEventListener('click', () => {
      const demon = state.seats.find((x) => isDemonSeat(state, x));
      const magician = state.seats.find((x) => x.trueCharacterId === 'magician' && isActuallyAlive(x));
      const damselInPlay = state.seats.some((x) => x.trueCharacterId === 'damsel');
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
    if (miniBox) {
      const spec = NIGHT_ACTION_SPEC[step.slotId] || {};
      const hints = activeHintsRes?.validSeatHints || {};
      const n = state.seats.length;
      state.seats.forEach((p, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
        const btn = document.createElement('button');
        const selfDisallowed = spec.excludeSelf && p.seatIndex === step.seatIndex;
        const travDisallowed = spec.excludeTravellers && p.isTraveller;
        const aliveDisallowed = spec.aliveOnly && !registersAsAlive(p);
        const deadDisallowed = spec.deadOnly && registersAsAlive(p);
        const lastNightDisallowed = spec.excludeLastNight && state.seats[step.seatIndex]?.lastNightChoice === p.seatIndex;
        const hardDisabled = !overrideMode && (selfDisallowed || travDisallowed || aliveDisallowed || deadDisallowed || lastNightDisallowed);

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
            if (spec.pickPlayers === 1) pickedSeatIndices = [p.seatIndex];
            else if (pickedSeatIndices.length < (spec.pickPlayers || 3)) pickedSeatIndices.push(p.seatIndex);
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

    container.querySelectorAll('[data-bool-choice]').forEach((b) => {
      b.onclick = () => { selectedInfoVal = b.dataset.boolChoice; draw(); };
    });
    container.querySelector('#n-char-pick')?.addEventListener('change', (e) => { selectedCharId = e.target.value; });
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
      applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal);
      draw();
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
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal);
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
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal);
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
        applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal);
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
          return `<option value="${c.id}" ${selectedCharId === c.id ? 'selected' : ''}>${escapeHtml(optMeta ? optMeta.label : c.name)}</option>`;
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

function applyNightStepChoice(step, pickedSeatIndices, selectedCharId, selectedInfoVal) {
  const s = store.state;
  const actor = step.seatIndex != null ? s.seats[step.seatIndex] : null;
  const slot = step.slotId;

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
    } else if (slot === 'lilmonsta' && targets[0]) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Is The Demon');
      targets[0].reminders.push({ uid: `lm_${Date.now()}`, text: 'Is The Demon', sourceChar: 'lilmonsta', expires: 'permanent', color: '#ef4444' });
      showToast(`${targets[0].name} is babysitting Lil' Monsta!`);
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
        showToast(`Fearmonger picked a new player — ANNOUNCE PUBLICLY AT DAWN!`);
      }
    } else if (slot === 'ogre' && targets[0] && chooser) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.sourceChar !== 'ogre');
      targets[0].reminders.push({ uid: `ogre_${Date.now()}`, text: 'Friend', sourceChar: 'ogre', expires: 'permanent', color: '#eab308' });
      const regs = getPossibleRegistrations(d, targets[0], 'ogre');
      const align = regs.alignments.has('evil') ? 'evil' : 'good';
      applyAlignmentChange(d, chooser, align, { sourceChar: 'ogre' });
      showToast(`Ogre silently set Friend (${targets[0].name}).`);
    } else if (slot === 'courtier' && selectedCharId && chooser && hasAbility(d, chooser, 'courtier')) {
      chooser.reminders.push({ uid: `ct_na_${Date.now()}`, text: 'No Ability', sourceChar: 'courtier', expires: 'permanent', color: '#3b82f6' });
      for (const x of d.seats) {
        if (x.trueCharacterId === selectedCharId) {
          x.droisonSources.push({ id: `ct_drk_${Date.now()}`, sourceSeatIndex: null, sourceChar: 'courtier', type: 'drunk', expires: 'permanent', endsOnSourceLoss: false });
          x.reminders.push({ uid: `ct_r_${Date.now()}`, text: 'Drunk 3', sourceChar: 'courtier', expires: 'permanent', color: '#eab308' });
          showToast(`${x.name} marked Courtier Drunk (3 days)!`);
        }
      }
    } else if (slot === 'professor' && targets[0] && chooser) {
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
      chooser.reminders.push({ uid: `bc_na_${Date.now()}`, text: 'No Ability', sourceChar: 'bonecollector', expires: 'permanent', color: '#eab308' });
      targets[0].reminders.push({ uid: `bc_ha_${Date.now()}`, text: 'Has Ability', sourceChar: 'bonecollector', expires: 'dusk', color: '#22c55e' });
      showToast(`${targets[0].name} regained their ability until dusk!`);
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
    } else if (slot === 'summoner' && targets[0] && selectedCharId && chooser && hasAbility(d, chooser, 'summoner')) {
      applyAlignmentChange(d, targets[0], 'evil', { sourceChar: 'summoner' });
      applyCharacterChange(d, targets[0], selectedCharId, { sourceChar: 'summoner' });
      const dDef = getCharDef(d.script, selectedCharId);
      insertFollowUpSubstep(d, curStepIdx, {
        type: 'followup', slotId: 'sum_w', seatIndex: targets[0].seatIndex,
        title: `Wake ${targets[0].name} (Summoned Evil ${dDef?.name})`,
        reminderText: `Inform ${targets[0].name} they are now the Evil ${dDef?.name}.`,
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
      targets.forEach((t) => t.reminders.push({ uid: `inn_${t.seatIndex}`, text: 'Protected', sourceChar: 'innkeeper', expires: 'dawn', color: '#3b82f6' }));
      targets[0].droisonSources.push({ id: `innd_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'innkeeper', type: 'drunk', expires: 'dusk', endsOnSourceLoss: true });
      showToast(`Both protected; ${targets[0].name} marked Drunk.`);
    } else if (slot === 'witch' && targets[0] && chooser && hasAbility(d, chooser, 'witch')) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => !(r.sourceChar === 'witch' && r.text === 'Cursed'));
      targets[0].reminders.push({ uid: `witch_${Date.now()}`, text: 'Cursed', sourceChar: 'witch', expires: 'next_night', color: '#ef4444' });
    } else if (slot === 'devilsadvocate' && targets[0] && chooser && hasAbility(d, chooser, 'devilsadvocate')) {
      chooser.lastNightChoice = targets[0].seatIndex;
      targets[0].reminders.push({ uid: `da_${Date.now()}`, text: 'Survives Execution', sourceChar: 'devilsadvocate', expires: 'dusk', color: '#ef4444' });
    } else if (slot === 'exorcist' && targets[0] && chooser) {
      chooser.lastNightChoice = targets[0].seatIndex;
      if (hasAbility(d, chooser, 'exorcist') && isDemonSeat(d, targets[0])) {
        d.nightState.demonNoKillTonight = true;
        insertFollowUpSubstep(d, curStepIdx, {
          type: 'followup',
          slotId: 'exorcist_wake',
          seatIndex: targets[0].seatIndex,
          title: `Exorcist Selected Demon (${targets[0].name})`,
          reminderText: 'Demon learns Exorcist and does not attack tonight.',
          nightcardPayload: { title: 'THIS CHARACTER SELECTED YOU', charId: 'exorcist', subtitle: chooser.name }
        });
      }
    } else if (slot === 'butler' && targets[0] && chooser) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Master');
      targets[0].reminders.push({ uid: `but_${Date.now()}`, text: 'Master', sourceChar: 'butler', expires: 'next_night', color: '#3b82f6' });
    } else if (slot === 'acrobat' && targets[0] && chooser) {
      d.nightState.acrobatWatches.push({ acrobatSeatIndex: chooser.seatIndex, targetSeatIndex: targets[0].seatIndex, triggered: isDroisoned(d, targets[0]) || targets[0].trueCharacterId === 'drunk' });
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
    } else if (slot === 'huntsman' && targets[0] && chooser && hasAbility(d, chooser, 'huntsman')) {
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
    } else if (slot === 'assassin' && targets[0] && chooser && hasAbility(d, chooser, 'assassin')) {
      attemptKill(d, targets[0], { cause: 'assassin', sourceSeat: chooser, piercesProtection: true });
      chooser.reminders.push({ uid: `assn_${Date.now()}`, text: 'No Ability', sourceChar: 'assassin', expires: 'permanent', color: '#ef4444' });
    } else if (['imp', 'zombuul', 'shabaloth', 'po', 'fanggu', 'nodashii', 'vortox', 'lordoftyphon', 'vigormortis', 'kazali', 'legion'].includes(slot)) {
      if (chooser && !hasAbility(d, chooser, slot)) {
        chooser.malfunctionedTonight = true;
        showToast('Demon is drunk/poisoned — no kill occurs.');
      } else if (d.nightState.demonNoKillTonight || isPrincessBlockingDemonKill(d)) {
        showToast('Demon kill blocked (Princess/Lycanthrope).');
      } else {
        for (const t of targets) {
          if (slot === 'imp' && t.seatIndex === chooser?.seatIndex) {
            const k = attemptKill(d, chooser, { cause: 'demon', sourceSeat: chooser });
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
            attemptKill(d, chooser, { cause: 'demon', sourceSeat: chooser });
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
            k.events.forEach((ev) => showToast(ev.message));
          }
        }
      }
    }
    recomputeAuras(d);
  });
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