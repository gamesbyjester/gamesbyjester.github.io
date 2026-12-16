import { store } from '../state.js';
import { getCharDef } from '../scriptLoader.js';
import { bindIconImg, createFallbackBadgeDataUrl } from '../icons.js';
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
  isLoricActive,
  recomputeAuras,
  attemptKill,
  resolvePukkaDelayedKill,
  resolveAlHadikhiaNight,
  applyAlignmentChange,
  applyCharacterChange,
  onPlayerTargeted,
  expireReminders,
  checkWinConditions
} from '../engine.js';
import { buildNightQueue, computeInfoOptions, buildSpyGrimSnapshot } from '../nightLogic.js';
import { registerScreen, navigate, showToast, openModal, closeModal, escapeHtml } from './router.js';
import { attachSlideHandler } from './bagUI.js';
import { openEndGameModal } from './grimCanvas.js';

const CHOICE_ROLES = new Set([
  'fortuneteller', 'chambermaid', 'seamstress', 'dreamer', 'villageidiot',
  'sailor', 'exorcist', 'innkeeper', 'gambler', 'monk', 'courtier', 'professor',
  'snakecharmer', 'philosopher', 'acrobat', 'engineer', 'huntsman', 'lycanthrope',
  'nightwatchman', 'preacher', 'butler', 'goon', 'ogre', 'poisoner', 'widow',
  'devilsadvocate', 'cerenovus', 'pithag', 'witch', 'fearmonger', 'harpy',
  'organgrinder', 'summoner', 'assassin', 'godfather', 'imp', 'zombuul', 'pukka',
  'shabaloth', 'po', 'fanggu', 'nodashii', 'vortox', 'lordoftyphon', 'vigormortis',
  'ojo', 'alhadikhia', 'lleech', 'lilmonsta', 'kazali', 'lunatic', 'bureaucrat',
  'thief', 'bonecollector', 'harlot', 'barista', 'cacklejack', 'barber', 'hatter',
  'king', 'bountyhunter', 'highpriestess'
]);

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
    d.timeline.push({ phaseLabel: `Night ${d.nightNumber}`, text: `Night ${d.nightNumber} begins.` });
  }, { recordUndo: false });
  store.createNightBoundaryAutoSave('start');
}

