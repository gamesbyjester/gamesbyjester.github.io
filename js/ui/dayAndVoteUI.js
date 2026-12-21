import { store } from '../state.js';
import { getCharDef } from '../scriptLoader.js';
import { getSettings, uid } from '../storage.js';
import { unlockAudio, playTimerAlarm, wakeLock } from '../hardware.js';
import {
  isActuallyAlive,
  registersAsAlive,
  hasAbility,
  seatHasCharacterOrAbility,
  isVoudonActive,
  checkNominationHooks,
  resolveVoteTally,
  resolveDayExecution,
  resolveSlayerShot,
  resolveDamselGuess,
  resolveAlsaahirGuess,
  resolveKlutzPick,
  applyHereticInversion,
  ferrymanRestoreVotes,
  matronSwapSeats,
  bigWigKillDefender,
  checkWinConditions,
  attemptKill,
  expireReminders,
  isClosedEyesVotingActive,
  isFabledActive,
  logTimeline
} from '../engine.js';
import { generateGrimReveal } from '../revealGenerator.js';
import { registerScreen, navigate, showToast, openModal, closeModal, confirmPopup, escapeHtml } from './router.js';
import { openEndGameModal } from './grimCanvas.js';

let timerInterval = null;
let activeVoteContext = null;

export function registerDayAndVoteScreens() {
  registerScreen('day', renderDayScreen);
  registerScreen('vote', renderSwipeVoteScreen);
  registerScreen('reveal', renderGrimRevealScreen);
}

function resolveNominee(state, idx) {
  if (idx === -1) {
    return { seatIndex: -1, name: 'Storyteller', isStoryteller: true, isTraveller: false };
  }
  return state?.seats?.[idx] || null;
}

