import { saveActiveSession, saveGameSlot, uid } from './storage.js';

export const SCHEMA_VERSION = 1;

export function generateOvalPositions(count) {
  const positions = [];
  const cx = 50;
  const cy = 50;
  const rx = 41;
  const ry = 36;
  for (let i = 0; i < count; i++) {
    // Start at top (12 o'clock) and proceed clockwise
    const theta = -Math.PI / 2 + (i / Math.max(1, count)) * Math.PI * 2;
    positions.push({
      x: Math.round((cx + rx * Math.cos(theta)) * 100) / 100,
      y: Math.round((cy + ry * Math.sin(theta)) * 100) / 100
    });
  }
  return positions;
}

export function createSeat({
  seatIndex,
  playerId,
  name,
  x,
  y,
  isTraveller = false,
  mode = 'st'
}) {
  return {
    seatIndex,
    playerId,
    name,
    x,
    y,
    isTraveller,
    trueCharacterId: mode === 'player' ? 'unknown' : null,
    perceivedCharacterId: mode === 'player' ? 'unknown' : null,
    gainedAbilityIds: [],
    alignment: 'good',
    isDead: false,
    registersAsDead: false, // Zombuul 1st death
    hasGhostVote: true,
    pendingNightDeathTrigger: false,
    droisonSources: [],
    reminders: [],
    bluffs: [],
    accusedOf: [],
    claimedCharacterHistory: [],
    characterHistory: [],
    deathHistory: [],
    notes: '',
    wokeDueToOwnAbility: false,
    malfunctionedTonight: false,
    exileCalledToday: false,
    wasExecutedToday: false,
    lastNightChoice: null,
    balloonistLastType: null,
    hadFirstDay: false,
    courtierDaysLeft: 0,
    organGrinderDrunkTonight: false,
    boffinGrantedAbilityId: null
  };
}

export function createNewGameState({ mode = 'st', script, players = [], settings = null }) {
  const coords = generateOvalPositions(players.length);
  const seats = players.map((p, idx) =>
    createSeat({
      seatIndex: idx,
      playerId: p.playerId || p.id,
      name: p.name,
      x: typeof p.x === 'number' ? p.x : coords[idx].x,
      y: typeof p.y === 'number' ? p.y : coords[idx].y,
      isTraveller: Boolean(p.isTraveller),
      mode
    })
  );

  const timersPreset = settings?.timers || { private: 300, public: 180, nomination: 180 };

  return {
    schemaVersion: SCHEMA_VERSION,
    id: uid('gm'),
    mode, // 'st' | 'player'
    createdAt: Date.now(),
    updatedAt: Date.now(),
    script,
    fabledIds: [...(script.autoFabledIds || [])],
    loricIds: [...(script.autoLoricIds || [])],
    seats,
    phase: 'grim', // 'grim' | 'bag' | 'vbag' | 'rbag' | 'night' | 'day' | 'vote' | 'reveal' | 'ended'
    nightNumber: 0,
    dayNumber: 0,
    globalReminders: [],
    demonBluffs: [],
    snitchBluffs: {},
    bagConfig: {
      counts: {},
      drunkPerceivedIds: [],
      lunaticDemonId: null,
      alchemistMinionId: null,
      boffinGoodId: null,
      pinnedIds: []
    },
    customNightConfig: {},
    spyFakeGrim: null,
    nightState: {
      active: false,
      stepIndex: 0,
      queue: [],
      demonNoKillTonight: false,
      arbitraryDeathsTonight: false,
      leviathanPickedIds: [],
      riotPickedIds: [],
      executedAndDiedToday: [],
      outsiderDiedToday: false,
      diedToday: false,
      yaggababblePhrasesToday: 0,
      poppyGrowerDiedPendingEvilInfo: false,
      goonTriggeredTonight: false,
      acrobatWatches: [],
      pukkaPreviousTargetSeat: null,
      shabalothLastNightKills: [],
      poCharged: false,
      harpyPair: null,
      barberPending: false,
      hatterPending: false
    },
    dayState: {
      timers: {
        stage: 'private',
        remaining: timersPreset.private,
        running: false,
        presets: { ...timersPreset }
      },
      checklist: [],
      nominationsToday: [],
      currentOnBlock: null,
      executionsToday: 0,
      goodExecutedTotal: 0,
      dayEvents: []
    },
    specialState: {
      xaanNight: null,
      stormcaughtCharId: null,
      hinduReincarnationsUsed: 0,
      mastermindExtraDayActive: false,
      storytellerMinionAbilityId: null,
      knavesLyingActive: false,
      fabledUsed: {},
      playerNotesLog: [] // used heavily in Player Mode
    },
    timeline: [],
    dismissedWarnings: [],
    winner: null
  };
}

