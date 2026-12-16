import { store, createNewGameState } from '../state.js';
import {
  getActiveSession,
  clearActiveSession,
  listSaves,
  deleteSaveSlot,
  listPlayers,
  ensurePlayer,
  getPlayerUsageCount,
  deletePlayer,
  suggestPlayers,
  renamePlayer,
  mergePlayers,
  listSavedScripts,
  saveScriptTemplate,
  deleteScriptTemplate,
  listTemplates,
  deletePlayerTemplate,
  listGameHistory,
  deleteGameHistoryRecord,
  exportAllData,
  importAllData,
  getSettings,
  saveSettings
} from '../storage.js';
import { BUILTIN_SCRIPTS } from '../data/scripts.js';
import { OFFICIAL_CHARACTERS } from '../data/characters.js';
import { parseScriptJson } from '../scriptLoader.js';
import { computeGlobalGameStats, computePlayerStats } from '../stats.js';
import { generateGrimReveal } from '../revealGenerator.js';
import { registerScreen, navigate, showToast, openModal, closeModal, confirmPopup, escapeHtml } from './router.js';

export function registerMenuAndStatsScreens() {
  registerScreen('menu', renderMainMenu);
  registerScreen('new_game', renderNewGameWizard);
  registerScreen('load_game', renderLoadGame);
  registerScreen('game_stats', renderGameStats);
  registerScreen('game_history', renderGameHistory);
  registerScreen('player_stats', renderPlayerStats);
  registerScreen('player_history', renderPlayerHistory);
  registerScreen('templates', renderTemplatesAndBackup);
}

async function renderMainMenu(root) {
  const active = store.state || (await getActiveSession());
  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';
  wrap.innerHTML = `
    ${active ? `
      <div class="banner banner-good" style="margin-bottom:10px;">
        <div>
          <strong>Active Game in Progress:</strong> ${escapeHtml(active.script?.name || 'Game')}
          (${active.mode === 'player' ? 'Player Mode' : 'Storyteller'} • ${active.seats?.length || 0} players)
        </div>
        <div style="display:flex;gap:6px;">
          <button id="btn-resume-active" class="btn btn-sm btn-good">Resume</button>
          <button id="btn-discard-active" class="btn btn-sm btn-ghost">Discard</button>
        </div>
      </div>
    ` : ''}

    <div class="menu-grid">
      <button class="menu-tile" data-go="new_game">
        <div class="menu-tile-title">🎲 Start New Game</div>
        <div class="menu-tile-desc">Choose Storyteller or Player Mode, load a script JSON, and seat players.</div>
      </button>
      <button class="menu-tile" data-go="load_game">
        <div class="menu-tile-title">💾 Load Game</div>
        <div class="menu-tile-desc">Resume manual saves and automatic Start/End-of-Night checkpoints.</div>
      </button>
      <button class="menu-tile" data-go="game_stats">
        <div class="menu-tile-title">📊 Game Stats</div>
        <div class="menu-tile-desc">Good vs Evil win rates, script popularity, character win %, and common bluffs.</div>
      </button>
      <button class="menu-tile" data-go="game_history">
        <div class="menu-tile-title">📜 Game History</div>
        <div class="menu-tile-desc">Browse past games, winners, final roles, and replay Grim Reveals.</div>
      </button>
      <button class="menu-tile" data-go="player_stats">
        <div class="menu-tile-title">👥 Player Stats</div>
        <div class="menu-tile-desc">Player win rates, Good/Evil splits, top characters, plus Rename/Merge/Delete.</div>
      </button>
      <button class="menu-tile" data-go="player_history">
        <div class="menu-tile-title">🧭 Player History</div>
        <div class="menu-tile-desc">Inspect every game a player participated in, their roles, bluffs, and outcomes.</div>
      </button>
      <button class="menu-tile" data-go="templates">
        <div class="menu-tile-title">🧩 Templates, Scripts &amp; Backup</div>
        <div class="menu-tile-desc">Saved scripts, seating templates, timer settings, Export/Import data, &amp; Rules Tests.</div>
      </button>
    </div>
  `;

  wrap.querySelectorAll('[data-go]').forEach((btn) => {
    btn.onclick = () => navigate(btn.dataset.go);
  });
  wrap.querySelector('#btn-resume-active')?.addEventListener('click', () => {
    store.setState(active, !store.state);
    navigate(active.phase === 'day' ? 'day' : active.phase === 'night' ? 'night' : 'grim');
  });
  wrap.querySelector('#btn-discard-active')?.addEventListener('click', () => {
    confirmPopup('Discard Active Session?', 'Any unsaved progress since the last checkpoint will be lost.', async () => {
      await clearActiveSession();
      store.state = null;
      renderMainMenu(root);
    });
  });

  root.appendChild(wrap);
}