function stopTimerInterval() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function renderDayScreen(root) {
  const state = store.state;
  if (!state) return navigate('menu');
  const isPlayerMode = state.mode === 'player';

  let nomByIdx = null;
  let nomTargetIdx = null;

  const layout = document.createElement('div');
  layout.className = 'day-layout';

  const draw = () => {
    const s = store.state;
    const t = s.dayState.timers;
    const onBlock = s.dayState.currentOnBlock;
    const onBlockNominee = onBlock ? resolveNominee(s, onBlock.seatIndex) : null;
    const aliveList = s.seats.filter((x) => registersAsAlive(x));
    const majority = Math.ceil(aliveList.length / 2);
    const ogClosed = isClosedEyesVotingActive(s);
    const selectedNominee = nomTargetIdx != null ? resolveNominee(s, nomTargetIdx) : null;
    const isNomineeTraveller = Boolean(selectedNominee?.isTraveller);

    const neededText = onBlock
      ? (onBlock.tied ? `${onBlock.votes + 1} to put on block (currently tied at ${onBlock.votes})` : `${onBlock.votes} to tie, ${onBlock.votes + 1} to beat`)
      : `${majority} votes needed for majority`;

    layout.innerHTML = `
      <div style="padding:10px 14px;overflow-y:auto;display:flex;flex-direction:column;gap:10px;">
        <div class="timer-banner">
          <div>
            <div style="display:flex;gap:4px;margin-bottom:4px;">
              ${['private', 'public', 'nomination'].map((stg) => `
                <button class="btn btn-sm ${t.stage === stg ? 'btn-primary' : 'btn-ghost'}" data-tstage="${stg}">
                  ${stg === 'private' ? 'Private Chats' : stg === 'public' ? 'Public Chat' : 'Nominations'}
                </button>
              `).join('')}
            </div>
            <div class="timer-digits" id="day-timer-digits">${formatMMSS(t.remaining)}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
            <button id="t-start-pause" class="btn ${t.running ? 'btn-warn' : 'btn-green'}">${t.running ? '⏸ Pause' : '▶ Start'}</button>
            <button id="t-minus" class="btn btn-sm btn-ghost">-30s</button>
            <button id="t-plus" class="btn btn-sm btn-ghost">+30s</button>
            <button id="t-skip" class="btn btn-sm btn-ghost">⏭ Skip Stage</button>
          </div>
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <div>
              <strong>${ogClosed ? '🤫 Secret Voting (Organ Grinder)' : (onBlock ? (onBlock.tied ? `⚖ Tied at ${onBlock.votes}` : `🪓 On The Block: ${escapeHtml(onBlockNominee?.name || 'Unknown')} (${onBlock.votes} votes)`) : 'No One On The Block')}</strong>
              <div class="muted" style="font-size:12px;">${ogClosed ? 'Vote tally hidden from players' : neededText}</div>
            </div>
            <button id="d-to-grim" class="btn btn-sm btn-ghost">← Grimoire</button>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:center;">
            <div>
              <small class="muted">Tap circle: 1st = Nominator (Blue), 2nd = Nominee (Red)</small>
              <div id="day-nom-grim" class="mini-grim-wrap" style="width:270px;height:185px;"></div>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;">
              <select id="nom-by">
                <option value="">Nominator (Blue)...</option>
                ${s.seats.map((x) => `<option value="${x.seatIndex}" ${nomByIdx === x.seatIndex ? 'selected' : ''}>${escapeHtml(x.name)}</option>`).join('')}
              </select>
              <select id="nom-target">
                <option value="">Nominee (Red)...</option>
                <option value="-1" ${nomTargetIdx === -1 ? 'selected' : ''}>🎭 Storyteller</option>
                ${s.seats.map((x) => `<option value="${x.seatIndex}" ${nomTargetIdx === x.seatIndex ? 'selected' : ''}>${escapeHtml(x.name)}${x.isTraveller ? ' (Traveller)' : ''}</option>`).join('')}
              </select>
              <div style="display:flex;gap:6px;">
                ${isNomineeTraveller
                  ? `<button id="btn-start-exile" class="btn btn-warn" style="flex:1;">🚪 Call for Exile</button>`
                  : `<button id="btn-start-nom" class="btn btn-primary" style="flex:1;">⚖ Nominate</button>`}
                <button id="btn-nom-clear" class="btn btn-sm btn-ghost">Clear</button>
              </div>
            </div>
          </div>

          ${s.dayState.nominationsToday.length > 0 ? `
            <div style="margin-top:8px;max-height:95px;overflow-y:auto;">
              ${s.dayState.nominationsToday.map((n) => `
                <div style="font-size:12px;padding:3px 0;border-bottom:1px solid var(--border);">
                  ${escapeHtml(s.seats[n.nominatorIdx]?.name)} → <strong>${escapeHtml(resolveNominee(s, n.nomineeIdx)?.name || 'Unknown')}</strong>
                  (${n.isExile ? 'Exile' : (ogClosed && !isPlayerMode ? `ST Secret: ${n.totalVotes}` : `${n.totalVotes} votes`)})
                  ${!isPlayerMode && n.legionBlocked ? `<strong class="text-evil"> (Legion Blocked)</strong>` : ''}
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${!isPlayerMode ? `
            <button id="btn-end-day-exec" class="btn btn-evil btn-lg" style="flex:1;">
              ${onBlock && !onBlock.tied ? `🪓 End Day & Execute ${escapeHtml(onBlockNominee?.name || 'Unknown')}` : '🌙 End Day (No Execution)'}
            </button>
            <button id="btn-begin-night-direct" class="btn btn-good">🌙 Night ${s.nightNumber + 1}</button>
            ${isFabledActive(s, 'ferryman') ? `<button id="btn-ferryman" class="btn btn-sm btn-warn">🪙 Ferryman Restore Votes</button>` : ''}
          ` : ''}
        </div>
      </div>

      <aside class="grim-sidebar" style="width:100%;">
        <button id="btn-log-day-event" class="btn btn-sm btn-primary">+ Log Day Event</button>
        ${!isPlayerMode ? `
          <div class="grim-sidebar-title" style="margin-top:6px;">Private Chat Checklist</div>
          <div style="display:flex;gap:4px;">
            <input id="chk-new-inp" placeholder="Add custom task..." style="flex:1;min-height:30px;padding:4px 6px;font-size:12px;" />
            <button id="chk-add-btn" class="btn btn-sm btn-ghost">+</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;overflow-y:auto;flex:1;margin-top:4px;">
            ${(s.dayState.checklist || []).map((c, idx) => `
              <div style="display:flex;align-items:center;gap:6px;font-size:12px;opacity:${c.done ? 0.55 : 1};">
                <input type="checkbox" data-chk-idx="${idx}" ${c.done ? 'checked' : ''} style="min-height:auto;" />
                <span style="flex:1;${c.done ? 'text-decoration:line-through;' : ''}">${escapeHtml(c.text)}</span>
                ${c.isCustom ? `<button data-chk-del="${idx}" style="color:#f87171;">✕</button>` : ''}
              </div>
            `).join('') || '<small class="muted">No active reminders.</small>'}
          </div>
        ` : `
          <div class="grim-sidebar-title" style="margin-top:6px;">Day Events Log</div>
          <div style="overflow-y:auto;flex:1;font-size:12px;">
            ${(s.dayState.dayEvents || []).map((ev) => `<div style="padding:4px 0;border-bottom:1px solid var(--border);">${escapeHtml(ev)}</div>`).join('') || '<span class="muted">No events logged yet.</span>'}
          </div>
        `}
      </aside>
    `;

    const nomGrim = layout.querySelector('#day-nom-grim');
    if (nomGrim) {
      const n = s.seats.length;
      s.seats.forEach((p, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, n)) * Math.PI * 2;
        const btn = document.createElement('button');
        const cls = p.seatIndex === nomByIdx ? 'selected-alt' : p.seatIndex === nomTargetIdx ? 'selected-wrong' : '';
        btn.className = `mini-seat ${cls} ${!registersAsAlive(p) ? 'dead' : ''}`;
        btn.style.left = `${50 + 41 * Math.cos(angle)}%`;
        btn.style.top = `${50 + 39 * Math.sin(angle)}%`;
        btn.textContent = p.name + (p.isTraveller ? ' (T)' : '');
        btn.onclick = () => {
          if (nomByIdx === null) nomByIdx = p.seatIndex;
          else if (nomTargetIdx === null) nomTargetIdx = p.seatIndex;
          else {
            nomByIdx = p.seatIndex;
            nomTargetIdx = null;
          }
          draw();
        };
        nomGrim.appendChild(btn);
      });

      const stBtn = document.createElement('button');
      stBtn.className = `mini-seat ${nomTargetIdx === -1 ? 'selected-wrong' : ''}`;
      stBtn.style.left = '50%';
      stBtn.style.top = '50%';
      stBtn.textContent = '🎭 ST';
      stBtn.title = 'Nominate Storyteller (Atheist)';
      stBtn.onclick = () => {
        nomTargetIdx = -1;
        draw();
      };
      nomGrim.appendChild(stBtn);
    }

    layout.querySelector('#nom-by').onchange = (e) => {
      nomByIdx = e.target.value === '' ? null : Number(e.target.value);
      draw();
    };
    layout.querySelector('#nom-target').onchange = (e) => {
      nomTargetIdx = e.target.value === '' ? null : Number(e.target.value);
      draw();
    };
    layout.querySelector('#btn-nom-clear').onclick = () => {
      nomByIdx = null;
      nomTargetIdx = null;
      draw();
    };

    const syncDigits = () => {
      const el = layout.querySelector('#day-timer-digits');
      if (el && store.state) el.textContent = formatMMSS(store.state.dayState.timers.remaining);
    };

    const ensureTicking = () => {
      stopTimerInterval();
      if (!store.state?.dayState.timers.running) return;
      timerInterval = setInterval(async () => {
        if (!store.state?.dayState.timers.running) return stopTimerInterval();
        store.state.dayState.timers.remaining -= 1;
        if (store.state.dayState.timers.remaining <= 0) {
          store.state.dayState.timers.remaining = 0;
          store.state.dayState.timers.running = false;
          stopTimerInterval();
          const settings = await getSettings();
          playTimerAlarm({ sound: settings.soundEnabled, vibrate: settings.vibrateEnabled });
          showToast('⏰ Timer Complete! Tap Start on the next stage when ready.');
          draw();
        } else {
          syncDigits();
        }
      }, 1000);
    };
    if (t.running) ensureTicking();

    layout.querySelectorAll('[data-tstage]').forEach((b) => {
      b.onclick = () => {
        stopTimerInterval();
        store.commit((d) => {
          const stg = b.dataset.tstage;
          d.dayState.timers.stage = stg;
          d.dayState.timers.remaining = d.dayState.timers.presets[stg] || 180;
          d.dayState.timers.running = false;
        });
        draw();
      };
    });

    layout.querySelector('#t-start-pause').onclick = () => {
      unlockAudio();
      wakeLock.acquire();
      store.commit((d) => { d.dayState.timers.running = !d.dayState.timers.running; });
      if (store.state.dayState.timers.running) ensureTicking();
      else stopTimerInterval();
      draw();
    };

    layout.querySelector('#t-minus').onclick = () => {
      store.commit((d) => { d.dayState.timers.remaining = Math.max(0, d.dayState.timers.remaining - 30); });
      syncDigits();
    };
    layout.querySelector('#t-plus').onclick = () => {
      store.commit((d) => { d.dayState.timers.remaining += 30; });
      syncDigits();
    };
    layout.querySelector('#t-skip').onclick = () => {
      stopTimerInterval();
      const stages = ['private', 'public', 'nomination'];
      const next = stages[(stages.indexOf(t.stage) + 1) % stages.length];
      store.commit((d) => {
        d.dayState.timers.stage = next;
        d.dayState.timers.remaining = d.dayState.timers.presets[next] || 180;
        d.dayState.timers.running = false;
      });
      draw();
    };

    layout.querySelector('#d-to-grim').onclick = () => navigate('grim');
    layout.querySelector('#btn-ferryman')?.addEventListener('click', () => {
      store.commit((d) => ferrymanRestoreVotes(d));
      showToast('Ferryman: All dead players regained their ghost vote!');
      draw();
    });

    const launchVote = (isExile) => {
      if (nomByIdx === null || nomTargetIdx === null) return showToast('Select both Nominator and Nominee.');
      const nominator = s.seats[nomByIdx];
      const nominee = resolveNominee(s, nomTargetIdx);
      if (!nominator || !nominee) return showToast('Invalid Nominator or Nominee.');

      if (isExile) {
        if (!nominee.isTraveller) return showToast('Only Travellers can be exiled.');
        if (nominee.exileCalledToday) return showToast(`${nominee.name} was already called for exile today!`);
      } else {
        if (nominee.isTraveller) return showToast('Use Exile for Travellers!');
      }

      stopTimerInterval();
      const wasRunning = s.dayState.timers.running;
      const hookMsgs = [];
      let endsDay = false;
      let winRes = null;

      store.commit((d) => {
        d.dayState.timers.running = false;
        const dNom = d.seats[nomByIdx];
        const dTarget = resolveNominee(d, nomTargetIdx);
        if (isExile && !dTarget.isStoryteller) {
          dTarget.exileCalledToday = true;
        }
        const triggers = isExile ? [] : checkNominationHooks(d, dNom, dTarget);
        for (const trig of triggers) {
          hookMsgs.push(trig.message);
          if (['WITCH_KILL', 'GOLEM_KILL', 'VIRGIN_EXECUTE', 'RIOT_INSTANT_EXEC'].includes(trig.type)) {
            const k = attemptKill(d, d.seats[trig.targetSeatIndex], {
              cause: trig.type === 'VIRGIN_EXECUTE' ? 'execution' : trig.type
            });
            for (const ev of k.events) {
              if (ev.message) hookMsgs.push(ev.message);
              if (ev.type === 'WIN_TRIGGER') winRes = { team: ev.team, reason: ev.reason, hereticFlipped: ev.hereticFlipped };
            }
            if (trig.endsDay) endsDay = true;
          }
        }
        if (!winRes && hookMsgs.length > 0) {
          winRes = checkWinConditions(d, { endOfDay: endsDay });
        }
      });

      if (hookMsgs.length > 0) showToast(hookMsgs.join(' • '), 4800);
      if (winRes) return openEndGameModal(winRes);
      if (endsDay) return navigate('night');

      activeVoteContext = {
        nominatorIdx: nominator.seatIndex,
        nomineeIdx: nominee.seatIndex,
        isExile,
        resumeTimerNeeded: wasRunning
      };
      navigate('vote');
    };

    layout.querySelector('#btn-start-nom')?.addEventListener('click', () => launchVote(false));
    layout.querySelector('#btn-start-exile')?.addEventListener('click', () => launchVote(true));

    layout.querySelector('#btn-end-day-exec')?.addEventListener('click', () => {
      stopTimerInterval();
      let execMsgs = [];
      let winRes = null;

      store.commit((d) => {
        const block = d.dayState.currentOnBlock;
        if (block && !block.tied) {
          const nominee = resolveNominee(d, block.seatIndex);
          const nominator = d.seats[block.nominatorIdx];
          const res = resolveDayExecution(d, nominee, nominator);
          execMsgs = res.outcomes.map((o) => o.message || o.reason).filter(Boolean);
          const winTrig = res.outcomes.find((o) => o.type === 'WIN_TRIGGER' || o.type === 'MASTERMIND_RESULT');
          if (winTrig) {
            winRes = { team: winTrig.team || winTrig.winner, reason: winTrig.reason || 'Mastermind result.', hereticFlipped: winTrig.hereticFlipped };
          }
        } else {
          const res = resolveDayExecution(d, null, null);
          if (res.mastermindWinner) winRes = { team: res.mastermindWinner, reason: 'Mastermind day ended with no execution.', hereticFlipped: res.hereticFlipped };
        }
        expireReminders(d, 'dusk');
        for (const x of d.seats) {
          x.hadFirstDay = true;
          x.exileCalledToday = false;
          x.wasExecutedToday = false;
        }
        if (!winRes) winRes = checkWinConditions(d, { endOfDay: true });
      });

      if (execMsgs.length) showToast(execMsgs.join(' • '), 4500);
      if (winRes) openEndGameModal(winRes);
      else navigate('night');
    });

    layout.querySelector('#btn-begin-night-direct')?.addEventListener('click', () => {
      stopTimerInterval();
      navigate('night');
    });

    layout.querySelectorAll('[data-chk-idx]').forEach((cb) => {
      cb.onchange = () => {
        store.commit((d) => { d.dayState.checklist[Number(cb.dataset.chkIdx)].done = cb.checked; });
        draw();
      };
    });
    layout.querySelectorAll('[data-chk-del]').forEach((b) => {
      b.onclick = () => {
        store.commit((d) => { d.dayState.checklist.splice(Number(b.dataset.chkDel), 1); });
        draw();
      };
    });
    layout.querySelector('#chk-add-btn')?.addEventListener('click', () => {
      const inp = layout.querySelector('#chk-new-inp');
      const txt = inp.value.trim();
      if (!txt) return;
      store.commit((d) => {
        d.dayState.checklist.push({ id: uid('chk'), text: txt, done: false, isCustom: true });
      });
      draw();
    });

    layout.querySelector('#btn-log-day-event').onclick = openDayEventLoggerModal;
  };

  draw();
  root.appendChild(layout);
}

