import { store, createSeat, generateOvalPositions } from '../state.js';
import { getCharDef } from '../scriptLoader.js';
import { ALL_CHARACTER_LIST } from '../data/characters.js';
import { CUSTOM_SVG_ICONS, EMOJI_CATEGORIES, REMINDER_COLORS } from '../data/scripts.js';
import { bindIconImg, GENERIC_SVGS, renderCustomIconHtml } from '../icons.js';
import { gyro, computeRotatedLayout } from '../hardware.js';
import {
  ensurePlayer,
  suggestPlayers,
  savePlayerTemplate,
  saveGameSlot,
  listCustomReminders,
  saveCustomReminderPreset,
  deleteCustomReminderPreset,
  saveGameHistoryRecord,
  clearActiveSession,
  uid
} from '../storage.js';
import { registersAsAlive, recomputeAuras, applyAlignmentChange, logTimeline } from '../engine.js';
import { buildGameHistoryRecord } from '../stats.js';
import { openBluffsPromptModal } from './bagUI.js';
import { registerScreen, navigate, showToast, openModal, closeModal, confirmPopup, escapeHtml } from './router.js';

let moveMode = false;
let currentGyroAngle = 0;

export function registerGrimScreen() {
  registerScreen('grim', renderGrimScreen);
}

function renderGrimScreen(root) {
  const state = store.state;
  if (!state) return navigate('menu');
  const isPlayerMode = state.mode === 'player';

  root.innerHTML = '';

  const layout = document.createElement('div');
  layout.className = `grim-layout ${moveMode ? 'move-mode' : ''}`;
  const nightBtnLabel = state.nightState?.active
    ? `🌙 Resume Night ${state.nightNumber}`
    : `🌙 Begin Night ${state.nightNumber + 1}`;

  layout.innerHTML = `
    <div id="grim-stage" class="grim-stage">
      <div id="grim-transform" class="grim-transform-layer">
        <div class="grim-oval-guide"></div>
        <div id="center-hub" class="center-hub ${moveMode ? 'move-active' : ''}">
          ${moveMode
            ? `<strong>+ Tap to Add Seat</strong><small class="muted">Drop token here to remove</small>`
            : `<strong>Day ${state.dayNumber} • Night ${state.nightNumber}</strong>
               <small class="muted">${state.seats.filter((s) => registersAsAlive(s)).length} / ${state.seats.length} Alive</small>`}
        </div>
        <div id="grim-tokens-mount"></div>
      </div>
    </div>

    <aside class="grim-sidebar">
      <div class="grim-sidebar-group">
        <div class="grim-sidebar-title">Circle &amp; Orientation</div>
        <button id="btn-toggle-move" class="btn btn-sm ${moveMode ? 'btn-primary' : 'btn-ghost'}">
          ${moveMode ? '🔓 Moving Tokens (Done)' : '🔒 Move Tokens'}
        </button>
        <div style="display:flex;gap:4px;">
          <button id="btn-gyro" class="btn btn-sm ${gyro.enabled ? 'btn-primary' : 'btn-ghost'}" style="flex:1;">
            🧭 ${gyro.enabled ? 'Gyro ON' : 'Gyro'}
          </button>
          ${gyro.enabled ? `<button id="btn-gyro-freeze" class="btn btn-sm ${gyro.frozen ? 'btn-warn' : 'btn-ghost'}">${gyro.frozen ? 'Frozen' : 'Freeze'}</button>` : ''}
          ${gyro.enabled ? `<button id="btn-gyro-recenter" class="btn btn-sm btn-ghost" title="Recenter">◎</button>` : ''}
        </div>
      </div>

      ${!isPlayerMode ? `
        <div class="grim-sidebar-group">
          <div class="grim-sidebar-title">Storyteller Flow</div>
          <button id="btn-open-bag" class="btn btn-sm btn-primary">🎒 Build Bag</button>
          <button id="btn-edit-bluffs" class="btn btn-sm btn-ghost">🎭 Bluffs (${state.demonBluffs?.length || 0}/3)</button>
          <button id="btn-begin-night" class="btn btn-sm btn-good">${nightBtnLabel}</button>
          <button id="btn-open-day" class="btn btn-sm btn-green">☀️ Day &amp; Voting</button>
        </div>
      ` : `
        <div class="grim-sidebar-group">
          <div class="grim-sidebar-title">Player Tools</div>
          <button id="btn-open-day" class="btn btn-sm btn-good">⏱ Timers &amp; Voting</button>
          <button id="btn-player-notes" class="btn btn-sm btn-primary">📝 My Night Notes</button>
        </div>
      `}

      <div class="grim-sidebar-group">
        <div class="grim-sidebar-title">Fabled &amp; Loric</div>
        <div id="sidebar-fl-badges" class="fabled-bar"></div>
        <button id="btn-manage-fl" class="btn btn-sm btn-ghost">Manage Fabled / Loric</button>
      </div>

      <div class="grim-sidebar-group" style="border-bottom:none;">
        <div class="grim-sidebar-title">Game &amp; History</div>
        <button id="btn-save-game" class="btn btn-sm btn-ghost">💾 Save Game</button>
        <button id="btn-save-tpl" class="btn btn-sm btn-ghost">👥 Save Seating Template</button>
        <button id="btn-end-game" class="btn btn-sm btn-warn">🏁 End Game / Reveal</button>
      </div>
    </aside>
  `;

  root.appendChild(layout);

  const stage = layout.querySelector('#grim-stage');
  const mount = layout.querySelector('#grim-tokens-mount');
  const hub = layout.querySelector('#center-hub');

  const flBar = layout.querySelector('#sidebar-fl-badges');
  for (const id of [...(state.fabledIds || []), ...(state.loricIds || [])]) {
    const def = getCharDef(state.script, id);
    if (!def) continue;
    const badge = document.createElement('span');
    badge.className = 'fabled-badge';
    badge.title = def.ability;
    const img = document.createElement('img');
    bindIconImg(img, def, null);
    badge.appendChild(img);
    badge.appendChild(document.createTextNode(def.name));
    flBar.appendChild(badge);
  }

  const renderTokens = () => {
    if (!stage.isConnected) return;
    const rect = stage.getBoundingClientRect();
    const w = Math.max(300, rect.width || 600);
    const h = Math.max(220, rect.height || 340);
    const rot = gyro.enabled ? computeRotatedLayout(state.seats, w, h, currentGyroAngle) : null;

    mount.innerHTML = '';

    state.seats.forEach((seat, idx) => {
      const displayId = isPlayerMode
        ? (seat.perceivedCharacterId || seat.trueCharacterId || 'unknown')
        : (seat.trueCharacterId || 'unknown');
      const def = getCharDef(state.script, displayId);

      const pt = rot ? rot.points[idx] : {
        px: (seat.x / 100) * w,
        py: (seat.y / 100) * h,
        remX: (seat.x / 100) * w + ((w / 2 - (seat.x / 100) * w) / (Math.hypot(w / 2 - (seat.x / 100) * w, h / 2 - (seat.y / 100) * h) || 1)) * 44,
        remY: (seat.y / 100) * h + ((h / 2 - (seat.y / 100) * h) / (Math.hypot(w / 2 - (seat.x / 100) * w, h / 2 - (seat.y / 100) * h) || 1)) * 42
      };

      const token = document.createElement('div');
      token.className = `seat-token ${seat.isTraveller ? 'traveller' : ''}`;
      token.dataset.seat = String(seat.seatIndex);
      token.style.left = `${pt.px}px`;
      token.style.top = `${pt.py}px`;
      if (rot && rot.scale < 1) {
        token.style.transform = `translate(-50%, -50%) scale(${rot.scale.toFixed(3)})`;
      }

      const apparentDead = !registersAsAlive(seat);
      const disc = document.createElement('div');
      disc.className = `token-disc align-${seat.alignment} ${apparentDead ? 'dead-apparent' : ''}`;

      const iconImg = document.createElement('img');
      iconImg.className = 'token-icon';
      bindIconImg(iconImg, def, seat.alignment);
      disc.appendChild(iconImg);

      if (apparentDead) {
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

      if (!isPlayerMode && seat.registersAsDead && !seat.isDead) {
        const fTag = document.createElement('span');
        fTag.className = 'token-fake-dead-tag';
        fTag.textContent = 'ZOMB';
        disc.appendChild(fTag);
      }

      const nameEl = document.createElement('div');
      nameEl.className = 'token-name';
      nameEl.textContent = seat.name;

      const roleEl = document.createElement('div');
      roleEl.className = 'token-role-label';
      roleEl.textContent = def?.name || 'Unknown';

      token.appendChild(disc);
      token.appendChild(nameEl);
      token.appendChild(roleEl);
      mount.appendChild(token);

      if ((seat.reminders || []).length > 0) {
        const cluster = document.createElement('div');
        cluster.className = 'reminder-cluster';
        cluster.style.left = `${pt.remX}px`;
        cluster.style.top = `${pt.remY}px`;
        cluster.style.transform = 'translate(-50%, -50%)';

        const visible = seat.reminders.slice(0, 4);
        visible.forEach((rem, rIdx) => {
          const chip = document.createElement('div');
          chip.className = 'reminder-chip';
          chip.style.borderColor = rem.color || '#facc15';
          chip.style.background = rem.color ? `${rem.color}33` : '#1e293b';
          chip.title = rem.text;
          chip.innerHTML = rem.iconType
            ? renderCustomIconHtml(rem.iconType, rem.iconValue, state.script.customChars)
            : `<span>${escapeHtml(rem.text.slice(0, 2).toUpperCase())}</span>`;
          chip.onclick = (e) => {
            if (moveMode) return;
            e.stopPropagation();
            openReminderDetailModal(seat.seatIndex, rIdx);
          };
          cluster.appendChild(chip);
        });
        if (seat.reminders.length > 4) {
          const extra = document.createElement('span');
          extra.className = 'reminder-chip-count';
          extra.textContent = `+${seat.reminders.length - 4}`;
          cluster.lastChild.appendChild(extra);
        }
        mount.appendChild(cluster);
      }

      if (!moveMode) {
        token.onclick = () => openSeatInspectorModal(seat.seatIndex);
      } else {
        attachDragHandlers(token, seat.seatIndex, stage, hub, state);
      }
    });
  };

  requestAnimationFrame(renderTokens);
  gyro.onAngleChange = (deg) => {
    currentGyroAngle = deg;
    renderTokens();
  };

  hub.onclick = () => {
    if (moveMode) openAddSeatModal();
  };

  layout.querySelector('#btn-toggle-move').onclick = () => {
    moveMode = !moveMode;
    renderGrimScreen(root);
  };

  layout.querySelector('#btn-gyro').onclick = async () => {
    if (gyro.enabled) {
      gyro.stop();
      renderGrimScreen(root);
      return;
    }
    const ok = await gyro.start();
    if (!ok) {
      showToast('Gyroscope unavailable or permission denied (requires HTTPS).');
      return;
    }
    gyro.calibrating = true;
    openModal({
      title: 'Calibrate Gyroscope',
      bodyHtml: `
        <p>Rotate the tokens below to line up with your room orientation, then tap <strong>Lock Calibration</strong>.</p>
        <input id="gyro-cal-slider" type="range" min="-180" max="180" value="${Math.round(gyro.manualAngleDeg)}" style="width:100%;" />
        <div style="text-align:center;font-weight:700;margin-top:6px;"><span id="gyro-cal-deg">${Math.round(gyro.manualAngleDeg)}</span>°</div>
      `,
      footerHtml: `<button id="gyro-lock-btn" class="btn btn-primary">Lock Calibration</button>`,
      onMount: (m) => {
        const slider = m.querySelector('#gyro-cal-slider');
        slider.oninput = () => {
          gyro.manualAngleDeg = Number(slider.value);
          currentGyroAngle = gyro.manualAngleDeg;
          m.querySelector('#gyro-cal-deg').textContent = slider.value;
          renderTokens();
        };
        m.querySelector('#gyro-lock-btn').onclick = () => {
          gyro.lockCalibration(Number(slider.value));
          closeModal();
          renderGrimScreen(root);
          showToast('Gyroscope locked!');
        };
      }
    });
  };

  layout.querySelector('#btn-gyro-freeze')?.addEventListener('click', () => {
    gyro.setFrozen(!gyro.frozen);
    renderGrimScreen(root);
  });
  layout.querySelector('#btn-gyro-recenter')?.addEventListener('click', () => {
    gyro.recenter();
    showToast('Gyroscope recentered');
  });

  layout.querySelector('#btn-open-bag')?.addEventListener('click', () => navigate('bag'));
  layout.querySelector('#btn-edit-bluffs')?.addEventListener('click', () => openBluffsPromptModal());
  layout.querySelector('#btn-begin-night')?.addEventListener('click', () => navigate('night'));
  layout.querySelector('#btn-open-day')?.addEventListener('click', () => navigate('day'));
  layout.querySelector('#btn-player-notes')?.addEventListener('click', openPlayerNotesLogModal);
  layout.querySelector('#btn-manage-fl')?.addEventListener('click', openFabledLoricModal);

  layout.querySelector('#btn-save-game').onclick = () => {
    openModal({
      title: 'Save Current Game',
      bodyHtml: `<input id="save-name-inp" value="${escapeHtml(state.script.name)} — D${state.dayNumber}" style="width:100%;" />`,
      footerHtml: `<button id="save-go" class="btn btn-primary">Save</button>`,
      onMount: (m) => {
        m.querySelector('#save-go').onclick = async () => {
          const name = m.querySelector('#save-name-inp').value.trim() || 'Saved Game';
          await saveGameSlot({
            id: uid('sav'),
            name,
            kind: 'manual',
            nightNumber: state.nightNumber,
            dayNumber: state.dayNumber,
            mode: state.mode,
            scriptName: state.script.name,
            playerCount: state.seats.length,
            updatedAt: Date.now(),
            snapshot: JSON.parse(JSON.stringify(store.state))
          });
          closeModal();
          showToast('Game saved!');
        };
      }
    });
  };

  layout.querySelector('#btn-save-tpl').onclick = () => {
    openModal({
      title: 'Save Seating Template',
      bodyHtml: `<input id="tpl-name-inp" value="Regular Circle (${state.seats.length}p)" style="width:100%;" />`,
      footerHtml: `<button id="tpl-go" class="btn btn-primary">Save Template</button>`,
      onMount: (m) => {
        m.querySelector('#tpl-go').onclick = async () => {
          await savePlayerTemplate({
            name: m.querySelector('#tpl-name-inp').value.trim() || 'Group Circle',
            seats: state.seats.map((s) => ({ playerId: s.playerId, name: s.name, x: s.x, y: s.y, isTraveller: s.isTraveller }))
          });
          closeModal();
          showToast('Seating template saved!');
        };
      }
    });
  };

  layout.querySelector('#btn-end-game').onclick = () => openEndGameModal();
}

function openReminderDetailModal(seatIndex, remIdx) {
  const s = store.state;
  const seat = s.seats[seatIndex];
  const rem = seat?.reminders?.[remIdx];
  if (!rem) return;
  const srcDef = rem.sourceChar && rem.sourceChar !== 'custom' ? getCharDef(s.script, rem.sourceChar) : null;

  openModal({
    title: `Reminder on ${seat.name}`,
    bodyHtml: `
      <div class="card" style="display:flex;align-items:center;gap:12px;">
        <div class="reminder-chip" style="width:36px;height:36px;border-color:${rem.color || '#facc15'};">
          ${rem.iconType ? renderCustomIconHtml(rem.iconType, rem.iconValue, s.script.customChars) : escapeHtml(rem.text.slice(0, 2))}
        </div>
        <div>
          <strong style="font-size:16px;">${escapeHtml(rem.text)}</strong>
          <div class="muted" style="font-size:12px;">
            Source: ${escapeHtml(srcDef?.name || 'Custom')} • Expires: ${escapeHtml(rem.expires || 'manual')}
          </div>
          ${srcDef?.ability ? `<div style="font-size:12px;margin-top:4px;">${escapeHtml(srcDef.ability)}</div>` : ''}
        </div>
      </div>
    `,
    footerHtml: `
      <button id="rd-rm" class="btn btn-evil">Remove Reminder</button>
      <button id="rd-ok" class="btn btn-primary">Close</button>
    `,
    onMount: (m) => {
      m.querySelector('#rd-ok').onclick = closeModal;
      m.querySelector('#rd-rm').onclick = () => {
        store.commit((d) => { d.seats[seatIndex].reminders.splice(remIdx, 1); });
        closeModal();
        navigate('grim');
      };
    }
  });
}

function attachDragHandlers(el, seatIndex, stage, hub, state) {
  let stageRect = null;
  let swapTargetIdx = null;
  let overHub = false;

  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    stageRect = stage.getBoundingClientRect();
    el.classList.add('dragging');

    const onMove = (ev) => {
      const px = Math.max(24, Math.min(stageRect.width - 24, ev.clientX - stageRect.left));
      const py = Math.max(24, Math.min(stageRect.height - 24, ev.clientY - stageRect.top));
      el.style.left = `${px}px`;
      el.style.top = `${py}px`;

      const hubRect = hub.getBoundingClientRect();
      overHub = ev.clientX >= hubRect.left && ev.clientX <= hubRect.right && ev.clientY >= hubRect.top && ev.clientY <= hubRect.bottom;
      hub.classList.toggle('drop-target', overHub);

      swapTargetIdx = null;
      stage.querySelectorAll('.seat-token').forEach((other) => {
        other.classList.remove('swap-hover');
        const oIdx = Number(other.dataset.seat);
        if (oIdx === seatIndex) return;
        const r = other.getBoundingClientRect();
        const dist = Math.hypot(ev.clientX - (r.left + r.width / 2), ev.clientY - (r.top + r.height / 2));
        if (dist < 42) {
          swapTargetIdx = oIdx;
          other.classList.add('swap-hover');
        }
      });
    };

    const onUp = (ev) => {
      el.classList.remove('dragging');
      hub.classList.remove('drop-target');
      stage.querySelectorAll('.seat-token').forEach((o) => o.classList.remove('swap-hover'));
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);

      if (overHub) {
        confirmPopup('Remove Player?', `Remove ${state.seats[seatIndex]?.name} from the circle?`, () => {
          store.commit((s) => {
            s.seats.splice(seatIndex, 1);
            s.seats.forEach((seat, i) => { seat.seatIndex = i; });
            recomputeAuras(s);
          });
          navigate('grim');
        });
        return;
      }

      if (swapTargetIdx !== null && swapTargetIdx !== seatIndex) {
        store.commit((s) => {
          const a = s.seats[seatIndex];
          const b = s.seats[swapTargetIdx];
          const ax = a.x, ay = a.y;
          a.x = b.x; a.y = b.y;
          b.x = ax; b.y = ay;
          s.seats[seatIndex] = b;
          s.seats[swapTargetIdx] = a;
          s.seats.forEach((seat, i) => { seat.seatIndex = i; });
          recomputeAuras(s);
        });
        showToast('Seats swapped');
        navigate('grim');
        return;
      }

      const finalPx = Math.max(24, Math.min(stageRect.width - 24, ev.clientX - stageRect.left));
      const finalPy = Math.max(24, Math.min(stageRect.height - 24, ev.clientY - stageRect.top));
      const newX = (finalPx / stageRect.width) * 100;
      const newY = (finalPy / stageRect.height) * 100;
      store.commit((s) => {
        s.seats[seatIndex].x = Math.round(newX * 100) / 100;
        s.seats[seatIndex].y = Math.round(newY * 100) / 100;
      });
      navigate('grim');
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
  };
}

