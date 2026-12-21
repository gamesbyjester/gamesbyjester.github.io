import { store } from '../state.js';
import { getCharDef } from '../scriptLoader.js';
import { validateBagSetup, generateRandomBag, buildVirtualBagTokens, getValidDemonBluffs } from '../bagLogic.js';
import { bindIconImg } from '../icons.js';
import { isFabledActive, isLoricActive, recomputeAuras } from '../engine.js';
import { registerScreen, navigate, showToast, openModal, closeModal, escapeHtml } from './router.js';

export function registerBagScreens() {
  registerScreen('bag', renderBagBuilder);
  registerScreen('vbag', renderVirtualBag);
  registerScreen('rbag', renderRealBag);
}

function renderBagBuilder(root) {
  const s = store.state;
  if (!s) return navigate('menu');
  let dismissBanner = false;

  const layout = document.createElement('div');
  layout.className = 'bag-layout';

  const draw = () => {
    const state = store.state;
    const validation = validateBagSetup(state);
    const counts = state.bagConfig.counts || {};
    const lilMonstaOn = Boolean(state.bagConfig.lilMonstaActive);
    const pinned = new Set(state.bagConfig.pinnedIds || []);
    const teams = ['townsfolk', 'outsider', 'minion', 'demon'];

    const rosterHtml = teams.map((team) =>
      '<div>' +
        `<h4 style="margin:0 0 6px 0;text-transform:capitalize;">${team}s (${validation.selected[team]})</h4>` +
        `<div class="bag-team-grid" data-team-grid="${team}"></div>` +
      '</div>'
    ).join('');

    const exp = validation.expected;
    const hasDrunk = (counts.drunk || 0) > 0;
    const hasLunatic = (counts.lunatic || 0) > 0;
    const hasMarionette = (counts.marionette || 0) > 0;
    const hasAlchemist = (counts.alchemist || 0) > 0;
    const hasBoffin = (counts.boffin || 0) > 0;

    const warnHtml = (!dismissBanner && validation.warnings.length > 0)
      ? '<div class="banner banner-warn" style="flex-direction:column;align-items:stretch;">' +
          validation.warnings.map((w) => `<div>⚠ ${escapeHtml(w)}</div>`).join('') +
          '<button id="bag-warn-dismiss" class="btn btn-sm btn-ghost" style="align-self:flex-end;">Dismiss</button>' +
        '</div>'
      : '';

    const drunkOptsHtml = hasDrunk
      ? state.script.charIds
          .filter((id) => getCharDef(state.script, id)?.team === 'townsfolk' && !(counts[id] > 0))
          .map((id) => `<option value="${id}" ${state.bagConfig.drunkPerceivedIds?.[0] === id ? 'selected' : ''}>${escapeHtml(getCharDef(state.script, id)?.name)}</option>`)
          .join('')
      : '';

    const lunaticOptsHtml = hasLunatic
      ? state.script.charIds
          .filter((id) => getCharDef(state.script, id)?.team === 'demon')
          .map((id) => `<option value="${id}" ${state.bagConfig.lunaticDemonId === id ? 'selected' : ''}>${escapeHtml(getCharDef(state.script, id)?.name)}</option>`)
          .join('')
      : '';

    const marioOptsHtml = hasMarionette
      ? state.script.charIds
          .filter((id) => ['townsfolk', 'outsider'].includes(getCharDef(state.script, id)?.team) && !(counts[id] > 0))
          .map((id) => `<option value="${id}" ${state.bagConfig.marionettePerceivedId === id ? 'selected' : ''}>${escapeHtml(getCharDef(state.script, id)?.name)}</option>`)
          .join('')
      : '';

    const alchOptsHtml = hasAlchemist
      ? state.script.charIds
          .filter((id) => getCharDef(state.script, id)?.team === 'minion')
          .map((id) => `<option value="${id}" ${state.bagConfig.alchemistMinionId === id ? 'selected' : ''}>${escapeHtml(getCharDef(state.script, id)?.name)}</option>`)
          .join('')
      : '';

    const boffinOptsHtml = hasBoffin
      ? state.script.charIds
          .filter((id) => ['townsfolk', 'outsider'].includes(getCharDef(state.script, id)?.team))
          .map((id) => `<option value="${id}" ${state.bagConfig.boffinGoodId === id ? 'selected' : ''}>${escapeHtml(getCharDef(state.script, id)?.name)}</option>`)
          .join('')
      : '';

    const expOText = exp.arbitraryO ? '?' : (exp.minO === exp.maxO ? `${exp.minO}` : `${exp.minO}-${exp.maxO}`);
    const expMText = exp.minM === exp.maxM ? `${exp.minM}` : `${exp.minM}-${exp.maxM}`;
    const expDText = exp.minD === exp.maxD ? `${exp.minD}` : `${exp.minD}-${exp.maxD}`;

    layout.innerHTML = `
      <div class="bag-roster">${rosterHtml}</div>
      <aside class="bag-summary">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>Bag Summary</strong>
          <button id="bag-back" class="btn btn-sm btn-ghost">← Grim</button>
        </div>

        <div class="card" style="padding:8px;font-size:12px;">
          <div>Non-Travellers: <strong>${validation.nonTravellerCount}</strong> (Selected: <strong>${validation.selected.total}</strong>)</div>
          <div>Expected Bag O/M/D: <strong>${expOText} / ${expMText} / ${expDText}</strong></div>
          ${exp.inPlayMinions !== exp.maxM ? `<div class="muted">In-Play Minions N1: <strong>${exp.inPlayMinions}</strong></div>` : ''}
        </div>

        ${warnHtml}

        ${hasDrunk ? `<label><small class="muted">Drunk thinks they are:</small><select id="bag-drunk-sel" style="width:100%;">${drunkOptsHtml}</select></label>` : ''}
        ${hasLunatic ? `<label><small class="muted">Lunatic Demon token:</small><select id="bag-lunatic-sel" style="width:100%;">${lunaticOptsHtml}</select></label>` : ''}
        ${hasMarionette ? `<label><small class="muted">Marionette perceived token:</small><select id="bag-marionette-sel" style="width:100%;"><option value="">Auto (Not-in-play Townsfolk)</option>${marioOptsHtml}</select></label>` : ''}
        ${hasAlchemist ? `<label><small class="muted">Alchemist Minion (optional):</small><select id="bag-alch-sel" style="width:100%;"><option value="">Pick Night 1</option>${alchOptsHtml}</select></label>` : ''}
        ${hasBoffin ? `<label><small class="muted">Boffin Good Ability (optional):</small><select id="bag-boffin-sel" style="width:100%;"><option value="">Pick Night 1</option>${boffinOptsHtml}</select></label>` : ''}

        <button id="bag-shuffle" class="btn btn-sm btn-primary">🎲 Shuffle / Random Bag</button>
        <button id="bag-clear" class="btn btn-sm btn-ghost">Clear All</button>

        <div style="margin-top:auto;display:flex;flex-direction:column;gap:6px;">
          <button id="bag-virtual" class="btn btn-good">👜 Virtual Bag</button>
          <button id="bag-real" class="btn btn-green">🤝 Real Bag</button>
        </div>
      </aside>
    `;

    for (const team of teams) {
      const grid = layout.querySelector(`[data-team-grid="${team}"]`);
      const chars = state.script.charIds.map((id) => getCharDef(state.script, id)).filter((c) => c?.team === team);
      for (const c of chars) {
        const isLM = c.id === 'lilmonsta';
        const qty = counts[c.id] || 0;
        const isSelected = isLM ? lilMonstaOn : qty > 0;
        const isPinned = pinned.has(c.id);
        const card = document.createElement('div');
        card.className = `bag-char-card ${isSelected ? 'selected' : ''}`;
        const img = document.createElement('img');
        bindIconImg(img, c, null);
        card.appendChild(img);

        const info = document.createElement('div');
        info.className = 'bag-char-info';
        const countLabel = isLM
          ? (lilMonstaOn ? 'Active (0 in bag, +1M)' : 'Tap to activate')
          : (qty > 0 ? `×${qty}` : 'Tap to add');
        info.innerHTML = `<div class="bag-char-name">${escapeHtml(c.name)}</div><div class="bag-char-count">${countLabel}</div>`;
        card.appendChild(info);

        const pinBtn = document.createElement('button');
        pinBtn.className = `btn btn-sm ${isPinned ? 'btn-warn' : 'btn-ghost'}`;
        pinBtn.textContent = '📌';
        pinBtn.title = 'Pin for Shuffle';
        pinBtn.onclick = (e) => {
          e.stopPropagation();
          store.commit((d) => {
            if (isLM) {
              d.bagConfig.lilMonstaActive = !d.bagConfig.lilMonstaActive;
              return;
            }
            const pArr = d.bagConfig.pinnedIds;
            if (pArr.includes(c.id)) d.bagConfig.pinnedIds = pArr.filter((x) => x !== c.id);
            else {
              pArr.push(c.id);
              if (!d.bagConfig.counts[c.id]) d.bagConfig.counts[c.id] = 1;
            }
          });
          draw();
        };
        card.appendChild(pinBtn);

        card.onclick = () => {
          store.commit((d) => {
            if (isLM) {
              d.bagConfig.lilMonstaActive = !d.bagConfig.lilMonstaActive;
              delete d.bagConfig.counts.lilmonsta;
              return;
            }
            const cur = d.bagConfig.counts[c.id] || 0;
            if (cur === 0) d.bagConfig.counts[c.id] = 1;
            else if (['villageidiot', 'legion', 'riot', 'actor'].includes(c.id) || isLoricActive(d, 'pope') || (d.bagConfig.counts.atheist > 0)) {
              d.bagConfig.counts[c.id] = cur >= 3 && c.id === 'villageidiot' ? 0 : cur + 1;
            } else {
              d.bagConfig.counts[c.id] = 0;
            }
          });
          draw();
        };
        grid.appendChild(card);
      }
    }

    layout.querySelector('#bag-back').onclick = () => navigate('grim');
    layout.querySelector('#bag-warn-dismiss')?.addEventListener('click', () => { dismissBanner = true; draw(); });
    layout.querySelector('#bag-drunk-sel')?.addEventListener('change', (e) => {
      store.commit((d) => { d.bagConfig.drunkPerceivedIds = [e.target.value]; });
    });
    layout.querySelector('#bag-lunatic-sel')?.addEventListener('change', (e) => {
      store.commit((d) => { d.bagConfig.lunaticDemonId = e.target.value; });
    });
    layout.querySelector('#bag-marionette-sel')?.addEventListener('change', (e) => {
      store.commit((d) => { d.bagConfig.marionettePerceivedId = e.target.value || null; });
    });
    layout.querySelector('#bag-alch-sel')?.addEventListener('change', (e) => {
      store.commit((d) => { d.bagConfig.alchemistMinionId = e.target.value || null; });
      draw();
    });
    layout.querySelector('#bag-boffin-sel')?.addEventListener('change', (e) => {
      store.commit((d) => { d.bagConfig.boffinGoodId = e.target.value || null; });
      draw();
    });

    layout.querySelector('#bag-shuffle').onclick = () => {
      store.commit((d) => { d.bagConfig.counts = generateRandomBag(d); });
      dismissBanner = false;
      draw();
    };
    layout.querySelector('#bag-clear').onclick = () => {
      store.commit((d) => { d.bagConfig.counts = {}; d.bagConfig.pinnedIds = []; d.bagConfig.lilMonstaActive = false; });
      draw();
    };
    layout.querySelector('#bag-virtual').onclick = () => {
      if (isLoricActive(store.state, 'tor')) {
        showToast('Tor Loric active: Players do not see tokens — assign seats directly on Grim or via Real Bag.');
        return;
      }
      const v = validateBagSetup(store.state);
      if (v.selected.total !== v.nonTravellerCount || v.nonTravellerCount === 0) {
        showToast(`Bag must have exactly ${v.nonTravellerCount} tokens (currently ${v.selected.total}) to start Virtual Bag!`);
        return;
      }
      navigate('vbag', { playerLocked: true });
    };
    layout.querySelector('#bag-real').onclick = () => navigate('rbag');
  };

  draw();
  root.appendChild(layout);
}