function renderSwipeVoteScreen(root) {
  const s = store.state;
  if (!s || !activeVoteContext) return navigate('day');
  const { nominatorIdx, nomineeIdx, isExile, resumeTimerNeeded } = activeVoteContext;
  const nominee = resolveNominee(s, nomineeIdx);
  if (!nominee) {
    activeVoteContext = null;
    return navigate('day');
  }
  const n = s.seats.length;

  const orderIndices = [];
  const startAnchor = nomineeIdx === -1 ? nominatorIdx : nomineeIdx;
  for (let offset = 1; offset <= n; offset++) {
    orderIndices.push((startAnchor + offset) % n);
  }

  let cursor = 0;
  const votesCollected = [];
  const screen = document.createElement('div');
  screen.className = 'swipe-vote-stage';

  const getVoterEligibility = (voter) => {
    const voudonOn = !isExile && isVoudonActive(store.state);
    const apparentAlive = registersAsAlive(voter);
    const isActiveBanshee = !isExile &&
      seatHasCharacterOrAbility(store.state, voter, 'banshee') &&
      (voter.reminders || []).some((r) => r.text === 'Has Ability') &&
      hasAbility(store.state, voter, 'banshee');
    const barredByVoudon = voudonOn && apparentAlive && voter.trueCharacterId !== 'voudon';
    const barredNoGhostToken = !voudonOn && !isExile && !apparentAlive && !voter.hasGhostVote && !isActiveBanshee;
    return {
      isActiveBanshee,
      barredByVoudon,
      barredNoGhostToken,
      cannotVote: barredByVoudon || barredNoGhostToken
    };
  };

  const recordVote = (count) => {
    votesCollected.push({ seatIndex: orderIndices[cursor], votes: count });
    cursor += 1;
    if (cursor >= orderIndices.length) finishVote();
    else draw();
  };

  const finishVote = () => {
    let tally = null;
    let extraEvents = [];
    let winRes = null;

    store.commit((d) => {
      const targetNominee = resolveNominee(d, nomineeIdx);
      tally = resolveVoteTally(d, targetNominee, votesCollected, isExile);

      if (isExile) {
        if (tally.passedThreshold && !targetNominee.isStoryteller) {
          const k = attemptKill(d, d.seats[nomineeIdx], { cause: 'exile', skipHindu: true });
          extraEvents = k.events || [];
          const wt = extraEvents.find((e) => e.type === 'WIN_TRIGGER');
          if (wt) winRes = { team: wt.team, reason: wt.reason, hereticFlipped: wt.hereticFlipped };
          else winRes = checkWinConditions(d);
        }
      } else {
        const demonVoted = votesCollected.some((v) => v.votes > 0 && d.seats[v.seatIndex]?.alignment === 'evil');
        const minionVoted = getCharDef(d.script, d.seats[nominatorIdx]?.trueCharacterId)?.team === 'minion';
        d.dayState.nominationsToday.push({
          nominatorIdx,
          nomineeIdx,
          isExile: false,
          totalVotes: tally.totalVotes,
          demonVoted,
          minionNominated: minionVoted,
          legionBlocked: Boolean(tally.legionBlocked)
        });
        if (tally.passedThreshold) {
          const cur = d.dayState.currentOnBlock;
          if (!cur || tally.totalVotes > cur.votes) {
            d.dayState.currentOnBlock = { seatIndex: nomineeIdx, nominatorIdx, votes: tally.totalVotes, tied: false };
          } else if (tally.totalVotes === cur.votes) {
            d.dayState.currentOnBlock = { ...cur, tied: true };
          }
        }
      }
      if (d.dayState.timers.stage === 'nomination' && d.dayState.timers.remaining < 10) {
        d.dayState.timers.remaining = 10;
      }
      if (resumeTimerNeeded) d.dayState.timers.running = true;
    });

    if (tally.warnings.length > 0) {
      showToast(tally.warnings.join(' | '), 5000);
    } else {
      showToast(isExile
        ? (tally.passedThreshold ? `${nominee.name} was EXILED (${tally.totalVotes}/${tally.threshold})!` : `Exile failed (${tally.totalVotes}/${tally.threshold}).`)
        : `Vote complete: ${tally.totalVotes} vote(s).`
      );
    }
    for (const ev of extraEvents) {
      if (ev.message) showToast(ev.message, 4200);
    }
    if (winRes) {
      activeVoteContext = null;
      navigate('day');
      return openEndGameModal(winRes);
    }

    const curS = store.state;
    const vizierActive = !isExile && tally.goodVoted && curS.seats.some((x) => x.trueCharacterId === 'vizier' && isActuallyAlive(x) && hasAbility(curS, x, 'vizier'));
    const gunslingerFirst = !isExile && curS.dayState.nominationsToday.length === 1 && curS.seats.some((x) => x.trueCharacterId === 'gunslinger' && isActuallyAlive(x) && hasAbility(curS, x, 'gunslinger'));

    activeVoteContext = null;
    navigate('day');

    if (vizierActive) {
      confirmPopup('Vizier Ability', `Good voted on ${nominee.name}! Does the Vizier force immediate execution?`, () => {
        let win = null;
        store.commit((d) => {
          const targetNom = resolveNominee(d, nomineeIdx);
          const res = resolveDayExecution(d, targetNom, d.seats[nominatorIdx]);
          const wt = res.outcomes.find((o) => o.type === 'WIN_TRIGGER');
          if (wt) win = { team: wt.team, reason: wt.reason, hereticFlipped: wt.hereticFlipped };
          else win = checkWinConditions(d, { endOfDay: true });
        });
        if (win) openEndGameModal(win);
        else navigate('night');
      });
    } else if (gunslingerFirst) {
      showToast('Gunslinger is in play and may kill a player who just voted (log in + Log Day Event).', 4000);
    }
  };

  let startY = 0;
  screen.onpointerdown = (e) => {
    if (e.target.closest('button')) return;
    startY = e.clientY;
    screen.setPointerCapture(e.pointerId);
  };
  screen.onpointerup = (e) => {
    if (startY === 0) return;
    const dy = e.clientY - startY;
    startY = 0;
    const voter = store.state.seats[orderIndices[cursor]];
    const elig = getVoterEligibility(voter);
    if (dy < -40) {
      if (elig.cannotVote) {
        showToast(elig.barredByVoudon ? 'Voudon active: alive players cannot vote!' : `${voter.name} has no Ghost Vote token remaining!`);
      } else {
        recordVote(1);
      }
    } else if (dy > 40) {
      recordVote(0);
    }
  };

  const draw = () => {
    const voter = store.state.seats[orderIndices[cursor]];
    const elig = getVoterEligibility(voter);

    screen.innerHTML = `
      <div style="display:flex;justify-content:space-between;width:100%;align-items:center;">
        <span>${isExile ? '🚪 EXILE' : '⚖ VOTE'} for <strong>${escapeHtml(nominee.name)}</strong></span>
        <span>${cursor + 1} / ${orderIndices.length}</span>
      </div>

      <div id="sv-card" class="swipe-card">
        <div class="muted" style="font-size:12px;">${elig.cannotVote ? 'Swipe DOWN or tap Skip (Cannot Vote)' : 'Swipe UP anywhere to Vote • Swipe DOWN anywhere to Skip'}</div>
        <h1 style="margin:4px 0;">${escapeHtml(voter.name)}</h1>
        <div>
          ${!registersAsAlive(voter)
            ? (voter.hasGhostVote ? '<span class="pill pill-good">Dead (Has Ghost Vote)</span>' : '<span class="pill pill-evil">Dead (No Ghost Vote)</span>')
            : '<span class="pill pill-green">Alive</span>'}
          ${elig.isActiveBanshee ? '<span class="pill pill-accent">Banshee (0 / 1 / 2 Votes)</span>' : ''}
        </div>
        <div style="display:flex;gap:10px;margin-top:8px;">
          <button id="sv-btn-no" class="btn btn-ghost">↓ Skip (0)</button>
          <button id="sv-btn-yes" class="btn btn-green" ${elig.cannotVote ? 'disabled' : ''}>${elig.cannotVote ? 'No Vote Available' : '↑ Vote (1)'}</button>
          ${elig.isActiveBanshee && !elig.cannotVote ? `<button id="sv-btn-two" class="btn btn-primary">↑↑ Vote (2)</button>` : ''}
        </div>
      </div>

      <button id="sv-cancel" class="btn btn-sm btn-ghost">Cancel Nomination</button>
    `;

    screen.querySelector('#sv-btn-no').onclick = () => recordVote(0);
    screen.querySelector('#sv-btn-yes').onclick = () => {
      if (!elig.cannotVote) recordVote(1);
    };
    screen.querySelector('#sv-btn-two')?.addEventListener('click', () => {
      if (!elig.cannotVote) recordVote(2);
    });
    screen.querySelector('#sv-cancel').onclick = () => { activeVoteContext = null; navigate('day'); };
  };

  draw();
  root.appendChild(screen);
}