function openAddSeatModal() {
  const s = store.state;
  openModal({
    title: 'Insert Player Seat',
    bodyHtml: `
      <input id="add-seat-name" placeholder="Player name..." style="width:100%;" />
      <div id="add-seat-sug" class="autocomplete-list"></div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:8px;">
        <input id="add-seat-trav" type="checkbox" style="min-height:auto;" /> Mark as Traveller
      </label>
    `,
    footerHtml: `<button id="add-seat-ok" class="btn btn-primary">Add to Circle</button>`,
    onMount: (m) => {
      const inp = m.querySelector('#add-seat-name');
      const sug = m.querySelector('#add-seat-sug');
      const refresh = async () => {
        const list = await suggestPlayers(inp.value, s.seats.map((x) => x.name));
        sug.innerHTML = list.map((p) => `<button class="autocomplete-item" data-n="${escapeHtml(p.name)}">${escapeHtml(p.name)}</button>`).join('');
        sug.querySelectorAll('[data-n]').forEach((b) => { b.onclick = () => { inp.value = b.dataset.n; }; });
      };
      inp.oninput = refresh;
      refresh();

      m.querySelector('#add-seat-ok').onclick = async () => {
        const clean = inp.value.trim();
        if (!clean) return;
        if (s.seats.some((x) => x.name.toLowerCase() === clean.toLowerCase())) {
          showToast('Duplicate name not allowed on Grim.');
          return;
        }
        const rec = await ensurePlayer(clean);
        const isTrav = m.querySelector('#add-seat-trav').checked;
        store.commit((draft) => {
          const coords = generateOvalPositions(draft.seats.length + 1);
          const pos = coords[coords.length - 1];
          draft.seats.push(createSeat({
            seatIndex: draft.seats.length,
            playerId: rec.id,
            name: rec.name,
            x: pos.x,
            y: pos.y,
            isTraveller: isTrav,
            mode: draft.mode
          }));
        });
        closeModal();
        navigate('grim');
      };
    }
  });
}