// Virtual Bag: Tapping any dot draws that dot's shuffled token + enforces bidirectional Marionette/Demon adjacency
function renderVirtualBag(root) {
  const s = store.state;
  const { nonTravSeats, bagTokens } = buildVirtualBagTokens(s);
  if (nonTravSeats.length === 0 || bagTokens.length !== nonTravSeats.length) {
    showToast('Token count mismatch with seated non-Travellers — adjust bag first.');
    return navigate('bag');
  }

  let cursor = 0;
  let stepStage = 'pass';
  let remainingDots = bagTokens.map((t) => t.dotId);
  const drawnBySeat = {};
  let activeDrawnToken = null;
  let needsMinionSwapFallback = false;

  const isAdjacentSeat = (idxA, idxB) => {
    const posA = nonTravSeats.findIndex((x) => x.seatIndex === idxA);
    const posB = nonTravSeats.findIndex((x) => x.seatIndex === idxB);
    if (posA < 0 || posB < 0) return false;
    const diff = Math.abs(posA - posB);
    return diff === 1 || diff === nonTravSeats.length - 1;
  };

  const swapPoolTokens = (idxA, idxB) => {
    const tokA = bagTokens[idxA];
    const tokB = bagTokens[idxB];
    if (!tokA || !tokB || idxA === idxB) return tokA;
    const dotA = tokA.dotId;
    tokA.dotId = tokB.dotId;
    tokB.dotId = dotA;
    bagTokens[idxA] = tokB;
    bagTokens[idxB] = tokA;
    return tokB;
  };

  const pickDotToken = (seatIdx, dotId) => {
    let tokenIdx = bagTokens.findIndex((t) => t.dotId === dotId);
    if (tokenIdx < 0) tokenIdx = 0;
    let chosen = bagTokens[tokenIdx];

    const isDemonTok = (t) => getCharDef(s.script, t?.trueId)?.team === 'demon';
    const remainingPool = bagTokens.filter((t) => remainingDots.includes(t.dotId));
    const marioRem = remainingPool.find((t) => t.trueId === 'marionette');
    const demonRem = remainingPool.find((t) => isDemonTok(t));
    const demonEntry = Object.entries(drawnBySeat).find(([, tok]) => isDemonTok(tok));
    const marioEntry = Object.entries(drawnBySeat).find(([, tok]) => tok.trueId === 'marionette');

    if (nonTravSeats.length >= 3) {
      if (marioRem && demonEntry) {
        const demonSeatIdx = Number(demonEntry[0]);
        const adj = isAdjacentSeat(seatIdx, demonSeatIdx);
        const undrawnAdj = nonTravSeats.filter((x) => !drawnBySeat[x.seatIndex] && isAdjacentSeat(x.seatIndex, demonSeatIdx));
        if (adj && undrawnAdj.length <= 1 && chosen.trueId !== 'marionette') {
          chosen = swapPoolTokens(tokenIdx, bagTokens.indexOf(marioRem));
        } else if (!adj && chosen.trueId === 'marionette' && undrawnAdj.length >= 1) {
          const alt = remainingPool.find((t) => t.trueId !== 'marionette');
          if (alt) chosen = swapPoolTokens(tokenIdx, bagTokens.indexOf(alt));
        }
      }

      if (demonRem && marioEntry) {
        const marioSeatIdx = Number(marioEntry[0]);
        const adj = isAdjacentSeat(seatIdx, marioSeatIdx);
        const undrawnAdj = nonTravSeats.filter((x) => !drawnBySeat[x.seatIndex] && isAdjacentSeat(x.seatIndex, marioSeatIdx));
        if (adj && undrawnAdj.length <= 1 && !isDemonTok(chosen)) {
          chosen = swapPoolTokens(tokenIdx, bagTokens.indexOf(demonRem));
        } else if (!adj && isDemonTok(chosen) && undrawnAdj.length >= 1) {
          const alt = remainingPool.find((t) => !isDemonTok(t));
          if (alt) chosen = swapPoolTokens(tokenIdx, bagTokens.indexOf(alt));
        }
      }

      if (!demonEntry && !marioEntry && marioRem && demonRem) {
        const seatHasUndrawnNeighbor = nonTravSeats.some(
          (x) => !drawnBySeat[x.seatIndex] && x.seatIndex !== seatIdx && isAdjacentSeat(x.seatIndex, seatIdx)
        );
        if (!seatHasUndrawnNeighbor && (chosen.trueId === 'marionette' || isDemonTok(chosen))) {
          const alt = remainingPool.find((t) => t.trueId !== 'marionette' && !isDemonTok(t));
          if (alt) chosen = swapPoolTokens(tokenIdx, bagTokens.indexOf(alt));
        }
      }
    }

    remainingDots = remainingDots.filter((x) => x !== dotId);
    drawnBySeat[seatIdx] = chosen;
    return chosen;
  };

  const screen = document.createElement('div');
  screen.className = 'vbag-screen';

  const draw = () => {
    const currentSeat = nonTravSeats[cursor];

    if (stepStage === 'done_st') {
      screen.innerHTML = `
        <div></div>
        <div class="vbag-reveal-card">
          <h2>All Tokens Drawn!</h2>
          <p>Pass the device back to the <strong>Storyteller</strong>.</p>
          <div id="vbag-st-slider" class="slide-track" style="margin-top:10px;">
            <span>Slide to Return to Grimoire →</span>
            <div class="slide-thumb">»</div>
          </div>
        </div>
        <div></div>
      `;
      attachSlideHandler(screen.querySelector('#vbag-st-slider'), () => {
        store.commit((d) => {
          for (const seat of nonTravSeats) {
            const assigned = drawnBySeat[seat.seatIndex];
            if (!assigned) continue;
            const target = d.seats[seat.seatIndex];
            target.trueCharacterId = assigned.trueId;
            target.perceivedCharacterId = assigned.perceivedId;
            target.alignment = assigned.alignment;
            target.bountyHunterEvil = Boolean(assigned.bountyHunterEvil);
            if (assigned.bountyHunterEvil) {
              target.needsBountyHunterEvilWake = true;
              target.characterHistory.push('Started EVIL via Bounty Hunter');
            }
            target.characterHistory.push(`Drew ${assigned.perceivedId} (True: ${assigned.trueId})`);
            if (assigned.trueId === 'drunk') {
              target.reminders.push({ uid: `drk_${seat.seatIndex}`, text: 'Is The Drunk', sourceChar: 'drunk', expires: 'permanent', color: '#eab308' });
            } else if (assigned.trueId === 'marionette') {
              target.reminders.push({ uid: `mar_${seat.seatIndex}`, text: 'Is The Marionette', sourceChar: 'marionette', expires: 'permanent', color: '#ef4444' });
            } else if (assigned.trueId === 'lunatic') {
              target.reminders.push({ uid: `lun_${seat.seatIndex}`, text: 'Is The Lunatic', sourceChar: 'lunatic', expires: 'permanent', color: '#eab308' });
            }
          }
          const marioSeat = d.seats.find((x) => x.trueCharacterId === 'marionette');
          const demonSeat = d.seats.find((x) => getCharDef(d.script, x.trueCharacterId)?.team === 'demon');
          if (marioSeat && demonSeat && !isAdjacentSeat(marioSeat.seatIndex, demonSeat.seatIndex)) {
            needsMinionSwapFallback = true;
          }
          const xaanSeat = d.seats.find((x) => x.trueCharacterId === 'xaan');
          if (xaanSeat) {
            d.specialState.xaanNight = d.seats.filter((x) => getCharDef(d.script, x.trueCharacterId)?.team === 'outsider').length;
          }
          recomputeAuras(d);
        });
        if (needsMinionSwapFallback) {
          showToast('Marionette did not land next to Demon — adjust seats or swap a neighbor on Grim!', 5000);
        }
        navigate('grim');
        openBluffsPromptModal();
      });
      return;
    }

    if (stepStage === 'pass') {
      screen.innerHTML = `
        <div class="muted">Virtual Bag (${cursor + 1} / ${nonTravSeats.length})</div>
        <div class="vbag-reveal-card">
          <div style="font-size:38px;">👜</div>
          <h1 style="margin:0;">Pass to ${escapeHtml(currentSeat.name)}</h1>
          <p class="muted">Make sure nobody else can see your screen.</p>
          <button id="vb-ready" class="btn btn-primary btn-lg">I am ${escapeHtml(currentSeat.name)} →</button>
        </div>
        <div class="muted" style="font-size:11px;">Top bar &amp; Undo locked while drawing</div>
      `;
      screen.querySelector('#vb-ready').onclick = () => { stepStage = 'pick'; draw(); };
      return;
    }

    if (stepStage === 'pick') {
      const dotsHtml = remainingDots.map((dotId) => `<button class="vbag-blank-token" data-dot="${dotId}">✦</button>`).join('');
      screen.innerHTML = `
        <div><strong>${escapeHtml(currentSeat.name)}</strong> — Tap any token in the bag</div>
        <div class="vbag-felt">${dotsHtml}</div>
        <div class="muted">${remainingDots.length} tokens remaining</div>
      `;
      screen.querySelectorAll('[data-dot]').forEach((btn) => {
        btn.onclick = () => {
          const picked = Number(btn.dataset.dot);
          activeDrawnToken = pickDotToken(currentSeat.seatIndex, picked);
          stepStage = 'reveal';
          draw();
        };
      });
      return;
    }

    if (stepStage === 'reveal') {
      const assigned = activeDrawnToken;
      if (!assigned) {
        stepStage = 'done_st';
        draw();
        return;
      }
      const def = getCharDef(s.script, assigned.perceivedId) || {
        id: assigned.perceivedId,
        name: assigned.perceivedId || 'Unknown',
        team: 'townsfolk',
        ability: ''
      };
      const dispAlign = assigned.alignment === 'evil' && !assigned.bountyHunterEvil ? 'evil' : 'good';
      const teamLabel = (def.team || 'townsfolk').toUpperCase();
      const nextSeat = nonTravSeats[cursor + 1];
      const nextHint = nextSeat
        ? `Next: pass to ${escapeHtml(nextSeat.name)} (left)`
        : 'Final player — pass to ST next';

      screen.innerHTML = `
        <div><strong>${escapeHtml(currentSeat.name)}</strong></div>
        <div class="vbag-reveal-card">
          <img id="vb-rev-img" alt="" />
          <h2 style="margin:0;">${escapeHtml(def.name || assigned.perceivedId)}</h2>
          <span class="pill ${dispAlign === 'evil' ? 'pill-evil' : 'pill-good'}">${escapeHtml(teamLabel)}</span>
          <p style="margin:4px 0;font-size:13px;">${escapeHtml(def.ability || '')}</p>
          <button id="vb-confirm" class="btn btn-green btn-lg">Confirm &amp; Hide</button>
          <small class="muted">${nextHint}</small>
        </div>
        <div></div>
      `;
      bindIconImg(screen.querySelector('#vb-rev-img'), def, dispAlign);
      screen.querySelector('#vb-confirm').onclick = () => {
        activeDrawnToken = null;
        cursor++;
        stepStage = cursor >= nonTravSeats.length ? 'done_st' : 'pass';
        draw();
      };
    }
  };

  draw();
  root.appendChild(screen);
}