async function renderNewGameWizard(root) {
  let savedScripts = await listSavedScripts();
  const templates = await listTemplates();
  const settings = await getSettings();

  let selectedMode = 'st';
  let selectedScriptKey = `builtin:${BUILTIN_SCRIPTS[0].id}`;
  let selectedScript = parseScriptJson(BUILTIN_SCRIPTS[0].raw, BUILTIN_SCRIPTS[0].name);
  let draftPlayers = [];

  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';

  const draw = async () => {
    savedScripts = await listSavedScripts();
    wrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h2 style="margin:0;">Start New Game</h2>
        <button id="ng-back" class="btn btn-ghost">← Back</button>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <div class="card" style="display:flex;flex-direction:column;gap:10px;">
          <div>
            <div class="grim-sidebar-title">1. Role in This Game</div>
            <div style="display:flex;gap:8px;margin-top:6px;">
              <button id="mode-st" class="btn ${selectedMode === 'st' ? 'btn-primary' : 'btn-ghost'}" style="flex:1;">🎭 Storyteller Mode</button>
              <button id="mode-pl" class="btn ${selectedMode === 'player' ? 'btn-good' : 'btn-ghost'}" style="flex:1;">📝 Player (Notes) Mode</button>
            </div>
            <small class="muted">${selectedMode === 'st'
              ? 'Full Grimoire, Bag Builder, Virtual/Real Bag, Night Assistant, Nightcards, Voting, &amp; Grim Reveal.'
              : 'Note-taking Grimoire: seats default to Unknown (?), tracks claims, guesses, reminders, votes, &amp; Night Notes.'}</small>
          </div>

          <div>
            <div class="grim-sidebar-title">2. Select Script</div>
            <select id="ng-script-select" style="width:100%;margin-top:6px;">
              <optgroup label="Official Editions">
                ${BUILTIN_SCRIPTS.map((s) => `<option value="builtin:${s.id}" ${selectedScriptKey === `builtin:${s.id}` ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
              </optgroup>
              ${savedScripts.length ? `<optgroup label="Saved Scripts">
                ${savedScripts.map((s) => `<option value="saved:${s.id}" ${selectedScriptKey === `saved:${s.id}` ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
              </optgroup>` : ''}
            </select>
            <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;">
              <label class="btn btn-sm btn-ghost">
                📂 Upload JSON
                <input id="ng-upload-json" type="file" accept=".json,application/json" style="display:none;" />
              </label>
              <button id="ng-paste-json" class="btn btn-sm btn-ghost">📋 Paste Script JSON</button>
            </div>
            <div class="banner" style="margin-top:6px;">
              <span><strong>${escapeHtml(selectedScript.name)}</strong> (${selectedScript.charIds.length} roles${selectedScript.activeJinxes.length ? ` • ${selectedScript.activeJinxes.length} jinxes` : ''})</span>
            </div>
          </div>
        </div>

        <div class="card" style="display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div class="grim-sidebar-title">3. Players (${draftPlayers.length})</div>
            ${templates.length ? `
              <select id="ng-tpl-select" style="min-height:30px;padding:2px 6px;font-size:12px;">
                <option value="">Load Seating Template...</option>
                ${templates.map((t) => `<option value="${t.id}">${escapeHtml(t.name)} (${t.seats.length}p)</option>`).join('')}
              </select>
            ` : ''}
          </div>

          <div style="display:flex;gap:6px;">
            <input id="ng-player-input" type="text" placeholder="Type player name..." style="flex:1;" />
            <label style="display:flex;align-items:center;gap:4px;font-size:12px;">
              <input id="ng-is-trav" type="checkbox" style="min-height:auto;" /> Traveller
            </label>
            <button id="ng-add-player" class="btn btn-primary">+ Add</button>
          </div>
          <div id="ng-suggestions" class="autocomplete-list"></div>

          <div style="max-height:150px;overflow-y:auto;display:flex;flex-wrap:wrap;gap:6px;">
            ${draftPlayers.map((p, idx) => `
              <span class="pill ${p.isTraveller ? 'pill-warn' : ''}" style="display:inline-flex;align-items:center;gap:6px;padding:4px 8px;">
                ${idx + 1}. ${escapeHtml(p.name)}${p.isTraveller ? ' (T)' : ''}
                <button data-rm="${idx}" style="color:#f87171;font-weight:800;">✕</button>
              </span>
            `).join('') || '<span class="muted">Add at least 5 players (or start empty and add on the Grim).</span>'}
          </div>

          <button id="ng-start-game" class="btn btn-green btn-lg" style="margin-top:auto;">Enter Grimoire →</button>
        </div>
      </div>
    `;

    wrap.querySelector('#ng-back').onclick = () => navigate('menu');
    wrap.querySelector('#mode-st').onclick = () => { selectedMode = 'st'; draw(); };
    wrap.querySelector('#mode-pl').onclick = () => { selectedMode = 'player'; draw(); };

    wrap.querySelector('#ng-script-select').onchange = (e) => {
      const val = e.target.value;
      selectedScriptKey = val;
      if (val.startsWith('builtin:')) {
        const b = BUILTIN_SCRIPTS.find((x) => x.id === val.slice(8));
        if (b) selectedScript = parseScriptJson(b.raw, b.name);
      } else if (val.startsWith('saved:')) {
        const sv = savedScripts.find((x) => x.id === val.slice(6));
        if (sv) selectedScript = parseScriptJson(sv.raw, sv.name);
      }
      draw();
    };

    wrap.querySelector('#ng-upload-json').onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseScriptJson(text, file.name.replace(/\.json$/i, ''));
        selectedScript = parsed;
        const saved = await saveScriptTemplate({ name: parsed.name, author: parsed.author, raw: JSON.parse(text) });
        selectedScriptKey = `saved:${saved.id}`;
        showToast(`Loaded "${parsed.name}"`);
        draw();
      } catch (err) {
        showToast('Invalid JSON: ' + err.message);
      }
    };

    wrap.querySelector('#ng-paste-json').onclick = () => {
      openModal({
        title: 'Paste BotC Script JSON',
        bodyHtml: `<textarea id="paste-scr-box" rows="8" style="width:100%;" placeholder='[{"id":"_meta","name":"My Script"},"washerwoman",...]'></textarea>`,
        footerHtml: `<button id="paste-scr-ok" class="btn btn-primary">Load &amp; Save Script</button>`,
        onMount: (m) => {
          m.querySelector('#paste-scr-ok').onclick = async () => {
            try {
              const txt = m.querySelector('#paste-scr-box').value;
              const parsed = parseScriptJson(txt, 'Pasted Script');
              selectedScript = parsed;
              const saved = await saveScriptTemplate({ name: parsed.name, author: parsed.author, raw: JSON.parse(txt) });
              selectedScriptKey = `saved:${saved.id}`;
              closeModal();
              showToast(`Loaded "${parsed.name}"`);
              draw();
            } catch (err) {
              showToast('Parse error: ' + err.message);
            }
          };
        }
      });
    };

    wrap.querySelector('#ng-tpl-select')?.addEventListener('change', (e) => {
      const tpl = templates.find((t) => t.id === e.target.value);
      if (tpl) {
        draftPlayers = tpl.seats.map((s) => ({ ...s }));
        draw();
      }
    });

    const inputEl = wrap.querySelector('#ng-player-input');
    const sugEl = wrap.querySelector('#ng-suggestions');
    const refreshSuggest = async () => {
      const existingNames = draftPlayers.map((p) => p.name);
      const sugs = await suggestPlayers(inputEl.value, existingNames);
      sugEl.innerHTML = sugs.map((p) => `<button class="autocomplete-item" data-sug="${escapeHtml(p.name)}">${escapeHtml(p.name)}</button>`).join('');
      sugEl.querySelectorAll('[data-sug]').forEach((b) => {
        b.onclick = () => addName(b.dataset.sug);
      });
    };
    inputEl.oninput = refreshSuggest;
    refreshSuggest();

    const addName = async (rawName) => {
      const clean = String(rawName || '').trim();
      if (!clean) return;
      if (draftPlayers.some((p) => p.name.toLowerCase() === clean.toLowerCase())) {
        showToast(`"${clean}" is already in the circle (no duplicate names on Grim).`);
        return;
      }
      const pRec = await ensurePlayer(clean);
      const isTrav = wrap.querySelector('#ng-is-trav').checked;
      draftPlayers.push({ playerId: pRec.id, name: pRec.name, isTraveller: isTrav });
      draw();
      setTimeout(() => wrap.querySelector('#ng-player-input')?.focus(), 20);
    };

    wrap.querySelector('#ng-add-player').onclick = () => addName(inputEl.value);
    inputEl.onkeydown = (e) => { if (e.key === 'Enter') addName(inputEl.value); };

    wrap.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = async () => {
        const idx = Number(b.dataset.rm);
        const removed = draftPlayers[idx];
        draftPlayers.splice(idx, 1);
        if (removed?.playerId) {
          const usage = await getPlayerUsageCount(removed.playerId);
          if (usage.games === 0) {
            openModal({
              title: `Delete "${removed.name}"?`,
              bodyHtml: `<p>"${escapeHtml(removed.name)}" has 0 recorded games. Keep them in your saved players list or delete permanently?</p>`,
              footerHtml: `
                <button id="del-keep" class="btn btn-ghost">Keep in List</button>
                <button id="del-perm" class="btn btn-evil">Delete Permanently</button>
              `,
              onMount: (m) => {
                m.querySelector('#del-keep').onclick = () => { closeModal(); draw(); };
                m.querySelector('#del-perm').onclick = async () => {
                  await deletePlayer(removed.playerId);
                  closeModal();
                  showToast(`Deleted "${removed.name}"`);
                  draw();
                };
              }
            });
            return;
          }
        }
        draw();
      };
    });

    wrap.querySelector('#ng-start-game').onclick = () => {
      const state = createNewGameState({
        mode: selectedMode,
        script: selectedScript,
        players: draftPlayers,
        settings
      });
      store.setState(state, true);
      navigate('grim');
    };
  };

  draw();
  root.appendChild(wrap);
}

async function renderLoadGame(root) {
  const saves = await listSaves();
  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';
  wrap.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h2 style="margin:0;">Load Saved Game</h2>
      <button id="lg-back" class="btn btn-ghost">← Menu</button>
    </div>
    ${saves.length === 0 ? '<p class="muted">No saved games yet. Auto-saves are created automatically at the start and end of every Night phase.</p>' : ''}
    <div style="display:flex;flex-direction:column;gap:8px;">
      ${saves.map((s) => `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
          <div>
            <strong>${escapeHtml(s.name)}</strong>
            <span class="pill ${s.kind === 'manual' ? 'pill-accent' : ''}">${s.kind === 'manual' ? 'Manual' : 'Auto'}</span>
            <span class="pill">${s.mode === 'player' ? 'Player' : 'ST'}</span>
            <div class="muted" style="font-size:12px;">${escapeHtml(s.scriptName)} • ${s.playerCount}p • ${new Date(s.updatedAt).toLocaleString()}</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-sm btn-primary" data-load="${s.id}">Load</button>
            <button class="btn btn-sm btn-ghost" data-del="${s.id}">🗑</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
  wrap.querySelector('#lg-back').onclick = () => navigate('menu');
  wrap.querySelectorAll('[data-load]').forEach((b) => {
    b.onclick = () => {
      const rec = saves.find((x) => x.id === b.dataset.load);
      if (rec?.snapshot) {
        store.setState(rec.snapshot, true);
        navigate(rec.snapshot.phase === 'day' ? 'day' : rec.snapshot.phase === 'night' ? 'night' : 'grim');
      }
    };
  });
  wrap.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = () => confirmPopup('Delete Save?', 'Remove this saved checkpoint permanently?', async () => {
      await deleteSaveSlot(b.dataset.del);
      renderLoadGame(root);
    });
  });
  root.appendChild(wrap);
}

async function renderGameStats(root) {
  const history = await listGameHistory();
  let modeFilter = 'st';
  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';

  const draw = () => {
    const st = computeGlobalGameStats(history, modeFilter);
    wrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h2 style="margin:0;">Game Stats</h2>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm ${modeFilter === 'st' ? 'btn-primary' : 'btn-ghost'}" data-mf="st">Storytold Games</button>
          <button class="btn btn-sm ${modeFilter === 'player' ? 'btn-good' : 'btn-ghost'}" data-mf="player">Player Mode</button>
          <button class="btn btn-sm ${modeFilter === 'all' ? 'btn-accent' : 'btn-ghost'}" data-mf="all">All</button>
          <button id="gs-back" class="btn btn-ghost">← Menu</button>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-box"><div class="stat-val">${st.totalGames}</div><div class="stat-lbl">Games Recorded</div></div>
        <div class="stat-box"><div class="stat-val text-good">${st.goodWinPct}%</div><div class="stat-lbl">Good Wins (${st.goodWins})</div></div>
        <div class="stat-box"><div class="stat-val text-evil">${st.evilWinPct}%</div><div class="stat-lbl">Evil Wins (${st.evilWins})</div></div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-top:12px;">
        <div class="card">
          <h4>Top Scripts</h4>
          ${st.topScripts.slice(0, 12).map(([n, c]) => `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;"><span>${escapeHtml(n)}</span><strong>${c}</strong></div>`).join('') || '<p class="muted">No games yet.</p>'}
        </div>
        <div class="card">
          <h4>Character Play / Win Rates</h4>
          ${st.characterStats.slice(0, 14).map((c) => {
            const pct = Math.round((c.wins / c.played) * 100);
            const name = OFFICIAL_CHARACTERS[c.id]?.name || c.id;
            return `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;"><span>${escapeHtml(name)}</span><strong>${c.wins}/${c.played} (${pct}%)</strong></div>`;
          }).join('') || '<p class="muted">No data yet.</p>'}
        </div>
        <div class="card">
          <h4>Most Common Bluffs</h4>
          ${st.commonBluffs.slice(0, 12).map(([id, c]) => `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;"><span>${escapeHtml(OFFICIAL_CHARACTERS[id]?.name || id)}</span><strong>${c}</strong></div>`).join('') || '<p class="muted">No bluffs recorded.</p>'}
        </div>
      </div>
    `;
    wrap.querySelector('#gs-back').onclick = () => navigate('menu');
    wrap.querySelectorAll('[data-mf]').forEach((b) => { b.onclick = () => { modeFilter = b.dataset.mf; draw(); }; });
  };
  draw();
  root.appendChild(wrap);
}

async function renderGameHistory(root) {
  const history = await listGameHistory();
  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';
  wrap.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h2 style="margin:0;">Game History (${history.length})</h2>
      <button id="gh-back" class="btn btn-ghost">← Menu</button>
    </div>
    <div style="display:flex;flex-direction:column;gap:8px;">
      ${history.map((g) => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${escapeHtml(g.scriptName)}</strong>
              <span class="pill ${g.winnerTeam === 'good' ? 'pill-good' : 'pill-evil'}">${g.winnerTeam.toUpperCase()} WON</span>
              <span class="pill">${g.mode === 'player' ? 'Player Mode' : 'Storytold'}</span>
              <span class="muted" style="font-size:12px;">${new Date(g.date).toLocaleDateString()} • ${g.playerCount}p • ${g.dayCount} days</span>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-sm btn-primary" data-view="${g.id}">Inspect / Reveal</button>
              <button class="btn btn-sm btn-ghost" data-del="${g.id}">🗑</button>
            </div>
          </div>
          <div class="muted" style="font-size:12px;margin-top:4px;">${escapeHtml(g.winReason)}</div>
        </div>
      `).join('') || '<p class="muted">No completed games recorded yet.</p>'}
    </div>
  `;
  wrap.querySelector('#gh-back').onclick = () => navigate('menu');
  wrap.querySelectorAll('[data-view]').forEach((b) => {
    b.onclick = () => {
      const g = history.find((x) => x.id === b.dataset.view);
      if (!g) return;
      const rows = (g.seats || []).map((s) => `
        <div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--border);font-size:12px;">
          <span><strong>${escapeHtml(s.name)}</strong> (${escapeHtml(OFFICIAL_CHARACTERS[s.trueCharacterId]?.name || s.trueCharacterId)})</span>
          <span class="${s.won ? 'text-green' : 'text-evil'}">${s.endingAlignment.toUpperCase()} • ${s.won ? 'WON' : 'LOST'}</span>
        </div>
      `).join('');
      const revealBeats = generateGrimReveal({
        script: { name: g.scriptName },
        seats: g.seats.map((s, idx) => ({ ...s, seatIndex: idx, alignment: s.endingAlignment })),
        timeline: g.timeline || [],
        winner: { team: g.winnerTeam, reason: g.winReason }
      });
      openModal({
        title: `${g.scriptName} — ${new Date(g.date).toLocaleDateString()}`,
        bodyHtml: `<div>${rows}</div><h4 style="margin-top:12px;">Saved Grim Reveal</h4>${revealBeats.map((bt) => `<div class="reveal-beat" style="margin-bottom:6px;"><strong>${escapeHtml(bt.title)}</strong><div style="white-space:pre-line;font-size:12px;">${escapeHtml(bt.body)}</div></div>`).join('')}`,
        footerHtml: `<button id="gh-ok" class="btn btn-primary">Close</button>`,
        onMount: (r) => { r.querySelector('#gh-ok').onclick = closeModal; }
      });
    };
  });
  wrap.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = () => confirmPopup('Delete Game Record?', 'This removes this game from Game & Player Stats.', async () => {
      await deleteGameHistoryRecord(b.dataset.del);
      renderGameHistory(root);
    });
  });
  root.appendChild(wrap);
}

async function renderPlayerStats(root) {
  let players = await listPlayers();
  const history = await listGameHistory();
  let modeFilter = 'st';
  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';

  const draw = async () => {
    players = await listPlayers();
    const pStats = computePlayerStats(history, players, modeFilter);
    wrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h2 style="margin:0;">Player Stats &amp; Profiles</h2>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm ${modeFilter === 'st' ? 'btn-primary' : 'btn-ghost'}" data-mf="st">ST Games</button>
          <button class="btn btn-sm ${modeFilter === 'player' ? 'btn-good' : 'btn-ghost'}" data-mf="player">Player Mode</button>
          <button id="ps-back" class="btn btn-ghost">← Menu</button>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;">
        ${pStats.map((ps) => {
          const wr = ps.games ? Math.round((ps.wins / ps.games) * 100) : 0;
          const gWr = ps.goodGames ? Math.round((ps.goodWins / ps.goodGames) * 100) : 0;
          const eWr = ps.evilGames ? Math.round((ps.evilWins / ps.evilGames) * 100) : 0;
          const topRole = Object.entries(ps.chars).sort((a, b) => b[1] - a[1])[0];
          const topBluff = Object.entries(ps.bluffs).sort((a, b) => b[1] - a[1])[0];
          return `
            <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div>
                <strong>${escapeHtml(ps.name)}</strong>
                <span class="pill">${ps.wins}/${ps.games} Wins (${wr}%)</span>
                <span class="pill pill-good">Good ${gWr}% (${ps.goodGames})</span>
                <span class="pill pill-evil">Evil ${eWr}% (${ps.evilGames})</span>
                <div class="muted" style="font-size:11px;margin-top:3px;">
                  Top Role: ${topRole ? `${OFFICIAL_CHARACTERS[topRole[0]]?.name || topRole[0]} (${topRole[1]}x)` : '—'} •
                  Fav Bluff: ${topBluff ? `${OFFICIAL_CHARACTERS[topBluff[0]]?.name || topBluff[0]} (${topBluff[1]}x)` : '—'}
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm btn-ghost" data-rename="${ps.playerId}" data-name="${escapeHtml(ps.name)}">Rename</button>
                <button class="btn btn-sm btn-ghost" data-merge="${ps.playerId}" data-name="${escapeHtml(ps.name)}">Merge</button>
                <button class="btn btn-sm btn-ghost" data-delplr="${ps.playerId}" data-name="${escapeHtml(ps.name)}" data-games="${ps.games}">🗑</button>
              </div>
            </div>
          `;
        }).join('') || '<p class="muted">No saved players yet.</p>'}
      </div>
    `;
    wrap.querySelector('#ps-back').onclick = () => navigate('menu');
    wrap.querySelectorAll('[data-mf]').forEach((b) => { b.onclick = () => { modeFilter = b.dataset.mf; draw(); }; });

    wrap.querySelectorAll('[data-rename]').forEach((b) => {
      b.onclick = () => {
        openModal({
          title: `Rename "${b.dataset.name}"`,
          bodyHtml: `<input id="ren-input" value="${escapeHtml(b.dataset.name)}" style="width:100%;" />`,
          footerHtml: `<button id="ren-ok" class="btn btn-primary">Save Name</button>`,
          onMount: (m) => {
            m.querySelector('#ren-ok').onclick = async () => {
              try {
                await renamePlayer(b.dataset.rename, m.querySelector('#ren-input').value);
                closeModal();
                draw();
              } catch (err) {
                showToast(err.message);
              }
            };
          }
        });
      };
    });

    wrap.querySelectorAll('[data-merge]').forEach((b) => {
      b.onclick = () => {
        const others = players.filter((p) => p.id !== b.dataset.merge);
        openModal({
          title: `Merge "${b.dataset.name}" into...`,
          bodyHtml: `<select id="mrg-sel" style="width:100%;">${others.map((o) => `<option value="${o.id}">${escapeHtml(o.name)}</option>`).join('')}</select>`,
          footerHtml: `<button id="mrg-ok" class="btn btn-warn">Merge Profiles</button>`,
          onMount: (m) => {
            m.querySelector('#mrg-ok').onclick = async () => {
              const targetId = m.querySelector('#mrg-sel').value;
              if (!targetId) return;
              await mergePlayers(b.dataset.merge, targetId);
              closeModal();
              draw();
            };
          }
        });
      };
    });

    wrap.querySelectorAll('[data-delplr]').forEach((b) => {
      b.onclick = () => {
        const gamesCnt = Number(b.dataset.games);
        const msg = gamesCnt > 0
          ? `"${b.dataset.name}" appears in ${gamesCnt} saved game(s). Remove them from the saved players list?`
          : `Delete "${b.dataset.name}" permanently from your player list?`;
        confirmPopup(`Delete "${b.dataset.name}"?`, msg, async () => {
          await deletePlayer(b.dataset.delplr);
          showToast(`Deleted "${b.dataset.name}"`);
          draw();
        });
      };
    });
  };
  draw();
  root.appendChild(wrap);
}