function renderNightScreen(root) {
  const s = store.state;
  if (!s) return navigate('menu');
  startNewNightIfNeeded(s);
  wakeLock.acquire();

  let pickedSeatIndices = [];
  let selectedInfoVal = null;
  let selectedMulti = { p1: '', p2: '', char1: '', char2: '', customText: '' };
  let choiceRevealed = false;
  let overrideMode = false;

  const container = document.createElement('div');
  container.className = 'night-console';

  const draw = () => {
    const state = store.state;
    const ns = state.nightState;
    const queue = ns.queue || [];
    const step = queue[ns.stepIndex] || queue[queue.length - 1];
    if (!step) return;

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

    if (step.type === 'pad') {
      mainHtml = `
        <div class="card" style="background:#0a0d16;border-color:#262e42;">
          <span class="pill">Bluff Padding</span>
          <h2 style="margin:8px 0;">${escapeHtml(step.title)}</h2>
          <p class="muted">${escapeHtml(step.reminderText)}</p>
          <button id="n-next" class="btn btn-primary btn-lg">Continue →</button>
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
    } else {
      const seat = step.seatIndex != null ? state.seats[step.seatIndex] : null;
      const droisoned = seat ? (isDroisoned(state, seat) || seat.trueCharacterId === 'drunk' || seat.trueCharacterId === 'marionette') : false;
      const isChoiceRole = CHOICE_ROLES.has(step.slotId);
      const isGrimSeer = step.slotId === 'spy' || step.slotId === 'widow';
      const pickedSeats = pickedSeatIndices.map((idx) => state.seats[idx]).filter(Boolean);
      const infoRes = seat ? computeInfoOptions(state, seat, step.slotId, pickedSeats) : { options: [], kind: 'none' };
      const demonKillBlocked = ns.demonNoKillTonight || isPrincessBlockingDemonKill(state);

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

          ${isChoiceRole && !choiceRevealed ? `
            <div style="display:flex;gap:8px;margin-bottom:8px;">
              <button id="n-show-choice-card" class="btn btn-good">Show "Choose" Nightcard</button>
              <button id="n-skip-choice-card" class="btn btn-ghost">Enter Player Choice Directly ↓</button>
            </div>
          ` : ''}

          ${(!isChoiceRole || choiceRevealed) ? `
            ${isChoiceRole ? `
              <div style="margin-bottom:8px;">
                <small class="muted">Tap player(s) chosen (${pickedSeatIndices.length} selected):</small>
                <div id="mini-grim-box" class="mini-grim-wrap"></div>
                <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
                  ${['pithag', 'dreamer', 'ojo', 'cerenovus', 'philosopher', 'courtier', 'gambler', 'summoner', 'engineer'].includes(step.slotId) ? `
                    <select id="n-char-pick">
                      <option value="">-- Select Character --</option>
                      ${state.script.charIds.map((cid) => `<option value="${cid}" ${selectedMulti.char1 === cid ? 'selected' : ''}>${escapeHtml(getCharDef(state.script, cid)?.name || cid)}</option>`).join('')}
                    </select>
                  ` : ''}
                  ${step.slotId === 'alhadikhia' && pickedSeatIndices.length === 3 ? `<button id="n-alhad-run" class="btn btn-sm btn-evil">Run Al-Hadikhia Live/Die Sequence</button>` : ''}
                  <button id="n-apply-choice" class="btn btn-sm btn-green">Confirm Choice &amp; Apply State</button>
                </div>
              </div>
            ` : ''}

            ${renderInfoSectionHtml(state, step.slotId, infoRes, selectedInfoVal, selectedMulti, overrideMode)}

            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
              ${seat ? `<button id="n-show-info-card" class="btn btn-primary btn-lg">Show Nightcard</button>` : ''}
              <button id="n-toggle-override" class="btn btn-sm ${overrideMode ? 'btn-warn' : 'btn-ghost'}">ST Override</button>
              <button id="n-next" class="btn btn-green">Done / Next Step →</button>
            </div>
          ` : ''}
        </div>
      `;
    }

    container.innerHTML = `<div class="night-main">${mainHtml}</div>${sideHtml}`;

    container.querySelector('#n-to-grim')?.addEventListener('click', () => navigate('grim'));
    container.querySelector('#n-custom-card')?.addEventListener('click', openCustomNightcardModal);
    container.querySelectorAll('[data-jump]').forEach((b) => {
      b.onclick = () => {
        store.commit((d) => { d.nightState.stepIndex = Number(b.dataset.jump); });
        pickedSeatIndices = [];
        selectedInfoVal = null;
        choiceRevealed = false;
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
      pickedSeatIndices = [];
      selectedInfoVal = null;
      choiceRevealed = false;
      overrideMode = false;
      draw();
    };

    container.querySelector('#n-next')?.addEventListener('click', advanceStep);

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
        d.dayState.checklist = generateDailyChecklist(d);
        d.timeline.push({ phaseLabel: `Dawn — Day ${d.dayNumber}`, text: `Town wakes on Day ${d.dayNumber}.` });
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
      showNightcardOverlay(pages, { stripRoleForTor: false }, advanceStep);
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
      showNightcardOverlay(pages, { stripRoleForTor: false }, advanceStep);
    });

    container.querySelector('#n-edit-fake-grim')?.addEventListener('click', openFakeGrimEditorModal);
    container.querySelector('#n-show-grim-card')?.addEventListener('click', () => {
      const seat = state.seats[step.seatIndex];
      const useFake = isDroisoned(state, seat);
      const snap = buildSpyGrimSnapshot(state, useFake);
      if (snap.blockedByPoppyGrower) {
        showNightcardOverlay([{ title: 'GRIMOIRE BLOCKED', subtitle: 'Poppy Grower is in play.' }], { stripRoleForTor: false }, advanceStep);
      } else {
        const lines = snap.seats.map((x) => `${x.name}: ${getCharDef(state.script, x.trueCharacterId)?.name || 'Unknown'} (${x.alignment})${!registersAsAlive(x) ? ' [DEAD]' : ''}`);
        showNightcardOverlay([{ title: 'GRIMOIRE', bodyLines: lines }], { stripRoleForTor: false }, advanceStep);
      }
    });

    container.querySelector('#n-show-choice-card')?.addEventListener('click', () => {
      const def = getCharDef(state.script, step.slotId);
      const seat = state.seats[step.seatIndex];
      const prompt = step.slotId === 'chambermaid'
        ? 'Pick 2 alive players (not yourself)'
        : step.slotId === 'fortuneteller' || step.slotId === 'seamstress'
        ? 'Choose 2 players'
        : step.slotId === 'alhadikhia'
        ? 'Choose 3 players (or skip)'
        : step.slotId === 'shabaloth'
        ? 'Choose 2 players'
        : 'Make your choice';
      showNightcardOverlay(
        [{ title: def?.name || 'Ability', charId: step.slotId, alignment: seat?.alignment, subtitle: prompt }],
        { stripRoleForTor: isLoricActive(state, 'tor') && !seat?.isDead },
        () => { choiceRevealed = true; draw(); }
      );
    });

    container.querySelector('#n-skip-choice-card')?.addEventListener('click', () => { choiceRevealed = true; draw(); });

    const miniBox = container.querySelector('#mini-grim-box');
    if (miniBox) {
      const n = state.seats.length;
      state.seats.forEach((p, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
        const x = 50 + 42 * Math.cos(angle);
        const y = 50 + 40 * Math.sin(angle);
        const btn = document.createElement('button');
        const isSelfDisallowed = ['chambermaid', 'monk', 'butler', 'ogre', 'seamstress', 'bureaucrat', 'thief'].includes(step.slotId) && p.seatIndex === step.seatIndex;
        const deadDisallowed = ['chambermaid', 'sailor', 'lycanthrope', 'devilsadvocate', 'harlot'].includes(step.slotId) && !registersAsAlive(p);
        btn.className = `mini-seat ${pickedSeatIndices.includes(p.seatIndex) ? 'selected' : ''} ${(isSelfDisallowed || deadDisallowed) ? 'disabled' : ''} ${!registersAsAlive(p) ? 'dead' : ''}`;
        btn.style.left = `${x}%`;
        btn.style.top = `${y}%`;
        btn.textContent = p.name;
        btn.onclick = () => {
          if (pickedSeatIndices.includes(p.seatIndex)) pickedSeatIndices = pickedSeatIndices.filter((x) => x !== p.seatIndex);
          else pickedSeatIndices.push(p.seatIndex);
          draw();
        };
        miniBox.appendChild(btn);
      });
    }

    container.querySelector('#n-char-pick')?.addEventListener('change', (e) => { selectedMulti.char1 = e.target.value; });
    container.querySelector('#n-apply-choice')?.addEventListener('click', () => {
      applyNightStepChoice(step, pickedSeatIndices, selectedMulti);
      draw();
    });

    container.querySelectorAll('[data-info-opt]').forEach((b) => {
      b.onclick = () => { selectedInfoVal = b.dataset.infoOpt; draw(); };
    });
    container.querySelector('#n-multi-p1')?.addEventListener('change', (e) => { selectedMulti.p1 = e.target.value; });
    container.querySelector('#n-multi-p2')?.addEventListener('change', (e) => { selectedMulti.p2 = e.target.value; });
    container.querySelector('#n-multi-c1')?.addEventListener('change', (e) => { selectedMulti.char1 = e.target.value; });
    container.querySelector('#n-multi-c2')?.addEventListener('change', (e) => { selectedMulti.char2 = e.target.value; });
    container.querySelector('#n-override-txt')?.addEventListener('input', (e) => { selectedMulti.customText = e.target.value; });
    container.querySelector('#n-toggle-override')?.addEventListener('click', () => { overrideMode = !overrideMode; draw(); });

    container.querySelector('#n-show-info-card')?.addEventListener('click', () => {
      const seat = state.seats[step.seatIndex];
      const def = getCharDef(state.script, step.slotId);
      const displayVal = overrideMode && selectedMulti.customText
        ? selectedMulti.customText
        : selectedInfoVal || [
            selectedMulti.p1 !== '' ? state.seats[Number(selectedMulti.p1)]?.name : '',
            selectedMulti.p2 !== '' ? state.seats[Number(selectedMulti.p2)]?.name : '',
            selectedMulti.char1 ? getCharDef(state.script, selectedMulti.char1)?.name : '',
            selectedMulti.char2 ? getCharDef(state.script, selectedMulti.char2)?.name : ''
          ].filter(Boolean).join(' • ');

      const infoData = computeInfoOptions(state, seat, step.slotId, pickedSeatIndices.map((i) => state.seats[i]));
      const chosenOpt = infoData.options?.find((o) => o.value === selectedInfoVal);
      if (chosenOpt && !chosenOpt.isTrue && isDroisoned(state, seat)) {
        store.commit((d) => { d.seats[seat.seatIndex].malfunctionedTonight = true; });
      }

      const pages = [{
        title: def?.name || step.slotId,
        charId: selectedMulti.char1 || step.slotId,
        alignment: seat?.alignment,
        subtitle: displayVal || 'Information'
      }];
      showNightcardOverlay(pages, { stripRoleForTor: isLoricActive(state, 'tor') && !seat?.isDead }, advanceStep);
    });
  };

  draw();
  root.appendChild(container);
}