export function openSeatInspectorModal(seatIndex) {
  const s = store.state;
  const seat = s.seats[seatIndex];
  if (!seat) return;
  const isPlayerMode = s.mode === 'player';
  const charId = isPlayerMode ? (seat.perceivedCharacterId || 'unknown') : (seat.trueCharacterId || 'unknown');
  const def = getCharDef(s.script, charId);

  openModal({
    title: `${seat.name} — ${def?.name || 'Unknown'}`,
    bodyHtml: `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <div style="display:flex;flex-direction:column;gap:8px;">
          <label><small class="muted">Player Name</small>
            <div style="display:flex;gap:6px;">
              <input id="insp-name" value="${escapeHtml(seat.name)}" style="flex:1;" />
              <button id="insp-save-name" class="btn btn-sm btn-ghost">Rename</button>
            </div>
          </label>

          <div>
            <small class="muted">${isPlayerMode ? 'Claimed / Suspected Character' : 'Character'}</small>
            <div style="display:flex;gap:6px;margin-top:4px;">
              <button id="insp-pick-char" class="btn btn-sm btn-primary" style="flex:1;">🎭 ${escapeHtml(def?.name || 'Unknown (?)')}</button>
              <button id="insp-flip-align" class="btn btn-sm ${seat.alignment === 'good' ? 'btn-good' : 'btn-evil'}">
                ${seat.alignment === 'good' ? 'GOOD (Blue)' : 'EVIL (Red)'}
              </button>
            </div>
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button id="insp-toggle-dead" class="btn btn-sm ${seat.isDead ? 'btn-evil' : 'btn-ghost'}">
              ${seat.isDead ? '☠ Dead (Revive)' : '❤️ Alive (Kill)'}
            </button>
            ${(seat.isDead || seat.registersAsDead) ? `
              <button id="insp-toggle-gv" class="btn btn-sm ${seat.hasGhostVote ? 'btn-good' : 'btn-ghost'}">
                ${seat.hasGhostVote ? '👻 Has Ghost Vote' : '👻 Vote Spent'}
              </button>
            ` : ''}
            <button id="insp-toggle-trav" class="btn btn-sm ${seat.isTraveller ? 'btn-warn' : 'btn-ghost'}">
              ${seat.isTraveller ? '🎒 Traveller' : 'Make Traveller'}
            </button>
          </div>

          ${!isPlayerMode && (charId === 'amnesiac' || charId === 'wizard' || def?.isHomebrew) ? `
            <button id="insp-custom-wake" class="btn btn-sm btn-primary">⏰ Custom Wake Timing &amp; Ability Notes</button>
          ` : ''}

          <div>
            <small class="muted">Notes</small>
            <textarea id="insp-notes" rows="2" style="width:100%;">${escapeHtml(seat.notes || '')}</textarea>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <small class="muted">Reminder Tokens (${seat.reminders.length})</small>
              <button id="insp-add-rem" class="btn btn-sm btn-primary">+ Reminder</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
              ${seat.reminders.map((r, rIdx) => `
                <span class="pill" style="border-color:${r.color || '#facc15'};">
                  ${escapeHtml(r.text)}
                  <button data-rm-rem="${rIdx}" style="color:#f87171;margin-left:4px;">✕</button>
                </span>
              `).join('') || '<span class="muted" style="font-size:12px;">None attached.</span>'}
            </div>
          </div>

          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <small class="muted">Bluffs / Claims (${seat.bluffs.length})</small>
              <button id="insp-add-bluff" class="btn btn-sm btn-ghost">+ Add Bluff</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
              ${seat.bluffs.map((b, i) => `
                <span class="pill pill-green">${escapeHtml(getCharDef(s.script, b)?.name || b)} <button data-rm-bluff="${i}">✕</button></span>
              `).join('') || '<span class="muted" style="font-size:12px;">None</span>'}
            </div>
          </div>

          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <small class="muted">Accused Of (${seat.accusedOf.length})</small>
              <button id="insp-add-acc" class="btn btn-sm btn-ghost">+ Accused Of</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
              ${seat.accusedOf.map((a, i) => `
                <span class="pill pill-evil">${escapeHtml(getCharDef(s.script, a)?.name || a)} <button data-rm-acc="${i}">✕</button></span>
              `).join('') || '<span class="muted" style="font-size:12px;">None</span>'}
            </div>
          </div>
        </div>
      </div>
    `,
    footerHtml: `<button id="insp-done" class="btn btn-primary">Done</button>`,
    onMount: (m) => {
      m.querySelector('#insp-save-name').onclick = async () => {
        const clean = m.querySelector('#insp-name').value.trim();
        if (!clean) return;
        if (s.seats.some((x) => x.seatIndex !== seatIndex && x.name.toLowerCase() === clean.toLowerCase())) {
          showToast('Another seat already has that name.');
          return;
        }
        const rec = await ensurePlayer(clean);
        store.commit((d) => {
          d.seats[seatIndex].playerId = rec.id;
          d.seats[seatIndex].name = rec.name;
        });
        openSeatInspectorModal(seatIndex);
      };

      m.querySelector('#insp-pick-char').onclick = () => openCharacterPickerModal(seatIndex);
      m.querySelector('#insp-flip-align').onclick = () => {
        store.commit((d) => {
          const target = d.seats[seatIndex];
          const next = target.alignment === 'good' ? 'evil' : 'good';
          const res = applyAlignmentChange(d, target, next, { sourceChar: 'ST' });
          if (res.blockedBy) showToast(res.blockedBy);
        });
        openSeatInspectorModal(seatIndex);
      };

      m.querySelector('#insp-toggle-dead').onclick = () => {
        store.commit((d) => {
          const t = d.seats[seatIndex];
          t.isDead = !t.isDead;
          t.registersAsDead = false;
          const whenLabel = `D${d.dayNumber}/N${d.nightNumber}`;
          if (t.isDead) {
            t.hasGhostVote = true;
            t.deathHistory.push(`Killed manually ${whenLabel}`);
            logTimeline(d, {
              seatIndex: t.seatIndex,
              kind: 'death',
              text: `${t.name} (${getCharDef(d.script, t.trueCharacterId)?.name || 'Unknown'}) died (${whenLabel}).`,
              maskedText: `${t.name} died (${whenLabel}) — we'll reveal their role later.`
            });
          } else {
            t.deathHistory.push(`Resurrected manually ${whenLabel}`);
            logTimeline(d, {
              seatIndex: t.seatIndex,
              kind: 'resurrection',
              text: `${t.name} (${getCharDef(d.script, t.trueCharacterId)?.name || 'Unknown'}) was resurrected (${whenLabel}).`,
              maskedText: `${t.name} returned to life (${whenLabel}).`
            });
          }
          recomputeAuras(d);
        });
        openSeatInspectorModal(seatIndex);
      };

      m.querySelector('#insp-toggle-gv')?.addEventListener('click', () => {
        store.commit((d) => { d.seats[seatIndex].hasGhostVote = !d.seats[seatIndex].hasGhostVote; });
        openSeatInspectorModal(seatIndex);
      });

      m.querySelector('#insp-toggle-trav').onclick = () => {
        store.commit((d) => { d.seats[seatIndex].isTraveller = !d.seats[seatIndex].isTraveller; });
        openSeatInspectorModal(seatIndex);
      };

      m.querySelector('#insp-custom-wake')?.addEventListener('click', () => openCustomWakeConfigModal(charId));
      m.querySelector('#insp-add-rem').onclick = () => openReminderPickerModal(seatIndex);
      m.querySelector('#insp-add-bluff').onclick = () => openTagPickerModal(seatIndex, 'bluffs');
      m.querySelector('#insp-add-acc').onclick = () => openTagPickerModal(seatIndex, 'accusedOf');

      m.querySelectorAll('[data-rm-rem]').forEach((b) => {
        b.onclick = () => {
          store.commit((d) => { d.seats[seatIndex].reminders.splice(Number(b.dataset.rmRem), 1); });
          openSeatInspectorModal(seatIndex);
        };
      });
      m.querySelectorAll('[data-rm-bluff]').forEach((b) => {
        b.onclick = () => {
          store.commit((d) => { d.seats[seatIndex].bluffs.splice(Number(b.dataset.rmBluff), 1); });
          openSeatInspectorModal(seatIndex);
        };
      });
      m.querySelectorAll('[data-rm-acc]').forEach((b) => {
        b.onclick = () => {
          store.commit((d) => { d.seats[seatIndex].accusedOf.splice(Number(b.dataset.rmAcc), 1); });
          openSeatInspectorModal(seatIndex);
        };
      });

      m.querySelector('#insp-done').onclick = () => {
        store.commit((d) => { d.seats[seatIndex].notes = m.querySelector('#insp-notes').value; });
        closeModal();
        navigate('grim');
      };
    }
  });
}