async function renderPlayerHistory(root) {
  const players = await listPlayers();
  const history = await listGameHistory();
  let selectedId = players[0]?.id || '';
  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';

  const draw = () => {
    const games = history.filter((g) => (g.seats || []).some((s) => s.playerId === selectedId));
    wrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h2 style="margin:0;">Player History</h2>
        <div style="display:flex;gap:8px;align-items:center;">
          <select id="ph-player-sel">
            ${players.map((p) => `<option value="${p.id}" ${p.id === selectedId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
          </select>
          <button id="ph-back" class="btn btn-ghost">← Menu</button>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;">
        ${games.map((g) => {
          const entry = g.seats.find((s) => s.playerId === selectedId);
          return `
            <div class="card" style="display:flex;justify-content:space-between;align-items:center;">
              <div>
                <strong>${escapeHtml(g.scriptName)}</strong>
                <span class="pill ${entry.won ? 'pill-green' : 'pill-evil'}">${entry.won ? 'WON' : 'LOST'}</span>
                <span class="pill">${escapeHtml(OFFICIAL_CHARACTERS[entry.trueCharacterId]?.name || entry.trueCharacterId)}</span>
                <div class="muted" style="font-size:12px;">
                  ${new Date(g.date).toLocaleString()} • Ended ${entry.endingAlignment.toUpperCase()}
                  ${entry.bluffs?.length ? ` • Bluffed: ${entry.bluffs.map((b) => OFFICIAL_CHARACTERS[b]?.name || b).join(', ')}` : ''}
                </div>
              </div>
              <div class="muted" style="font-size:12px;">${entry.diedDay || 'Survived'}</div>
            </div>
          `;
        }).join('') || '<p class="muted">No games recorded for this player yet.</p>'}
      </div>
    `;
    wrap.querySelector('#ph-back').onclick = () => navigate('menu');
    wrap.querySelector('#ph-player-sel')?.addEventListener('change', (e) => {
      selectedId = e.target.value;
      draw();
    });
  };
  draw();
  root.appendChild(wrap);
}

async function renderTemplatesAndBackup(root) {
  const scripts = await listSavedScripts();
  const templates = await listTemplates();
  const settings = await getSettings();

  const wrap = document.createElement('div');
  wrap.className = 'scroll-screen';
  wrap.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h2 style="margin:0;">Templates, Settings &amp; Backup</h2>
      <div style="display:flex;gap:6px;">
        <a href="tests.html" target="_blank" class="btn btn-sm btn-ghost">🧪 Run Rules Tests</a>
        <button id="tb-back" class="btn btn-ghost">← Menu</button>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div class="card">
        <h4>Export / Import All App Data</h4>
        <p class="muted" style="font-size:12px;">Includes all players, stats, history, saved scripts, circle templates, custom reminders, and settings.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-export-all" class="btn btn-primary">⬇ Export Backup JSON</button>
          <label class="btn btn-ghost">
            ⬆ Import File
            <input id="inp-import-file" type="file" accept=".json,application/json" style="display:none;" />
          </label>
          <button id="btn-import-paste" class="btn btn-ghost">📋 Paste Backup JSON</button>
        </div>

        <h4 style="margin-top:14px;">Default Day Timers &amp; Hardware</h4>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
          <label><small>Private (s)</small><input id="set-priv" type="number" value="${settings.timers.private}" style="width:100%;" /></label>
          <label><small>Public (s)</small><input id="set-pub" type="number" value="${settings.timers.public}" style="width:100%;" /></label>
          <label><small>Noms (s)</small><input id="set-nom" type="number" value="${settings.timers.nomination}" style="width:100%;" /></label>
        </div>
        <div style="display:flex;gap:12px;margin-top:8px;flex-wrap:wrap;font-size:12px;">
          <label><input id="set-wake" type="checkbox" ${settings.keepAwake ? 'checked' : ''} style="min-height:auto;" /> Keep Screen Awake</label>
          <label><input id="set-snd" type="checkbox" ${settings.soundEnabled ? 'checked' : ''} style="min-height:auto;" /> Alarm Sound</label>
          <label><input id="set-vib" type="checkbox" ${settings.vibrateEnabled ? 'checked' : ''} style="min-height:auto;" /> Vibration</label>
        </div>
        <button id="btn-save-settings" class="btn btn-sm btn-green" style="margin-top:8px;">Save Settings</button>
      </div>

      <div class="card">
        <h4>Saved Scripts (${scripts.length})</h4>
        <div style="max-height:130px;overflow-y:auto;">
          ${scripts.map((s) => `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12px;"><span>${escapeHtml(s.name)}</span><button class="btn btn-sm btn-ghost" data-del-scr="${s.id}">✕</button></div>`).join('') || '<p class="muted">No custom scripts saved yet.</p>'}
        </div>
        <h4 style="margin-top:10px;">Saved Player Seating Templates (${templates.length})</h4>
        <div style="max-height:130px;overflow-y:auto;">
          ${templates.map((t) => `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:12px;"><span>${escapeHtml(t.name)} (${t.seats.length}p)</span><button class="btn btn-sm btn-ghost" data-del-tpl="${t.id}">✕</button></div>`).join('') || '<p class="muted">Save your circle directly from the Grimoire sidebar!</p>'}
        </div>
      </div>
    </div>
  `;

  wrap.querySelector('#tb-back').onclick = () => navigate('menu');
  wrap.querySelector('#btn-export-all').onclick = async () => {
    const data = await exportAllData();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `botc_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast('Backup exported!');
  };

  const handleImport = async (rawStr) => {
    try {
      await importAllData(rawStr, 'merge');
      showToast('Backup imported successfully!');
      renderTemplatesAndBackup(root);
    } catch (err) {
      showToast('Import failed: ' + err.message);
    }
  };

  wrap.querySelector('#inp-import-file').onchange = async (e) => {
    const f = e.target.files?.[0];
    if (f) handleImport(await f.text());
  };
  wrap.querySelector('#btn-import-paste').onclick = () => {
    openModal({
      title: 'Paste Backup JSON',
      bodyHtml: `<textarea id="imp-paste" rows="8" style="width:100%;"></textarea>`,
      footerHtml: `<button id="imp-ok" class="btn btn-primary">Import</button>`,
      onMount: (m) => {
        m.querySelector('#imp-ok').onclick = async () => {
          await handleImport(m.querySelector('#imp-paste').value);
          closeModal();
        };
      }
    });
  };

  wrap.querySelector('#btn-save-settings').onclick = async () => {
    await saveSettings({
      ...settings,
      timers: {
        private: Math.max(10, Number(wrap.querySelector('#set-priv').value) || 300),
        public: Math.max(10, Number(wrap.querySelector('#set-pub').value) || 180),
        nomination: Math.max(10, Number(wrap.querySelector('#set-nom').value) || 180)
      },
      keepAwake: wrap.querySelector('#set-wake').checked,
      soundEnabled: wrap.querySelector('#set-snd').checked,
      vibrateEnabled: wrap.querySelector('#set-vib').checked
    });
    showToast('Settings saved!');
  };

  wrap.querySelectorAll('[data-del-scr]').forEach((b) => {
    b.onclick = () => confirmPopup('Delete Script?', 'Remove saved script template?', async () => {
      await deleteScriptTemplate(b.dataset.delScr);
      renderTemplatesAndBackup(root);
    });
  });
  wrap.querySelectorAll('[data-del-tpl]').forEach((b) => {
    b.onclick = () => confirmPopup('Delete Seating Template?', 'Remove saved player template?', async () => {
      await deletePlayerTemplate(b.dataset.delTpl);
      renderTemplatesAndBackup(root);
    });
  });

  root.appendChild(wrap);
}