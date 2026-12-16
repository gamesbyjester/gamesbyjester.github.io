import { store } from '../state.js';
import { getCharDef } from '../scriptLoader.js';
import { registersAsAlive } from '../engine.js';
import { BASE_DISTRIBUTIONS } from '../bagLogic.js';

const screens = new Map();
let currentRoute = 'menu';
let curtainInterval = null;

export function registerScreen(name, renderFn) {
  screens.set(name, renderFn);
}

export function getCurrentRoute() {
  return currentRoute;
}

export function navigate(route, params = {}) {
  currentRoute = route;
  const isPlayerScreen = route === 'vbag' || Boolean(params.playerLocked);
  store.setPlayerFacingLocked(isPlayerScreen);
  renderCurrentScreen(params);
}

export function renderCurrentScreen(params = {}) {
  const root = document.getElementById('screen-root');
  if (!root) return;
  const renderer = screens.get(currentRoute);
  updateTopBar();
  if (renderer) {
    root.innerHTML = '';
    renderer(root, params);
  }
}

export function updateTopBar() {
  const topBar = document.getElementById('top-bar');
  const btnUndo = document.getElementById('btn-undo');
  const btnRedo = document.getElementById('btn-redo');
  const titleEl = document.getElementById('topbar-title');
  const subEl = document.getElementById('topbar-subtitle');
  const modePill = document.getElementById('mode-pill');
  const phasePill = document.getElementById('phase-pill');
  const btnRef = document.getElementById('btn-ref-sheet');
  const btnPrivacy = document.getElementById('btn-privacy');

  if (!topBar) return;
  topBar.classList.toggle('player-locked', store.playerFacingLocked);

  btnUndo.disabled = !store.canUndo();
  btnRedo.disabled = !store.canRedo();

  const state = store.state;
  const inGameRoutes = ['grim', 'bag', 'vbag', 'rbag', 'night', 'day', 'vote', 'reveal'];
  const inGame = Boolean(state && inGameRoutes.includes(currentRoute));

  if (inGame) {
    titleEl.textContent = state.script?.name || 'Game';
    subEl.textContent = `${state.seats.length} players • N${state.nightNumber} D${state.dayNumber}`;
    modePill.textContent = state.mode === 'player' ? 'PLAYER' : 'ST';
    modePill.className = `pill ${state.mode === 'player' ? 'pill-good' : 'pill-accent'}`;
    phasePill.textContent = currentRoute.toUpperCase();
    phasePill.classList.remove('hidden');
    btnRef.classList.remove('hidden');
    btnPrivacy.classList.toggle('hidden', state.mode === 'player');
  } else {
    titleEl.textContent = 'Clocktower Grimoire Assistant';
    subEl.textContent = currentRoute === 'menu' ? 'Landscape Mobile Edition' : currentRoute.replace('_', ' ').toUpperCase();
    modePill.classList.add('hidden');
    phasePill.classList.add('hidden');
    btnRef.classList.add('hidden');
    btnPrivacy.classList.add('hidden');
  }
}

export function initRouterShell() {
  document.getElementById('btn-nav-menu')?.addEventListener('click', () => navigate('menu'));
  document.getElementById('btn-undo')?.addEventListener('click', () => {
    if (store.undo()) {
      renderCurrentScreen();
      showToast('Undone');
    }
  });
  document.getElementById('btn-redo')?.addEventListener('click', () => {
    if (store.redo()) {
      renderCurrentScreen();
      showToast('Redone');
    }
  });
  document.getElementById('btn-ref-sheet')?.addEventListener('click', openReferenceSheetModal);
  document.getElementById('btn-privacy')?.addEventListener('click', openPrivacyCurtain);
  document.getElementById('btn-reveal-curtain')?.addEventListener('click', closePrivacyCurtain);
  document.getElementById('btn-dismiss-portrait')?.addEventListener('click', () => {
    document.getElementById('portrait-hint')?.classList.add('hidden');
  });

  store.subscribe(() => updateTopBar());
}

export function showToast(msg, duration = 2600) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