// Comprehensive Script-Filtered Day Event Logger
function openDayEventLoggerModal() {
  const s = store.state;
  let showAll = false;
  let selectedType = null;
  let selectedActor = s.seats[0]?.seatIndex ?? 0;
  let selectedTarget = '';

  const ALL_DAY_EVENTS = [
    { id: 'slayer', role: 'slayer', label: 'Slayer Shot (Resolves Kill)' },
    { id: 'gossip', role: 'gossip', label: 'Gossip Public Statement' },
    { id: 'savant', role: 'savant', label: 'Savant Private Visit' },
    { id: 'artist', role: 'artist', label: 'Artist Yes/No Question' },
    { id: 'fisherman', role: 'fisherman', label: 'Fisherman Advice Visit' },
    { id: 'juggler', role: 'juggler', label: 'Juggler Day-1 Guesses' },
    { id: 'alsaahir', role: 'alsaahir', label: 'Alsaahir Public Evil Guess' },
    { id: 'amnesiac', role: 'amnesiac', label: 'Amnesiac Ability Guess' },
    { id: 'cultleader', role: 'cultleader', label: 'Cult Leader Form Cult Vote' },
    { id: 'mutant', role: 'mutant', label: 'Mutant Madness Execution' },
    { id: 'cerenovus', role: 'cerenovus', label: 'Cerenovus Madness Execution' },
    { id: 'harpy', role: 'harpy', label: 'Harpy Madness Kill' },
    { id: 'goblin', role: 'goblin', label: 'Goblin Publicly Claimed' },
    { id: 'mezepheles', role: 'mezepheles', label: 'Mezepheles Secret Word Spoken' },
    { id: 'puzzlemaster', role: 'puzzlemaster', label: 'Puzzlemaster Guesses Drunk' },
    { id: 'damsel', role: 'damsel', label: 'Minion Guesses Damsel' },
    { id: 'klutz', role: 'klutz', label: 'Klutz Death Pick' },
    { id: 'moonchild', role: 'moonchild', label: 'Moonchild Death Pick' },
    { id: 'tinker', role: 'tinker', label: 'Kill Tinker Now' },
    { id: 'psychopath', role: 'psychopath', label: 'Psychopath Day Kill' },
    { id: 'wizard', role: 'wizard', label: 'Wizard Wish Made' },
    { id: 'yaggababble', role: 'yaggababble', label: 'Yaggababble Phrase Spoken (+1)' },
    { id: 'cacklejack', role: 'cacklejack', label: 'Cacklejack Picks Immune (Not Me)' },
    { id: 'gangster', role: 'gangster', label: 'Gangster Neighbor Kill' },
    { id: 'matron', role: 'matron', label: 'Matron Swap Seats' },
    { id: 'gunslinger', role: 'gunslinger', label: 'Gunslinger Kill Voter' },
    { id: 'butcher', role: 'butcher', label: 'Butcher 2nd Nomination' },
    { id: 'judge', role: 'judge', label: 'Judge Force Pass/Fail' },
    { id: 'doomsayer', role: 'doomsayer', label: 'Doomsayer Alignment Sacrifice' },
    { id: 'duchess', role: 'duchess', label: 'Duchess Visitor Signup' },
    { id: 'fiddler', role: 'fiddler', label: 'Fiddler Endgame Duel' },
    { id: 'hellslibrarian', role: 'hellslibrarian', label: 'Hell\'s Librarian Penalty' },
    { id: 'angel', role: 'angel', label: 'Angel Something Bad' },
    { id: 'bigwig', role: 'bigwig', label: 'Big Wig Kill Defender (Non-Exec)' },
    { id: 'godofug', role: 'godofug', label: 'Pass God of Ug Hat' },
    { id: 'zenomancer', role: 'zenomancer', label: 'Zenomancer Goal Achieved' },
    { id: 'note', role: null, label: 'General Day Note' }
  ];

  const draw = () => {
    const activeIds = new Set([
      ...(s.script.charIds || []),
      ...(s.fabledIds || []),
      ...(s.loricIds || []),
      ...s.seats.map((x) => x.trueCharacterId).filter(Boolean),
      ...s.seats.map((x) => x.boffinGrantedAbilityId).filter(Boolean)
    ]);
    const filtered = showAll ? ALL_DAY_EVENTS : ALL_DAY_EVENTS.filter((e) => !e.role || activeIds.has(e.role));
    if (!selectedType || !filtered.some((e) => e.id === selectedType)) {
      selectedType = filtered[0]?.id || 'note';
    }

    const flagLabels = {
      gossip: 'Public Statement is TRUE (triggers night kill)',
      alsaahir: 'Alsaahir guessed ALL Minions & Demons correctly (Good wins)',
      cultleader: 'All Good players agreed to join the Cult (Cult Leader team wins)',
      klutz: 'Target registers as Evil (e.g. Recluse / Faux Paw misregistration)'
    };

    const existingGuesses = s.dayState.jugglerGuesses || [];
    const jugglerRowsHtml = selectedType === 'juggler' ? `
      <div class="card" style="margin-top:8px;padding:8px;">
        <small class="muted">Up to 5 Juggler Day-1 Guesses (Player → Character):</small>
        ${Array.from({ length: 5 }, (_, i) => {
          const prev = existingGuesses[i];
          return `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:4px;">
              <select id="jug-s-${i}" style="min-height:32px;padding:2px 6px;">
                <option value="">-- Player #${i + 1} --</option>
                ${s.seats.map((x) => `<option value="${x.seatIndex}" ${prev?.seatIndex === x.seatIndex ? 'selected' : ''}>${escapeHtml(x.name)}</option>`).join('')}
              </select>
              <select id="jug-c-${i}" style="min-height:32px;padding:2px 6px;">
                <option value="">-- Character --</option>
                ${s.script.charIds.map((cid) => `<option value="${cid}" ${prev?.charId === cid ? 'selected' : ''}>${escapeHtml(getCharDef(s.script, cid)?.name || cid)}</option>`).join('')}
              </select>
            </div>
          `;
        }).join('')}
      </div>
    ` : '';

    openModal({
      title: 'Log Day Event',
      bodyHtml: `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <small class="muted">Showing ${showAll ? 'all' : 'script-relevant'} events</small>
          <label style="font-size:12px;"><input id="de-all" type="checkbox" ${showAll ? 'checked' : ''} style="min-height:auto;" /> Show All Events</label>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <select id="de-type">
            ${filtered.map((e) => `<option value="${e.id}" ${selectedType === e.id ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
          </select>
          <select id="de-seat">
            ${s.seats.map((x) => `<option value="${x.seatIndex}" ${Number(selectedActor) === x.seatIndex ? 'selected' : ''}>${escapeHtml(x.name)}${s.mode === 'st' && x.trueCharacterId ? ` (${escapeHtml(getCharDef(s.script, x.trueCharacterId)?.name || '')})` : ''}</option>`).join('')}
          </select>
        </div>
        <select id="de-target" style="width:100%;margin-top:8px;">
          <option value="">-- Target Player (if applicable) --</option>
          ${s.seats.map((x) => `<option value="${x.seatIndex}" ${String(selectedTarget) === String(x.seatIndex) ? 'selected' : ''}>${escapeHtml(x.name)}</option>`).join('')}
        </select>
        ${jugglerRowsHtml}
        <textarea id="de-txt" rows="3" placeholder="Details / statement..." style="width:100%;margin-top:8px;"></textarea>
        <label style="display:flex;align-items:center;gap:6px;margin-top:6px;">
          <input id="de-flag" type="checkbox" style="min-height:auto;" /> ${escapeHtml(flagLabels[selectedType] || 'Trigger / Statement True / Success')}
        </label>
      `,
      footerHtml: `<button id="de-save" class="btn btn-primary">Record &amp; Apply</button>`,
      onMount: (m) => {
        m.querySelector('#de-all').onchange = (e) => { showAll = e.target.checked; draw(); };
        m.querySelector('#de-type').onchange = (e) => { selectedType = e.target.value; draw(); };
        m.querySelector('#de-seat').onchange = (e) => { selectedActor = Number(e.target.value); };
        m.querySelector('#de-target').onchange = (e) => { selectedTarget = e.target.value; };
        m.querySelector('#de-save').onclick = () => {
          const type = m.querySelector('#de-type').value;
          const seatIdx = Number(m.querySelector('#de-seat').value);
          const tgtRaw = m.querySelector('#de-target').value;
          const tgtIdx = tgtRaw === '' ? null : Number(tgtRaw);
          const txt = m.querySelector('#de-txt').value.trim();
          const flag = m.querySelector('#de-flag').checked;

          if (['damsel', 'klutz', 'moonchild', 'slayer', 'psychopath', 'gangster', 'gunslinger', 'doomsayer', 'harpy', 'bigwig', 'matron'].includes(type) && tgtIdx == null) {
            return showToast('Please select a Target Player for this event.');
          }

          const collectedGuesses = [];
          if (type === 'juggler') {
            for (let i = 0; i < 5; i++) {
              const sVal = m.querySelector(`#jug-s-${i}`)?.value;
              const cVal = m.querySelector(`#jug-c-${i}`)?.value;
              if (sVal !== '' && sVal != null && cVal) {
                collectedGuesses.push({ seatIndex: Number(sVal), charId: cVal });
              }
            }
          }

          let winCheck = null;
          const outMessages = [];

          store.commit((d) => {
            const actorSeat = d.seats[seatIdx];
            const targetSeat = tgtIdx != null ? d.seats[tgtIdx] : null;

            const collectKillEvents = (evList = []) => {
              for (const ev of evList) {
                if (ev.message) outMessages.push(ev.message);
                if (ev.type === 'WIN_TRIGGER') {
                  winCheck = { team: ev.team, reason: ev.reason, hereticFlipped: ev.hereticFlipped };
                }
              }
            };

            if (type === 'yaggababble') {
              d.nightState.yaggababblePhrasesToday += 1;
            } else if (type === 'gossip') {
              d.nightState.gossipStatementTrue = Boolean(flag);
              d.nightState.gossipStatementText = txt;
              outMessages.push(flag ? 'Gossip statement marked TRUE — will kill tonight!' : 'Gossip statement logged as FALSE.');
            } else if (type === 'juggler') {
              d.dayState.jugglerGuesses = collectedGuesses;
              outMessages.push(`Saved ${collectedGuesses.length} Juggler guess(es) for Night 2!`);
            } else if (type === 'moonchild' && targetSeat) {
              d.nightState.moonchildTargetSeat = targetSeat.seatIndex;
              targetSeat.reminders.push({
                uid: `moon_pick_${Date.now()}`,
                text: 'Moonchild Pick',
                sourceChar: 'moonchild',
                expires: 'dawn',
                color: '#ef4444'
              });
              outMessages.push(`Moonchild picked ${targetSeat.name} — resolves tonight!`);
            } else if (type === 'klutz' && targetSeat) {
              const res = resolveKlutzPick(d, actorSeat, targetSeat, { forceMisregisterEvil: flag });
              collectKillEvents(res.events);
            } else if (type === 'damsel' && targetSeat) {
              const res = resolveDamselGuess(d, actorSeat, targetSeat);
              collectKillEvents(res.events);
            } else if (type === 'alsaahir') {
              const res = resolveAlsaahirGuess(d, actorSeat, { isCorrect: flag });
              collectKillEvents(res.events);
            } else if (type === 'cultleader') {
              const active = seatHasCharacterOrAbility(d, actorSeat, 'cultleader') && hasAbility(d, actorSeat, 'cultleader');
              if (!active) {
                outMessages.push(`${actorSeat.name} is droisoned — Cult Leader vote has no effect!`);
              } else if (flag) {
                const win = applyHereticInversion(d, {
                  team: actorSeat.alignment,
                  reason: `Cult Leader (${actorSeat.name}) united all Good players in their cult!`
                });
                winCheck = win;
                outMessages.push(`Cult Leader wins for ${win.team.toUpperCase()}!`);
              } else {
                outMessages.push('Cult vote failed — game continues.');
              }
            } else if (type === 'tinker') {
              const k = attemptKill(d, actorSeat, { cause: 'tinker' });
              collectKillEvents(k.events);
              if (!winCheck) winCheck = checkWinConditions(d);
            } else if (type === 'slayer' && targetSeat) {
              const res = resolveSlayerShot(d, actorSeat, targetSeat);
              collectKillEvents(res.events);
              if (!winCheck) winCheck = checkWinConditions(d);
            } else if (['psychopath', 'gangster', 'gunslinger', 'doomsayer', 'harpy'].includes(type) && targetSeat) {
              const k = attemptKill(d, targetSeat, { cause: type, sourceSeat: actorSeat });
              collectKillEvents(k.events);
              if (!winCheck) winCheck = checkWinConditions(d);
            } else if (type === 'mutant' || type === 'cerenovus') {
              const res = resolveDayExecution(d, actorSeat, actorSeat);
              collectKillEvents(res.outcomes);
              if (!winCheck) winCheck = checkWinConditions(d);
            } else if (type === 'bigwig' && targetSeat) {
              const k = bigWigKillDefender(d, targetSeat);
              collectKillEvents(k.events);
              if (!winCheck) winCheck = checkWinConditions(d);
            } else if (type === 'matron' && targetSeat) {
              matronSwapSeats(d, seatIdx, tgtIdx);
            } else if (type === 'goblin') {
              actorSeat.reminders.push({ uid: `gob_${Date.now()}`, text: 'Claimed', sourceChar: 'goblin', expires: 'dusk', color: '#ef4444' });
            } else if (type === 'mezepheles' && targetSeat) {
              targetSeat.reminders.push({ uid: `mez_${Date.now()}`, text: 'Turns Evil', sourceChar: 'mezepheles', expires: 'permanent', color: '#ef4444' });
            } else if (type === 'cacklejack' && targetSeat) {
              targetSeat.reminders.push({ uid: `cack_${Date.now()}`, text: 'Not Me', sourceChar: 'cacklejack', expires: 'dawn', color: '#eab308' });
            } else if (type === 'godofug' && targetSeat) {
              for (const x of d.seats) x.reminders = x.reminders.filter((r) => r.text !== 'Ug Hat');
              targetSeat.reminders.push({ uid: `ug_${Date.now()}`, text: 'Ug Hat', sourceChar: 'godofug', expires: 'permanent', color: '#a855f7' });
            } else if (type === 'artist' || type === 'fisherman' || type === 'puzzlemaster' || type === 'wizard') {
              const label = type === 'wizard' ? 'Wish Used' : type === 'puzzlemaster' ? 'Guess Used' : 'No Ability';
              actorSeat.reminders.push({ uid: `${type}_${Date.now()}`, text: label, sourceChar: type, expires: 'permanent', color: '#3b82f6' });
            }

            const summary = `[D${d.dayNumber} ${type.toUpperCase()}] ${actorSeat?.name}${targetSeat ? ` -> ${targetSeat.name}` : ''}${type === 'juggler' ? ` (${collectedGuesses.length} guesses)` : ''}: ${txt}${flag ? ' (TRUE/HIT)' : ''}`;
            d.dayState.dayEvents.push(summary);
            logTimeline(d, { phaseLabel: `Day ${d.dayNumber}`, seatIndex: seatIdx, kind: 'day_action', text: summary });
          });

          closeModal();
          if (outMessages.length) showToast(outMessages.join(' • '), 4500);
          if (winCheck) openEndGameModal(winCheck);
          else navigate('day');
        };
      }
    });
  };
  draw();
}