function renderInfoSectionHtml(state, roleId, infoRes, selectedInfoVal, selectedMulti, overrideMode) {
  if (overrideMode) {
    return `<input id="n-override-txt" placeholder="ST Override: type any text/value to show..." value="${escapeHtml(selectedMulti.customText)}" style="width:100%;" />`;
  }
  if (infoRes.options && infoRes.options.length > 0) {
    return `
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${infoRes.options.map((opt) => {
          const cls = opt.isTrue ? 'opt-blue' : opt.recommendedReason ? 'opt-green' : '';
          const sel = selectedInfoVal === opt.value ? 'opt-selected' : '';
          return `
            <button class="night-option-pill ${cls} ${sel}" data-info-opt="${escapeHtml(opt.value)}" ${opt.forbidden ? 'disabled style="opacity:0.4;"' : ''}>
              <strong>${escapeHtml(opt.label)}</strong>
              ${opt.recommendedReason ? `<small class="text-green">${escapeHtml(opt.recommendedReason)}</small>` : ''}
            </button>
          `;
        }).join('')}
      </div>
    `;
  }
  return `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
      <select id="n-multi-p1">
        <option value="">-- Player 1 --</option>
        ${state.seats.map((s) => `<option value="${s.seatIndex}" ${selectedMulti.p1 === String(s.seatIndex) ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
      </select>
      <select id="n-multi-p2">
        <option value="">-- Player 2 (optional) --</option>
        ${state.seats.map((s) => `<option value="${s.seatIndex}" ${selectedMulti.p2 === String(s.seatIndex) ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
      </select>
      <select id="n-multi-c1">
        <option value="">-- Character 1 --</option>
        ${(infoRes.roleOptions || []).map((o) => `<option value="${o.value}" ${selectedMulti.char1 === o.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
      </select>
      ${roleId === 'dreamer' ? `
        <select id="n-multi-c2">
          <option value="">-- Evil Character --</option>
          ${(infoRes.roleOptions || []).filter((o) => o.team === 'minion' || o.team === 'demon').map((o) => `<option value="${o.value}" ${selectedMulti.char2 === o.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
        </select>
      ` : ''}
    </div>
  `;
}

function applyNightStepChoice(step, pickedSeatIndices, selectedMulti) {
  const s = store.state;
  const actor = step.seatIndex != null ? s.seats[step.seatIndex] : null;
  const slot = step.slotId;

  store.commit((d) => {
    const chooser = actor ? d.seats[actor.seatIndex] : null;
    const targets = pickedSeatIndices.map((idx) => d.seats[idx]).filter(Boolean);

    if (chooser) {
      for (const t of targets) {
        const alerts = onPlayerTargeted(d, chooser, t, { isPlayerChoice: true });
        alerts.forEach((a) => showToast(a));
      }
    }

    if (slot === 'poisoner' && targets[0]) {
      for (const x of d.seats) x.droisonSources = x.droisonSources.filter((src) => src.sourceChar !== 'poisoner');
      if (chooser && hasAbility(d, chooser, 'poisoner')) {
        targets[0].droisonSources.push({ id: `pois_${Date.now()}`, sourceSeatIndex: chooser.seatIndex, sourceChar: 'poisoner', type: 'poison', expires: 'next_night', endsOnSourceLoss: true });
        showToast(`${targets[0].name} marked Poisoned!`);
      } else if (chooser) {
        chooser.malfunctionedTonight = true;
      }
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
      targets[0].reminders.push({ uid: `da_${Date.now()}`, text: 'Survives Execution', sourceChar: 'devilsadvocate', expires: 'dusk', color: '#ef4444' });
    } else if (slot === 'butler' && targets[0] && chooser) {
      for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Master');
      targets[0].reminders.push({ uid: `but_${Date.now()}`, text: 'Master', sourceChar: 'butler', expires: 'next_night', color: '#3b82f6' });
    } else if (slot === 'acrobat' && targets[0] && chooser) {
      d.nightState.acrobatWatches.push({ acrobatSeatIndex: chooser.seatIndex, targetSeatIndex: targets[0].seatIndex, triggered: isDroisoned(d, targets[0]) || targets[0].trueCharacterId === 'drunk' });
    } else if (slot === 'pithag' && targets[0] && selectedMulti.char1 && chooser && hasAbility(d, chooser, 'pithag')) {
      const alreadyInPlay = d.seats.some((x) => x.trueCharacterId === selectedMulti.char1);
      if (alreadyInPlay && selectedMulti.char1 !== 'villageidiot') {
        showToast('Character already in play — Pit-Hag makes no change.');
      } else {
        const res = applyCharacterChange(d, targets[0], selectedMulti.char1, { sourceChar: 'pithag' });
        if (!res.ok) showToast(res.error);
        else {
          showToast(`${targets[0].name} became ${getCharDef(d.script, selectedMulti.char1)?.name}!`);
          if (getCharDef(d.script, selectedMulti.char1)?.team === 'demon') d.nightState.arbitraryDeathsTonight = true;
          if (!res.silentConversion) {
            showNightcardOverlay([{ title: 'YOU ARE', charId: selectedMulti.char1, alignment: targets[0].alignment, subtitle: `${targets[0].alignment.toUpperCase()} ${getCharDef(d.script, selectedMulti.char1)?.name}` }], { stripRoleForTor: isLoricActive(d, 'tor') });
          }
        }
      }
    } else if (slot === 'philosopher' && selectedMulti.char1 && chooser && hasAbility(d, chooser, 'philosopher')) {
      chooser.gainedAbilityIds = [selectedMulti.char1];
      recomputeAuras(d);
      showToast(`Philosopher gained ${getCharDef(d.script, selectedMulti.char1)?.name}!`);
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
                showToast(`Imp starpassed to ${minion.name}!`);
              }
            }
          } else if (slot === 'fanggu' && getCharDef(d.script, t.trueCharacterId)?.team === 'outsider' && !(chooser?.reminders || []).some((r) => r.text === 'Once')) {
            if (chooser) chooser.reminders.push({ uid: 'fg_once', text: 'Once', sourceChar: 'fanggu', expires: 'permanent', color: '#ef4444' });
            attemptKill(d, chooser, { cause: 'demon', sourceSeat: chooser });
            applyAlignmentChange(d, t, 'evil', { sourceChar: 'fanggu' });
            applyCharacterChange(d, t, 'fanggu', { sourceChar: 'fanggu' });
            showToast(`Fang Gu jumped to ${t.name}!`);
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

    overlay.innerHTML = `
      <div class="nightcard-pager-dots">
        ${pages.length > 1 ? `<span>${pageIdx + 1} / ${pages.length}</span>` : '<span></span>'}
      </div>
      <div class="nightcard-content">
        ${pages.length > 1 ? `<div class="nightcard-tap-left"></div><div class="nightcard-tap-right"></div>` : ''}
        ${!stripRoleForTor ? `<div class="nightcard-big-text">${escapeHtml(p.title || '')}</div>` : ''}
        ${(!stripRoleForTor && charIds.length > 0) ? `<div class="nightcard-icons-row" id="nc-icons"></div>` : ''}
        ${p.subtitle ? `<div class="nightcard-big-text" style="font-size:clamp(22px,4.5vw,38px);color:#e2e8f0;">${escapeHtml(p.subtitle)}</div>` : ''}
        ${p.bodyLines ? `<div style="max-height:56vh;overflow-y:auto;text-align:left;font-size:13px;line-height:1.5;">${p.bodyLines.map((l) => `<div>${escapeHtml(l)}</div>`).join('')}</div>` : ''}
      </div>
      <div id="nc-slider" class="slide-track">
        <span>slide to hide</span>
        <div class="slide-thumb">»</div>
      </div>
    `;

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
      pageIdx = (pageIdx - 1 + pages.length) % pages.length;
      renderPage();
    });
    overlay.querySelector('.nightcard-tap-right')?.addEventListener('click', () => {
      pageIdx = (pageIdx + 1) % pages.length;
      renderPage();
    });

    attachSlideHandler(overlay.querySelector('#nc-slider'), () => {
      overlay.remove();
      store.setPlayerFacingLocked(false);
      if (onDone) onDone();
    });
  };

  renderPage();
}

export function generateDailyChecklist(state) {
  const customKeep = (state.dayState.checklist || []).filter((c) => c.isCustom).map((c) => ({ ...c, done: false }));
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