function renderRealBag(root) {
  const s = store.state;
  const counts = s.bagConfig.counts || {};
  const nonTravSeats = s.seats.filter((x) => !x.isTraveller);
  let stage = 'tokens_list';
  let activeSeatIdx = nonTravSeats[0]?.seatIndex ?? 0;

  const physicalTokens = [];
  const drunkQueue = [...(s.bagConfig.drunkPerceivedIds || [])];
  for (const [id, qty] of Object.entries(counts)) {
    if (id === 'lilmonsta') continue;
    for (let i = 0; i < qty; i++) {
      if (id === 'drunk') {
        const fakeId = drunkQueue.shift() || s.script.charIds.find((c) => getCharDef(s.script, c)?.team === 'townsfolk');
        physicalTokens.push({ id: fakeId, note: 'For Drunk' });
      } else if (id === 'lunatic') {
        const fakeD = s.bagConfig.lunaticDemonId || s.script.charIds.find((c) => getCharDef(s.script, c)?.team === 'demon');
        physicalTokens.push({ id: fakeD, note: 'For Lunatic' });
      } else if (id === 'marionette') {
        const fakeG = s.bagConfig.marionettePerceivedId || s.script.charIds.find((c) => getCharDef(s.script, c)?.team === 'townsfolk' && !(counts[c] > 0));
        physicalTokens.push({ id: fakeG, note: 'Good token (Marionette)' });
      } else {
        physicalTokens.push({ id, note: '' });
      }
    }
  }

  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';

  const draw = () => {
    const state = store.state;
    if (stage === 'tokens_list') {
      const tokensHtml = physicalTokens.map((t) => {
        const def = getCharDef(state.script, t.id);
        const title = escapeHtml(def?.name || t.id);
        const sub = escapeHtml(t.note || def?.team || '');
        return `<div class="card" style="padding:8px;"><strong>${title}</strong><br><small class="muted">${sub}</small></div>`;
      }).join('');

      wrap.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h2 style="margin:0;">Real Bag — Tokens to Put in Bag</h2>
          <button id="rb-back" class="btn btn-ghost">← Bag Builder</button>
        </div>
        <div class="bag-team-grid">${tokensHtml}</div>
        <button id="rb-continue" class="btn btn-primary btn-lg" style="margin-top:14px;">Continue to Assign Pulled Tokens →</button>
      `;
      wrap.querySelector('#rb-back').onclick = () => navigate('bag');
      wrap.querySelector('#rb-continue').onclick = () => { stage = 'assign_seats'; draw(); };
      return;
    }

    const activeSeat = state.seats[activeSeatIdx];
    const pulledPool = physicalTokens.map((t) => t.id);
    const uniquePool = [...new Set(pulledPool)];

    const seatButtonsHtml = nonTravSeats.map((seat) => {
      const cur = state.seats[seat.seatIndex].trueCharacterId;
      const cls = seat.seatIndex === activeSeatIdx ? 'btn-primary' : (cur ? 'btn-good' : 'btn-ghost');
      const roleSuffix = cur ? `(${escapeHtml(getCharDef(state.script, cur)?.name || cur)})` : '(Blank)';
      return `<button class="btn btn-sm ${cls}" data-rb-seat="${seat.seatIndex}">${escapeHtml(seat.name)} ${roleSuffix}</button>`;
    }).join('');

    const charButtonsHtml = uniquePool.map((cid) => {
      const cName = escapeHtml(getCharDef(state.script, cid)?.name || cid);
      return `<button class="bag-char-card" data-rb-char="${cid}"><div class="bag-char-info"><div class="bag-char-name">${cName}</div></div></button>`;
    }).join('');

    wrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <h2 style="margin:0;">Tap Seat &amp; Select Pulled Token</h2>
        <button id="rb-finish" class="btn btn-green">Finish Assignment →</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">${seatButtonsHtml}</div>
      <div class="card">
        <strong>Select character pulled by ${escapeHtml(activeSeat?.name)}:</strong>
        <div class="bag-team-grid" style="margin-top:8px;">${charButtonsHtml}</div>
      </div>
    `;

    wrap.querySelectorAll('[data-rb-seat]').forEach((b) => {
      b.onclick = () => { activeSeatIdx = Number(b.dataset.rbSeat); draw(); };
    });
    wrap.querySelectorAll('[data-rb-char]').forEach((b) => {
      b.onclick = () => {
        const cid = b.dataset.rbChar;
        const def = getCharDef(state.script, cid);
        store.commit((d) => {
          const seat = d.seats[activeSeatIdx];
          seat.trueCharacterId = cid;
          seat.perceivedCharacterId = cid;
          seat.alignment = def?.team === 'minion' || def?.team === 'demon' ? 'evil' : 'good';
        });
        const curPos = nonTravSeats.findIndex((x) => x.seatIndex === activeSeatIdx);
        activeSeatIdx = nonTravSeats[(curPos + 1) % nonTravSeats.length].seatIndex;
        draw();
      };
    });

    wrap.querySelector('#rb-finish').onclick = () => runPostRealBagPrompts();
  };

  draw();
  root.appendChild(wrap);
}

function runPostRealBagPrompts() {
  const s = store.state;
  const counts = s.bagConfig.counts || {};

  const drunkCount = counts.drunk || 0;
  const currentDrunks = s.seats.filter((x) => x.trueCharacterId === 'drunk').length;
  if (drunkCount > currentDrunks) {
    const validTowns = s.seats.filter((x) => getCharDef(s.script, x.trueCharacterId)?.team === 'townsfolk');
    const drunkBtnsHtml = validTowns.map((x) => {
      const rName = escapeHtml(getCharDef(s.script, x.trueCharacterId)?.name);
      return `<button class="btn btn-good" data-pd="${x.seatIndex}">${escapeHtml(x.name)} (${rName})</button>`;
    }).join('');

    return openModal({
      title: 'Pick a Player to be the Drunk',
      closeOnBackdrop: false,
      bodyHtml: `<div class="bag-team-grid">${drunkBtnsHtml}</div>`,
      onMount: (m) => {
        m.querySelectorAll('[data-pd]').forEach((b) => {
          b.onclick = () => {
            store.commit((d) => {
              const target = d.seats[Number(b.dataset.pd)];
              target.perceivedCharacterId = target.trueCharacterId;
              target.trueCharacterId = 'drunk';
              target.reminders.push({
                uid: `drk_${target.seatIndex}`,
                text: 'Is The Drunk',
                sourceChar: 'drunk',
                expires: 'permanent',
                color: '#eab308'
              });
            });
            closeModal();
            runPostRealBagPrompts();
          };
        });
      }
    });
  }

  if ((counts.lunatic || 0) > 0 && !s.seats.some((x) => x.trueCharacterId === 'lunatic')) {
    const demonHolders = s.seats.filter((x) => getCharDef(s.script, x.trueCharacterId)?.team === 'demon');
    if (demonHolders.length > 0) {
      const lunaticBtnsHtml = demonHolders.map((x) => {
        const rName = escapeHtml(getCharDef(s.script, x.trueCharacterId)?.name);
        return `<button class="btn btn-warn" data-plun="${x.seatIndex}">${escapeHtml(x.name)} (${rName})</button>`;
      }).join('');

      return openModal({
        title: 'Pick Which Demon Holder is the Lunatic',
        closeOnBackdrop: false,
        bodyHtml: `<div class="bag-team-grid">${lunaticBtnsHtml}</div>`,
        onMount: (m) => {
          m.querySelectorAll('[data-plun]').forEach((b) => {
            b.onclick = () => {
              store.commit((d) => {
                const target = d.seats[Number(b.dataset.plun)];
                target.perceivedCharacterId = target.trueCharacterId;
                target.trueCharacterId = 'lunatic';
                target.alignment = 'good';
                target.reminders.push({
                  uid: `lun_${target.seatIndex}`,
                  text: 'Is The Lunatic',
                  sourceChar: 'lunatic',
                  expires: 'permanent',
                  color: '#eab308'
                });
              });
              closeModal();
              runPostRealBagPrompts();
            };
          });
        }
      });
    }
  }

  if ((counts.marionette || 0) > 0 && !s.seats.some((x) => x.trueCharacterId === 'marionette')) {
    const demonSeats = s.seats.filter((x) => getCharDef(s.script, x.trueCharacterId)?.team === 'demon');
    const n = s.seats.length;
    const neighborIdx = new Set();
    for (const d of demonSeats) {
      neighborIdx.add((d.seatIndex + 1) % n);
      neighborIdx.add((d.seatIndex - 1 + n) % n);
    }
    const validNeighbors = [...neighborIdx].map((i) => s.seats[i]).filter((x) => x && x.alignment === 'good');
    const candidates = validNeighbors.length ? validNeighbors : [...neighborIdx].map((i) => s.seats[i]).filter(Boolean);
    const marioBtnsHtml = candidates.map((x) => {
      const rName = escapeHtml(getCharDef(s.script, x.trueCharacterId)?.name);
      return `<button class="btn btn-evil" data-pm="${x.seatIndex}">${escapeHtml(x.name)} (${rName})</button>`;
    }).join('');

    return openModal({
      title: validNeighbors.length
        ? 'Pick Good Neighbor to be the Marionette'
        : 'No Good Neighbors! Convert Minion to Marionette (Old role becomes Bluff)',
      closeOnBackdrop: false,
      bodyHtml: `<div class="bag-team-grid">${marioBtnsHtml}</div>`,
      onMount: (m) => {
        m.querySelectorAll('[data-pm]').forEach((b) => {
          b.onclick = () => {
            store.commit((d) => {
              const target = d.seats[Number(b.dataset.pm)];
              target.perceivedCharacterId = target.trueCharacterId;
              target.trueCharacterId = 'marionette';
              target.alignment = 'evil';
              target.reminders.push({
                uid: `mar_${target.seatIndex}`,
                text: 'Is The Marionette',
                sourceChar: 'marionette',
                expires: 'permanent',
                color: '#ef4444'
              });
            });
            closeModal();
            runPostRealBagPrompts();
          };
        });
      }
    });
  }

  if ((counts.bountyhunter || 0) > 0 && !(counts.kazali > 0) && !isFabledActive(s, 'spiritofivory') &&
      !s.seats.some((x) => x.bountyHunterEvil)) {
    const validTowns = s.seats.filter((x) => getCharDef(s.script, x.trueCharacterId)?.team === 'townsfolk' && x.alignment === 'good');
    if (validTowns.length > 0) {
      const bhBtnsHtml = validTowns.map((x) => {
        const rName = escapeHtml(getCharDef(s.script, x.trueCharacterId)?.name);
        return `<button class="btn btn-evil" data-bh="${x.seatIndex}">${escapeHtml(x.name)} (${rName})</button>`;
      }).join('');

      return openModal({
        title: 'Bounty Hunter Setup: Pick 1 Townsfolk to Start EVIL',
        closeOnBackdrop: false,
        bodyHtml: `<p class="muted" style="font-size:12px;">They will wake on Night 1 to learn they are Evil.</p><div class="bag-team-grid">${bhBtnsHtml}</div>`,
        onMount: (m) => {
          m.querySelectorAll('[data-bh]').forEach((b) => {
            b.onclick = () => {
              store.commit((d) => {
                const target = d.seats[Number(b.dataset.bh)];
                target.alignment = 'evil';
                target.bountyHunterEvil = true;
                target.needsBountyHunterEvilWake = true;
                target.characterHistory.push('Started EVIL via Bounty Hunter');
              });
              closeModal();
              runPostRealBagPrompts();
            };
          });
        }
      });
    }
  }

  const viSeats = s.seats.filter((x) => x.trueCharacterId === 'villageidiot');
  if (viSeats.length > 1 && !viSeats.some((x) => x.reminders.some((r) => r.text === 'Drunk'))) {
    const viBtnsHtml = viSeats.map((x) => `<button class="btn btn-primary" data-vi="${x.seatIndex}">${escapeHtml(x.name)}</button>`).join('');
    return openModal({
      title: 'Pick 1 Village Idiot to be Drunk',
      closeOnBackdrop: false,
      bodyHtml: `<div class="bag-team-grid">${viBtnsHtml}</div>`,
      onMount: (m) => {
        m.querySelectorAll('[data-vi]').forEach((b) => {
          b.onclick = () => {
            store.commit((d) => {
              const target = d.seats[Number(b.dataset.vi)];
              target.reminders.push({
                uid: 'vi_drk',
                text: 'Drunk',
                sourceChar: 'villageidiot',
                expires: 'permanent',
                color: '#eab308'
              });
              target.droisonSources.push({
                id: 'vi_drk',
                sourceSeatIndex: null,
                sourceChar: 'villageidiot',
                type: 'drunk',
                expires: 'permanent',
                endsOnSourceLoss: false
              });
            });
            closeModal();
            runPostRealBagPrompts();
          };
        });
      }
    });
  }

  store.commit((d) => {
    const xaanSeat = d.seats.find((x) => x.trueCharacterId === 'xaan');
    if (xaanSeat) {
      d.specialState.xaanNight = d.seats.filter((x) => getCharDef(d.script, x.trueCharacterId)?.team === 'outsider').length;
    }
    recomputeAuras(d);
  });

  navigate('grim');
  openBluffsPromptModal();
}

export function openBluffsPromptModal() {
  const s = store.state;
  const nonTravN = s.seats.filter((x) => !x.isTraveller).length;
  const isTeensy = nonTravN <= 6;
  const toymaker = s.fabledIds.includes('toymaker');
  const atheist = s.seats.some((x) => x.trueCharacterId === 'atheist');
  const alchSummoner = s.seats.some((x) => x.trueCharacterId === 'alchemist' && (x.gainedAbilityIds || []).includes('summoner')) ||
    s.bagConfig?.alchemistMinionId === 'summoner';
  if (atheist || alchSummoner || (isTeensy && !toymaker)) {
    showToast('No Demon Bluffs required in this mode.');
    return;
  }

  const valid = getValidDemonBluffs(s);
  const picked = new Set(s.demonBluffs || []);

  const draw = () => {
    const bluffCardsHtml = valid.map((id) => {
      const c = getCharDef(s.script, id);
      const selClass = picked.has(id) ? 'selected' : '';
      const cName = escapeHtml(c?.name || id);
      const cTeam = escapeHtml(c?.team || '');
      return `<button class="bag-char-card ${selClass}" data-bluff="${id}"><div class="bag-char-info"><div class="bag-char-name">${cName}</div><small class="muted">${cTeam}</small></div></button>`;
    }).join('');

    openModal({
      title: `Select 3 Demon Bluffs (${picked.size}/3)`,
      closeOnBackdrop: false,
      bodyHtml: `<p class="muted" style="font-size:12px;">Not-in-play Good characters (perceived roles of Drunk/Marionette are included).</p><div class="bag-team-grid">${bluffCardsHtml}</div>`,
      footerHtml: '<button id="blf-ok" class="btn btn-primary">Confirm Bluffs</button>',
      onMount: (m) => {
        m.querySelectorAll('[data-bluff]').forEach((b) => {
          b.onclick = () => {
            if (picked.has(b.dataset.bluff)) picked.delete(b.dataset.bluff);
            else if (picked.size < 3) picked.add(b.dataset.bluff);
            draw();
          };
        });
        m.querySelector('#blf-ok').onclick = () => {
          store.commit((d) => { d.demonBluffs = Array.from(picked); });
          closeModal();
          navigate('grim');
        };
      }
    });
  };
  draw();
}

export function attachSlideHandler(trackEl, onComplete) {
  if (!trackEl) return;
  const thumb = trackEl.querySelector('.slide-thumb');
  let active = false;
  let startX = 0;

  const maxOffset = () => Math.max(40, trackEl.clientWidth - (thumb?.clientWidth || 46) - 6);

  trackEl.onpointerdown = (e) => {
    active = true;
    startX = e.clientX;
    trackEl.setPointerCapture(e.pointerId);
  };
  trackEl.onpointermove = (e) => {
    if (!active || !thumb) return;
    const dx = Math.max(0, Math.min(maxOffset(), e.clientX - startX));
    thumb.style.transform = `translateX(${dx}px)`;
    if (dx >= maxOffset() * 0.92) {
      active = false;
      onComplete();
    }
  };
  const reset = () => {
    if (!active) return;
    active = false;
    if (thumb) thumb.style.transform = 'translateX(0px)';
  };
  trackEl.onpointerup = reset;
  trackEl.onpointercancel = reset;
}