function openCharacterPickerModal(seatIndex) {
  const s = store.state;
  let showAll = false;

  const draw = () => {
    const list = showAll
      ? ALL_CHARACTER_LIST.filter((c) => c.team !== 'fabled' && c.team !== 'loric')
      : s.script.charIds.map((id) => getCharDef(s.script, id)).filter(Boolean);

    openModal({
      title: `Select Character for ${s.seats[seatIndex].name}`,
      bodyHtml: `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <input id="cp-search" placeholder="Search..." style="width:55%;" />
          <div style="display:flex;gap:6px;">
            ${s.mode === 'player' ? `<button id="cp-unk" class="btn btn-sm btn-ghost">Unknown (?)</button>` : ''}
            <button id="cp-toggle-all" class="btn btn-sm ${showAll ? 'btn-primary' : 'btn-ghost'}">
              ${showAll ? 'Showing All Characters' : 'View All Characters'}
            </button>
          </div>
        </div>
        <div id="cp-grid" class="bag-team-grid"></div>
      `,
      footerHtml: `<button id="cp-cancel" class="btn btn-ghost">Back</button>`,
      onMount: (m) => {
        const grid = m.querySelector('#cp-grid');
        const renderList = (q = '') => {
          grid.innerHTML = '';
          for (const c of list) {
            if (q && !c.name.toLowerCase().includes(q.toLowerCase())) continue;
            const card = document.createElement('div');
            card.className = 'bag-char-card';
            const img = document.createElement('img');
            bindIconImg(img, c, null);
            card.appendChild(img);
            const info = document.createElement('div');
            info.className = 'bag-char-info';
            info.innerHTML = `<div class="bag-char-name">${escapeHtml(c.name)}</div><small class="muted">${c.team}</small>`;
            card.appendChild(info);
            card.onclick = () => {
              store.commit((d) => {
                const seat = d.seats[seatIndex];
                if (d.mode === 'player') {
                  seat.perceivedCharacterId = c.id;
                  seat.trueCharacterId = c.id;
                } else {
                  seat.trueCharacterId = c.id;
                  if (c.id !== 'drunk' && c.id !== 'marionette') seat.perceivedCharacterId = c.id;
                  seat.alignment = c.team === 'minion' || c.team === 'demon' ? 'evil' : 'good';
                  if (c.team === 'traveller') seat.isTraveller = true;
                  recomputeAuras(d);
                }
              });
              openSeatInspectorModal(seatIndex);
            };
            grid.appendChild(card);
          }
        };
        renderList();
        m.querySelector('#cp-search').oninput = (e) => renderList(e.target.value);
        m.querySelector('#cp-toggle-all').onclick = () => { showAll = !showAll; draw(); };
        m.querySelector('#cp-unk')?.addEventListener('click', () => {
          store.commit((d) => {
            d.seats[seatIndex].trueCharacterId = 'unknown';
            d.seats[seatIndex].perceivedCharacterId = 'unknown';
          });
          openSeatInspectorModal(seatIndex);
        });
        m.querySelector('#cp-cancel').onclick = () => openSeatInspectorModal(seatIndex);
      }
    });
  };
  draw();
}