// Compact ID-only serializer (strips redundant static text where possible)
export function serializeState(state) {
  return JSON.stringify(state);
}

export function deserializeState(raw) {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== 'object') return null;
  if (!parsed.schemaVersion) parsed.schemaVersion = SCHEMA_VERSION;
  return parsed;
}

// Global Undo / Redo Manager (RAM snapshots, locked on player-facing views)
const MAX_UNDO = 80;

class Store {
  constructor() {
    this.state = null;
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = new Set();
    this.playerFacingLocked = false;
    this.saveTimer = null;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) fn(this.state);
  }

  setPlayerFacingLocked(locked) {
    this.playerFacingLocked = Boolean(locked);
    this.notify();
  }

  setState(newState, resetHistory = true) {
    this.state = newState;
    if (resetHistory) {
      this.undoStack = [];
      this.redoStack = [];
    }
    this.schedulePersist();
    this.notify();
  }

  commit(mutatorFn, { recordUndo = true } = {}) {
    if (!this.state) return;
    const prevSnapshot = serializeState(this.state);
    const next = deserializeState(prevSnapshot);
    mutatorFn(next);
    next.updatedAt = Date.now();

    if (recordUndo) {
      this.undoStack.push(prevSnapshot);
      if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
      this.redoStack = [];
    }
    this.state = next;
    this.schedulePersist();
    this.notify();
  }

  canUndo() {
    return !this.playerFacingLocked && this.undoStack.length > 0;
  }

  canRedo() {
    return !this.playerFacingLocked && this.redoStack.length > 0;
  }

  undo() {
    if (!this.canUndo()) return false;
    const currentSnap = serializeState(this.state);
    const prevSnap = this.undoStack.pop();
    this.redoStack.push(currentSnap);
    this.state = deserializeState(prevSnap);
    this.schedulePersist();
    this.notify();
    return true;
  }

  redo() {
    if (!this.canRedo()) return false;
    const currentSnap = serializeState(this.state);
    const nextSnap = this.redoStack.pop();
    this.undoStack.push(currentSnap);
    this.state = deserializeState(nextSnap);
    this.schedulePersist();
    this.notify();
    return true;
  }

  schedulePersist() {
    if (!this.state) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (this.state) saveActiveSession(deserializeState(serializeState(this.state)));
    }, 180);
  }

  async createNightBoundaryAutoSave(boundary /* 'start' | 'end' */) {
    if (!this.state) return;
    const s = this.state;
    const label = boundary === 'start'
      ? `Auto: Start of Night ${s.nightNumber}`
      : `Auto: End of Night ${s.nightNumber}`;
    await saveGameSlot({
      id: `auto_${s.id}_n${s.nightNumber}_${boundary}`,
      name: label,
      kind: boundary === 'start' ? 'auto_night_start' : 'auto_night_end',
      nightNumber: s.nightNumber,
      dayNumber: s.dayNumber,
      mode: s.mode,
      scriptName: s.script?.name || 'Custom Script',
      playerCount: s.seats.length,
      updatedAt: Date.now(),
      snapshot: deserializeState(serializeState(s))
    });
  }
}

export const store = new Store();