export function openModal({ title, bodyHtml, footerHtml = '', onMount = null, closeOnBackdrop = true }) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.classList.remove('hidden');
  root.innerHTML = `
    <div class="modal-card">
      <div class="modal-header">
        <strong>${escapeHtml(title)}</strong>
        <button id="modal-close-x" class="btn btn-sm btn-ghost">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;
  root.querySelector('#modal-close-x')?.addEventListener('click', closeModal);
  root.onclick = (e) => {
    if (closeOnBackdrop && e.target === root) closeModal();
  };
  if (onMount) onMount(root);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.classList.add('hidden');
  root.innerHTML = '';
}

export function confirmPopup(title, message, onConfirm) {
  openModal({
    title,
    bodyHtml: `<p>${escapeHtml(message)}</p>`,
    footerHtml: `
      <button id="conf-no" class="btn btn-ghost">Cancel</button>
      <button id="conf-yes" class="btn btn-evil">Are You Sure? Confirm</button>
    `,
    onMount: (root) => {
      root.querySelector('#conf-no').onclick = closeModal;
      root.querySelector('#conf-yes').onclick = () => {
        closeModal();
        onConfirm();
      };
    }
  });
}

export function openPrivacyCurtain() {
  const curtain = document.getElementById('privacy-curtain');
  if (!curtain) return;
  curtain.classList.remove('hidden');
  const s = store.state;
  document.getElementById('privacy-script-name').textContent = s?.script?.name || 'Blood on the Clocktower';
  const aliveCount = s ? s.seats.filter((x) => registersAsAlive(x)).length : 0;
  document.getElementById('privacy-public-summary').innerHTML = s
    ? `<span class="pill">Day ${s.dayNumber}</span> <span class="pill">${aliveCount} / ${s.seats.length} Alive</span>`
    : '';
  const updateClock = () => {
    const now = new Date();
    document.getElementById('privacy-clock').textContent = now.toTimeString().slice(0, 5);
  };
  updateClock();
  curtainInterval = setInterval(updateClock, 15000);
}

export function closePrivacyCurtain() {
  document.getElementById('privacy-curtain')?.classList.add('hidden');
  if (curtainInterval) {
    clearInterval(curtainInterval);
    curtainInterval = null;
  }
}

export function openReferenceSheetModal() {
  const s = store.state;
  if (!s) return;
  const distRows = Object.entries(BASE_DISTRIBUTIONS)
    .map(([n, d]) => `<tr><td>${n}</td><td>${d.townsfolk}</td><td>${d.outsider}</td><td>${d.minion}</td><td>${d.demon}</td></tr>`)
    .join('');

  const jinxHtml = (s.script.activeJinxes || []).length
    ? s.script.activeJinxes.map((j) => `<div class="banner" style="margin-bottom:4px;"><span><strong>${getCharDef(s.script, j.a)?.name || j.a} / ${getCharDef(s.script, j.b)?.name || j.b}:</strong> ${escapeHtml(j.reason)}</span></div>`).join('')
    : '<p class="muted">No active Djinn jinxes on this script.</p>';

  const bootHtml = (s.script.bootlegger || []).length
    ? s.script.bootlegger.map((b) => `<div class="banner banner-warn" style="margin-bottom:4px;">${escapeHtml(b)}</div>`).join('')
    : '';

  const charHtml = (s.script.charIds || []).map((id) => {
    const c = getCharDef(s.script, id);
    return `<div style="padding:4px 0;border-bottom:1px solid var(--border);"><strong>${escapeHtml(c?.name || id)}</strong> <span class="pill">${c?.team}</span><br><small class="muted">${escapeHtml(c?.ability || '')}</small></div>`;
  }).join('');

  openModal({
    title: `Reference — ${s.script.name}`,
    bodyHtml: `
      ${s.mode === 'st' && s.demonBluffs?.length ? `
        <div class="banner banner-good" style="margin-bottom:8px;">
          <span><strong>Demon Bluffs:</strong> ${s.demonBluffs.map((id) => escapeHtml(getCharDef(s.script, id)?.name || id)).join(', ')}</span>
        </div>
      ` : ''}
      ${bootHtml ? `<h4>Bootlegger Rules</h4>${bootHtml}` : ''}
      <h4>Active Jinxes (${s.script.activeJinxes?.length || 0})</h4>
      ${jinxHtml}
      <h4 style="margin-top:12px;">Script Characters</h4>
      <div>${charHtml}</div>
      <h4 style="margin-top:12px;">First Night Order</h4>
      <p class="muted">${s.script.firstNightOrder.map((id) => getCharDef(s.script, id)?.name || id).join(' → ')}</p>
      <h4>Other Nights Order</h4>
      <p class="muted">${s.script.otherNightOrder.map((id) => getCharDef(s.script, id)?.name || id).join(' → ')}</p>
      <h4>Base Distribution Table</h4>
      <table style="width:100%;text-align:center;border-collapse:collapse;font-size:12px;">
        <thead><tr><th>Players</th><th>Town</th><th>Outsider</th><th>Minion</th><th>Demon</th></tr></thead>
        <tbody>${distRows}</tbody>
      </table>
    `,
    footerHtml: `<button id="ref-ok" class="btn btn-primary">Close</button>`,
    onMount: (r) => { r.querySelector('#ref-ok').onclick = closeModal; }
  });
}

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}