async function openReminderPickerModal(seatIndex) {
  let tab = 'relevant';
  let customPresets = await listCustomReminders();
  let iconCategory = 'svg';
  let editPresetId = null;
  let draftCustom = { text: '', color: REMINDER_COLORS[0], iconType: 'svg', iconValue: CUSTOM_SVG_ICONS[0].id };

  const draw = async () => {
    const s = store.state;
    customPresets = await listCustomReminders();

    const inPlayIds = new Set();
    for (const seat of s.seats) {
      if (seat.trueCharacterId) inPlayIds.add(seat.trueCharacterId);
      if (seat.perceivedCharacterId) inPlayIds.add(seat.perceivedCharacterId);
      (seat.gainedAbilityIds || []).forEach((g) => inPlayIds.add(g));
    }
    if (inPlayIds.has('hermit')) {
      s.script.charIds.filter((id) => getCharDef(s.script, id)?.team === 'outsider').forEach((id) => inPlayIds.add(id));
    }
    if (s.specialState?.storytellerMinionAbilityId) inPlayIds.add(s.specialState.storytellerMinionAbilityId);
    s.fabledIds.forEach((id) => inPlayIds.add(id));
    s.loricIds.forEach((id) => inPlayIds.add(id));

    const relevantRems = [];
    const scriptRems = [];
    for (const id of [...new Set([...s.script.charIds, ...inPlayIds])]) {
      const def = getCharDef(s.script, id);
      if (!def) continue;
      const isRel = inPlayIds.has(id);
      for (const r of def.reminders || []) {
        (isRel ? relevantRems : scriptRems).push({ ...r, sourceChar: id, sourceName: def.name });
      }
      for (const g of def.remindersGlobal || []) {
        relevantRems.push({ text: g, expires: 'permanent', maxCount: 1, sourceChar: id, sourceName: def.name });
      }
    }

    const addReminderToSeat = (remObj) => {
      const placedCount = s.seats.reduce(
        (acc, st) => acc + st.reminders.filter((x) => x.text === remObj.text && x.sourceChar === remObj.sourceChar).length,
        0
      );
      const maxAllowed = remObj.maxCount || 99;
      const doAdd = () => {
        store.commit((d) => {
          d.seats[seatIndex].reminders.push({
            uid: uid('r'),
            text: remObj.text,
            color: remObj.color || '#eab308',
            iconType: remObj.iconType || 'char',
            iconValue: remObj.iconValue || remObj.sourceChar,
            sourceChar: remObj.sourceChar || 'custom',
            expires: remObj.expires || 'permanent',
            isCustom: Boolean(remObj.isCustom)
          });
        });
        openSeatInspectorModal(seatIndex);
      };

      const warnKey = `dup_${remObj.sourceChar}_${remObj.text}`;
      if (placedCount >= maxAllowed && !s.dismissedWarnings.includes(warnKey)) {
        openModal({
          title: 'Duplicate Reminder Warning',
          bodyHtml: `<p>Usually at most <strong>${maxAllowed}</strong> "${escapeHtml(remObj.text)}" token(s) exist for ${escapeHtml(remObj.sourceName || 'this role')} (currently ${placedCount} in play). Add anyway?</p>`,
          footerHtml: `
            <button id="dup-dismiss" class="btn btn-sm btn-ghost">Dismiss Future Warnings</button>
            <button id="dup-cancel" class="btn btn-sm btn-ghost">Cancel</button>
            <button id="dup-add" class="btn btn-sm btn-warn">Add Anyway</button>
          `,
          onMount: (m) => {
            m.querySelector('#dup-dismiss').onclick = () => {
              store.commit((d) => { d.dismissedWarnings.push(warnKey); });
              doAdd();
            };
            m.querySelector('#dup-cancel').onclick = () => draw();
            m.querySelector('#dup-add').onclick = doAdd;
          }
        });
      } else {
        doAdd();
      }
    };

    const renderListHtml = (list) => list.map((r, idx) => `
      <button class="bag-char-card" data-pick-rem="${idx}">
        <div class="reminder-chip" style="border-color:#eab308;">${renderCustomIconHtml('char', r.sourceChar, s.script.customChars)}</div>
        <div class="bag-char-info">
          <div class="bag-char-name">${escapeHtml(r.text)}</div>
          <small class="muted">${escapeHtml(r.sourceName)}</small>
        </div>
      </button>
    `).join('') || '<p class="muted">No reminders in this category.</p>';

    let tabBody = '';
    if (tab === 'relevant') {
      tabBody = `<div class="bag-team-grid">${renderListHtml(relevantRems)}</div>`;
    } else if (tab === 'script') {
      tabBody = `<div class="bag-team-grid">${renderListHtml(scriptRems)}</div>`;
    } else {
      let iconCells = '';
      if (iconCategory === 'svg') {
        iconCells = CUSTOM_SVG_ICONS.map((ic) => `<button class="icon-pick-cell ${draftCustom.iconValue === ic.id ? 'selected' : ''}" data-ic-type="svg" data-ic-val="${ic.id}" title="${ic.label}">${ic.svg}</button>`).join('');
      } else if (iconCategory === 'chars') {
        iconCells = ALL_CHARACTER_LIST.filter((c) => !['traveller', 'fabled', 'loric'].includes(c.team)).map((c) => `<button class="icon-pick-cell ${draftCustom.iconValue === c.id ? 'selected' : ''}" data-ic-type="char" data-ic-val="${c.id}" title="${escapeHtml(c.name)}">${renderCustomIconHtml('char', c.id, s.script.customChars)}</button>`).join('');
      } else if (iconCategory === 'npcs') {
        iconCells = ALL_CHARACTER_LIST.filter((c) => ['traveller', 'fabled', 'loric'].includes(c.team)).map((c) => `<button class="icon-pick-cell ${draftCustom.iconValue === c.id ? 'selected' : ''}" data-ic-type="char" data-ic-val="${c.id}" title="${escapeHtml(c.name)}">${renderCustomIconHtml('char', c.id, s.script.customChars)}</button>`).join('');
      } else {
        iconCells = Object.values(EMOJI_CATEGORIES).flat().map((em) => `<button class="icon-pick-cell ${draftCustom.iconValue === em ? 'selected' : ''}" data-ic-type="emoji" data-ic-val="${em}">${em}</button>`).join('');
      }

      tabBody = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div style="display:flex;flex-direction:column;gap:8px;">
            <input id="cust-rem-text" placeholder="e.g. Bluffing Saint" value="${escapeHtml(draftCustom.text)}" />
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              ${REMINDER_COLORS.map((c) => `<button data-rem-col="${c}" style="width:24px;height:24px;border-radius:50%;background:${c};border:2px solid ${draftCustom.color === c ? '#fff' : 'transparent'};"></button>`).join('')}
            </div>
            <div style="display:flex;gap:4px;flex-wrap:wrap;">
              <button class="btn btn-sm ${iconCategory === 'svg' ? 'btn-primary' : 'btn-ghost'}" data-icat="svg">Icons</button>
              <button class="btn btn-sm ${iconCategory === 'chars' ? 'btn-primary' : 'btn-ghost'}" data-icat="chars">Characters</button>
              <button class="btn btn-sm ${iconCategory === 'npcs' ? 'btn-primary' : 'btn-ghost'}" data-icat="npcs">Trav/Fabled/Loric</button>
              <button class="btn btn-sm ${iconCategory === 'emoji' ? 'btn-primary' : 'btn-ghost'}" data-icat="emoji">Emojis</button>
            </div>
            <div class="icon-picker-grid">${iconCells}</div>
            <div style="display:flex;gap:6px;">
              <button id="cust-apply" class="btn btn-sm btn-green" style="flex:1;">Apply to ${escapeHtml(s.seats[seatIndex].name)}</button>
              <button id="cust-save-preset" class="btn btn-sm btn-primary">${editPresetId ? 'Update Preset' : 'Save Preset'}</button>
            </div>
          </div>

          <div>
            <small class="muted">Saved Custom Presets (${customPresets.length})</small>
            <div style="max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:5px;margin-top:4px;">
              ${customPresets.map((p) => `
                <div class="card" style="padding:6px 8px;display:flex;justify-content:space-between;align-items:center;">
                  <button data-use-preset="${p.id}" style="display:flex;align-items:center;gap:8px;flex:1;text-align:left;">
                    <div class="reminder-chip" style="border-color:${p.color};">${renderCustomIconHtml(p.iconType, p.iconValue, s.script.customChars)}</div>
                    <strong style="font-size:12px;">${escapeHtml(p.text)}</strong>
                  </button>
                  <div style="display:flex;gap:4px;">
                    <button class="btn btn-sm btn-ghost" data-edit-preset="${p.id}">✎</button>
                    <button class="btn btn-sm btn-ghost" data-del-preset="${p.id}">🗑</button>
                  </div>
                </div>
              `).join('') || '<p class="muted" style="font-size:12px;">Save presets here for reuse across games!</p>'}
            </div>
          </div>
        </div>
      `;
    }

    openModal({
      title: `Add Reminder to ${s.seats[seatIndex].name}`,
      bodyHtml: `
        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <button id="rtab-rel" class="btn btn-sm ${tab === 'relevant' ? 'btn-primary' : 'btn-ghost'}">Relevant (${relevantRems.length})</button>
          <button id="rtab-scr" class="btn btn-sm ${tab === 'script' ? 'btn-primary' : 'btn-ghost'}">Script (${scriptRems.length})</button>
          <button id="rtab-cus" class="btn btn-sm ${tab === 'custom' ? 'btn-primary' : 'btn-ghost'}">Custom (${customPresets.length})</button>
        </div>
        ${tabBody}
      `,
      footerHtml: `<button id="rem-back" class="btn btn-ghost">Back</button>`,
      onMount: (m) => {
        m.querySelector('#rtab-rel').onclick = () => { tab = 'relevant'; draw(); };
        m.querySelector('#rtab-scr').onclick = () => { tab = 'script'; draw(); };
        m.querySelector('#rtab-cus').onclick = () => { tab = 'custom'; draw(); };
        m.querySelector('#rem-back').onclick = () => openSeatInspectorModal(seatIndex);

        const activeList = tab === 'relevant' ? relevantRems : scriptRems;
        m.querySelectorAll('[data-pick-rem]').forEach((b) => {
          b.onclick = () => addReminderToSeat(activeList[Number(b.dataset.pickRem)]);
        });

        if (tab === 'custom') {
          m.querySelector('#cust-rem-text').oninput = (e) => { draftCustom.text = e.target.value; };
          m.querySelectorAll('[data-rem-col]').forEach((b) => { b.onclick = () => { draftCustom.color = b.dataset.remCol; draw(); }; });
          m.querySelectorAll('[data-icat]').forEach((b) => { b.onclick = () => { iconCategory = b.dataset.icat; draw(); }; });
          m.querySelectorAll('[data-ic-type]').forEach((b) => {
            b.onclick = () => {
              draftCustom.iconType = b.dataset.icType;
              draftCustom.iconValue = b.dataset.icVal;
              draw();
            };
          });

          m.querySelector('#cust-apply').onclick = () => {
            const txt = m.querySelector('#cust-rem-text').value.trim();
            if (!txt) return showToast('Enter reminder text first.');
            addReminderToSeat({ ...draftCustom, text: txt, sourceChar: 'custom', isCustom: true, expires: 'manual' });
          };

          m.querySelector('#cust-save-preset').onclick = async () => {
            const txt = m.querySelector('#cust-rem-text').value.trim();
            if (!txt) return showToast('Enter reminder text first.');
            await saveCustomReminderPreset({
              id: editPresetId || undefined,
              text: txt,
              color: draftCustom.color,
              iconType: draftCustom.iconType,
              iconValue: draftCustom.iconValue
            });
            editPresetId = null;
            showToast('Custom preset saved!');
            draw();
          };

          m.querySelectorAll('[data-use-preset]').forEach((b) => {
            b.onclick = () => {
              const pr = customPresets.find((x) => x.id === b.dataset.usePreset);
              if (pr) addReminderToSeat({ ...pr, sourceChar: 'custom', isCustom: true, expires: 'manual' });
            };
          });
          m.querySelectorAll('[data-edit-preset]').forEach((b) => {
            b.onclick = () => {
              const pr = customPresets.find((x) => x.id === b.dataset.editPreset);
              if (pr) {
                editPresetId = pr.id;
                draftCustom = { text: pr.text, color: pr.color, iconType: pr.iconType, iconValue: pr.iconValue };
                draw();
              }
            };
          });
          m.querySelectorAll('[data-del-preset]').forEach((b) => {
            b.onclick = () => confirmPopup('Delete Custom Preset?', 'Are you sure you want to delete this saved reminder preset?', async () => {
              await deleteCustomReminderPreset(b.dataset.delPreset);
              draw();
            });
          });
        }
      }
    });
  };
  draw();
}

function openTagPickerModal(seatIndex, field) {
  const s = store.state;
  openModal({
    title: field === 'bluffs' ? `Add Bluff for ${s.seats[seatIndex].name}` : `Accused ${s.seats[seatIndex].name} of Being...`,
    bodyHtml: `
      <div class="bag-team-grid">
        ${s.script.charIds.map((id) => {
          const c = getCharDef(s.script, id);
          return `<button class="bag-char-card" data-tag-id="${id}"><div class="bag-char-info"><div class="bag-char-name">${escapeHtml(c?.name || id)}</div><small class="muted">${c?.team}</small></div></button>`;
        }).join('')}
      </div>
    `,
    footerHtml: `<button id="tag-back" class="btn btn-ghost">Back</button>`,
    onMount: (m) => {
      m.querySelectorAll('[data-tag-id]').forEach((b) => {
        b.onclick = () => {
          store.commit((d) => {
            const seat = d.seats[seatIndex];
            if (!seat[field].includes(b.dataset.tagId)) seat[field].push(b.dataset.tagId);
            if (field === 'bluffs' && !seat.claimedCharacterHistory.includes(b.dataset.tagId)) {
              seat.claimedCharacterHistory.push(b.dataset.tagId);
            }
          });
          openSeatInspectorModal(seatIndex);
        };
      });
      m.querySelector('#tag-back').onclick = () => openSeatInspectorModal(seatIndex);
    }
  });
}

function openCustomWakeConfigModal(charId) {
  const s = store.state;
  const cfg = s.customNightConfig[charId] || { wakeMode: 'default', firstPos: 25, otherPos: 25, notes: '' };
  openModal({
    title: `Custom Night Config — ${getCharDef(s.script, charId)?.name || charId}`,
    bodyHtml: `
      <label><small class="muted">When should they wake?</small>
        <select id="cw-mode" style="width:100%;">
          <option value="default" ${cfg.wakeMode === 'default' ? 'selected' : ''}>Script Default</option>
          <option value="never" ${cfg.wakeMode === 'never' ? 'selected' : ''}>Never Wake</option>
          <option value="first" ${cfg.wakeMode === 'first' ? 'selected' : ''}>Night 1 Only</option>
          <option value="other" ${cfg.wakeMode === 'other' ? 'selected' : ''}>Other Nights Only</option>
          <option value="all" ${cfg.wakeMode === 'all' ? 'selected' : ''}>Every Night</option>
        </select>
      </label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;">
        <label><small class="muted">N1 Order Index (1=earliest)</small><input id="cw-fpos" type="number" value="${cfg.firstPos ?? 25}" style="width:100%;" /></label>
        <label><small class="muted">N* Order Index (1=earliest)</small><input id="cw-opos" type="number" value="${cfg.otherPos ?? 25}" style="width:100%;" /></label>
      </div>
      <label style="display:block;margin-top:8px;"><small class="muted">Exact Ability Description / Notes</small>
        <textarea id="cw-notes" rows="4" style="width:100%;">${escapeHtml(cfg.notes || '')}</textarea>
      </label>
    `,
    footerHtml: `<button id="cw-save" class="btn btn-primary">Save Timing</button>`,
    onMount: (m) => {
      m.querySelector('#cw-save').onclick = () => {
        store.commit((d) => {
          d.customNightConfig[charId] = {
            wakeMode: m.querySelector('#cw-mode').value,
            firstPos: Number(m.querySelector('#cw-fpos').value) || 25,
            otherPos: Number(m.querySelector('#cw-opos').value) || 25,
            notes: m.querySelector('#cw-notes').value
          };
        });
        closeModal();
        showToast('Custom night timing saved!');
      };
    }
  });
}

function openFabledLoricModal() {
  const fabledList = ALL_CHARACTER_LIST.filter((c) => c.team === 'fabled');
  const loricList = ALL_CHARACTER_LIST.filter((c) => c.team === 'loric');

  const draw = () => {
    const s = store.state;
    openModal({
      title: 'Fabled & Loric Modifiers',
      bodyHtml: `
        <h4>Fabled (14)</h4>
        <div class="bag-team-grid">
          ${fabledList.map((f) => {
            const on = s.fabledIds.includes(f.id);
            return `<button class="bag-char-card ${on ? 'selected' : ''}" data-fl-type="fabled" data-fl-id="${f.id}">
              <div class="bag-char-info"><div class="bag-char-name">${escapeHtml(f.name)}</div><small class="muted">${on ? 'ACTIVE' : 'Off'}</small></div>
            </button>`;
          }).join('')}
        </div>
        <h4 style="margin-top:12px;">Loric (11)</h4>
        <div class="bag-team-grid">
          ${loricList.map((l) => {
            const on = s.loricIds.includes(l.id);
            return `<button class="bag-char-card ${on ? 'selected' : ''}" data-fl-type="loric" data-fl-id="${l.id}">
              <div class="bag-char-info"><div class="bag-char-name">${escapeHtml(l.name)}</div><small class="muted">${on ? 'ACTIVE' : 'Off'}</small></div>
            </button>`;
          }).join('')}
        </div>
      `,
      footerHtml: `<button id="fl-done" class="btn btn-primary">Done</button>`,
      onMount: (m) => {
        m.querySelectorAll('[data-fl-id]').forEach((b) => {
          b.onclick = () => {
            const id = b.dataset.flId;
            const field = b.dataset.flType === 'fabled' ? 'fabledIds' : 'loricIds';
            store.commit((d) => {
              const arr = d[field];
              if (arr.includes(id)) d[field] = arr.filter((x) => x !== id);
              else arr.push(id);
            });
            draw();
          };
        });
        m.querySelector('#fl-done').onclick = () => { closeModal(); navigate('grim'); };
      }
    });
  };
  draw();
}

function openPlayerNotesLogModal() {
  const draw = () => {
    const s = store.state;
    const notes = s.specialState.playerNotesLog || [];
    openModal({
      title: 'My Night & Info Notes',
      bodyHtml: `
        <div style="display:flex;gap:6px;margin-bottom:8px;">
          <input id="pn-input" placeholder="e.g. N1: Empath 1, Chef 0..." style="flex:1;" />
          <button id="pn-add" class="btn btn-primary">+ Log</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${notes.map((n, i) => `<div class="card" style="padding:8px;display:flex;justify-content:space-between;"><span>${escapeHtml(n)}</span><button data-pn-del="${i}">✕</button></div>`).join('') || '<p class="muted">No personal notes logged yet.</p>'}
        </div>
      `,
      footerHtml: `<button id="pn-close" class="btn btn-ghost">Close</button>`,
      onMount: (m) => {
        m.querySelector('#pn-add').onclick = () => {
          const val = m.querySelector('#pn-input').value.trim();
          if (!val) return;
          store.commit((d) => { d.specialState.playerNotesLog.push(val); });
          draw();
        };
        m.querySelectorAll('[data-pn-del]').forEach((b) => {
          b.onclick = () => {
            store.commit((d) => { d.specialState.playerNotesLog.splice(Number(b.dataset.pnDel), 1); });
            draw();
          };
        });
        m.querySelector('#pn-close').onclick = closeModal;
      }
    });
  };
  draw();
}

export function openEndGameModal(autoWinner = null) {
  const s = store.state;
  let winTeam = autoWinner?.team || s.winner?.team || 'good';
  let winReason = autoWinner?.reason || s.winner?.reason || 'Storyteller ended the game.';
  const overrides = {};
  s.seats.forEach((seat) => { overrides[seat.seatIndex] = seat.alignment === winTeam; });

  const draw = () => {
    openModal({
      title: 'End Game & Record Winners',
      closeOnBackdrop: false,
      bodyHtml: `
        <div style="display:flex;gap:8px;margin-bottom:8px;">
          <button id="eg-good" class="btn ${winTeam === 'good' ? 'btn-good' : 'btn-ghost'}" style="flex:1;">GOOD WINS</button>
          <button id="eg-evil" class="btn ${winTeam === 'evil' ? 'btn-evil' : 'btn-ghost'}" style="flex:1;">EVIL WINS</button>
        </div>
        <input id="eg-reason" value="${escapeHtml(winReason)}" style="width:100%;margin-bottom:10px;" />
        <small class="muted">Confirm or override individual Winners (e.g. Politician / Goon / Cult Leader / Ogre):</small>
        <div style="max-height:190px;overflow-y:auto;margin-top:6px;">
          ${s.seats.map((seat) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid var(--border);font-size:12px;">
              <span>${escapeHtml(seat.name)} (${escapeHtml(getCharDef(s.script, seat.trueCharacterId)?.name || 'Unknown')})</span>
              <button class="btn btn-sm ${overrides[seat.seatIndex] ? 'btn-green' : 'btn-evil'}" data-w-ov="${seat.seatIndex}">
                ${overrides[seat.seatIndex] ? 'WON' : 'LOST'}
              </button>
            </div>
          `).join('')}
        </div>
      `,
      footerHtml: `
        <button id="eg-cancel" class="btn btn-ghost">Back</button>
        <button id="eg-save" class="btn btn-primary">${s.mode === 'st' ? 'Save & Open Grim Reveal →' : 'Save Game to History'}</button>
      `,
      onMount: (m) => {
        m.querySelector('#eg-good').onclick = () => {
          winTeam = 'good';
          s.seats.forEach((seat) => { overrides[seat.seatIndex] = seat.alignment === 'good'; });
          draw();
        };
        m.querySelector('#eg-evil').onclick = () => {
          winTeam = 'evil';
          s.seats.forEach((seat) => { overrides[seat.seatIndex] = seat.alignment === 'evil'; });
          draw();
        };
        m.querySelectorAll('[data-w-ov]').forEach((b) => {
          b.onclick = () => {
            const idx = Number(b.dataset.wOv);
            overrides[idx] = !overrides[idx];
            draw();
          };
        });
        m.querySelector('#eg-cancel').onclick = closeModal;
        m.querySelector('#eg-save').onclick = async () => {
          const reason = m.querySelector('#eg-reason').value.trim();
          store.commit((d) => {
            d.winner = { team: winTeam, reason, hereticFlipped: Boolean(autoWinner?.hereticFlipped) };
          });
          const rec = buildGameHistoryRecord(store.state, overrides);
          await saveGameHistoryRecord(rec);
          await clearActiveSession();
          closeModal();
          if (store.state.mode === 'st') {
            navigate('reveal');
          } else {
            showToast('Game saved to History!');
            navigate('menu');
          }
        };
      }
    });
  };
  draw();
}