function renderGrimRevealScreen(root) {
  const s = store.state;
  if (!s) return navigate('menu');
  const beats = generateGrimReveal(s);

  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';
  wrap.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h2 style="margin:0;">📖 Grim Reveal Script</h2>
      <div style="display:flex;gap:8px;">
        <button id="rev-copy" class="btn btn-sm btn-ghost">📋 Copy Text</button>
        <button id="rev-done" class="btn btn-sm btn-primary">Main Menu →</button>
      </div>
    </div>
    <div class="reveal-timeline">
      ${beats.map((b) => `
        <div class="reveal-beat ${b.isClimax ? 'final-climax' : ''}">
          <strong>${escapeHtml(b.title)}</strong>
          <div style="white-space:pre-line;margin-top:4px;">${escapeHtml(b.body)}</div>
        </div>
      `).join('')}
    </div>
  `;

  wrap.querySelector('#rev-copy').onclick = async () => {
    const plain = beats.map((b) => `### ${b.title}\n${b.body}`).join('\n\n');
    try {
      await navigator.clipboard.writeText(plain);
      showToast('Grim Reveal copied to clipboard!');
    } catch {
      showToast('Copy failed.');
    }
  };
  wrap.querySelector('#rev-done').onclick = () => navigate('menu');
  root.appendChild(wrap);
}