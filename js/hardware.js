// Hardware Integration: 3D Landscape Gyroscope + Auto-Zoom, WakeLock, WebAudio Alarm, Haptics

class GyroManager {
  constructor() {
    this.supported = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
    this.enabled = false;
    this.frozen = false;
    this.calibrating = false;
    this.homeOffsetDeg = 0; // raw heading calibrated as 0 rotation
    this.manualAngleDeg = 0; // base manual orientation from calibration slider
    this.currentSmoothedHeading = 0;
    this.sinAvg = 0;
    this.cosAvg = 1;
    this.initialized = false;
    this.onAngleChange = null;
    this._boundHandler = (e) => this._handleOrientation(e);
  }

  async requestPermission() {
    if (!this.supported) return false;
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const res = await DeviceOrientationEvent.requestPermission();
        return res === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }

  async start() {
    const ok = await this.requestPermission();
    if (!ok) return false;
    this.enabled = true;
    this.frozen = false;
    this.initialized = false;
    window.addEventListener('deviceorientation', this._boundHandler, true);
    return true;
  }

  stop() {
    this.enabled = false;
    this.frozen = false;
    this.calibrating = false;
    window.removeEventListener('deviceorientation', this._boundHandler, true);
    if (this.onAngleChange) this.onAngleChange(0);
  }

  setFrozen(frozen) {
    this.frozen = Boolean(frozen);
  }

  lockCalibration(manualAngleDeg) {
    this.manualAngleDeg = manualAngleDeg;
    this.homeOffsetDeg = this.currentSmoothedHeading;
    this.calibrating = false;
    this.frozen = false;
    this._emit();
  }

  recenter() {
    this.homeOffsetDeg = this.currentSmoothedHeading;
    this.manualAngleDeg = 0;
    this._emit();
  }

  getActiveRotationDeg() {
    if (!this.enabled) return 0;
    if (this.calibrating) return this.manualAngleDeg;
    const delta = this.currentSmoothedHeading - this.homeOffsetDeg;
    return this.manualAngleDeg + delta;
  }

  _extractLandscapeHeading(e) {
    if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
      const screenAngle = screen.orientation?.angle ?? window.orientation ?? 0;
      return (e.webkitCompassHeading + screenAngle + 360) % 360;
    }
    if (e.alpha == null) return null;

    // 3D rotation matrix yaw projection compensated for landscape tilt & screen orientation
    const degToRad = Math.PI / 180;
    const alpha = (e.alpha || 0) * degToRad;
    const beta = (e.beta || 0) * degToRad;
    const gamma = (e.gamma || 0) * degToRad;

    const cA = Math.cos(alpha), sA = Math.sin(alpha);
    const cB = Math.cos(beta), sB = Math.sin(beta);
    const cG = Math.cos(gamma), sG = Math.sin(gamma);

    // Direction of device top vector projected onto Earth XY plane
    const vx = -cA * sG - sA * sB * cG;
    const vy = -sA * sG + cA * sB * cG;
    let heading = (Math.atan2(vx, vy) * 180) / Math.PI;
    if (heading < 0) heading += 360;

    const screenAngle = screen.orientation?.angle ?? window.orientation ?? 0;
    return (heading + screenAngle + 360) % 360;
  }

  _handleOrientation(e) {
    if (!this.enabled || this.frozen) return;
    const raw = this._extractLandscapeHeading(e);
    if (raw === null) return;

    const rad = (raw * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    if (!this.initialized) {
      this.sinAvg = s;
      this.cosAvg = c;
      this.initialized = true;
      this.currentSmoothedHeading = raw;
      if (!this.calibrating && this.homeOffsetDeg === 0) {
        this.homeOffsetDeg = raw;
      }
    } else {
      const k = 0.22; // smooth circular low-pass
      this.sinAvg = this.sinAvg * (1 - k) + s * k;
      this.cosAvg = this.cosAvg * (1 - k) + c * k;
      this.currentSmoothedHeading = ((Math.atan2(this.sinAvg, this.cosAvg) * 180) / Math.PI + 360) % 360;
    }
    if (!this.calibrating) this._emit();
  }

  _emit() {
    if (this.onAngleChange) {
      this.onAngleChange(this.getActiveRotationDeg());
    }
  }
}

export const gyro = new GyroManager();

// Compute rotated pixel positions around stage center (cx, cy) + bounding-box auto-zoom
export function computeRotatedLayout(seats, stageW, stageH, angleDeg) {
  const cx = stageW / 2;
  const cy = stageH / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rawPoints = seats.map((s) => {
    const bx = (s.x / 100) * stageW - cx;
    const by = (s.y / 100) * stageH - cy;
    const rx = bx * cos - by * sin;
    const ry = bx * sin + by * cos;
    return { seat: s, rx, ry };
  });

  if (rawPoints.length === 0) {
    return { scale: 1, points: [] };
  }

  const padX = 52;
  const padY = 50;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of rawPoints) {
    if (p.rx - padX < minX) minX = p.rx - padX;
    if (p.rx + padX > maxX) maxX = p.rx + padX;
    if (p.ry - padY < minY) minY = p.ry - padY;
    if (p.ry + padY > maxY) maxY = p.ry + padY;
  }

  const halfSpanX = Math.max(Math.abs(minX), Math.abs(maxX), 1);
  const halfSpanY = Math.max(Math.abs(minY), Math.abs(maxY), 1);
  const scaleX = (stageW / 2 - 8) / halfSpanX;
  const scaleY = (stageH / 2 - 8) / halfSpanY;
  const scale = Math.min(1, scaleX, scaleY);

  const points = rawPoints.map((p) => {
    const px = cx + p.rx * scale;
    const py = cy + p.ry * scale;
    // Inward vector toward center for reminder cluster placement
    const dx = cx - px;
    const dy = cy - py;
    const len = Math.hypot(dx, dy) || 1;
    return {
      seatIndex: p.seat.seatIndex,
      px,
      py,
      remX: px + (dx / len) * 44,
      remY: py + (dy / len) * 42
    };
  });

  return { scale, points };
}

// ---------- Wake Lock ----------
class WakeLockManager {
  constructor() {
    this.sentinel = null;
    this.wanted = false;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.wanted) {
          this.acquire();
        }
      });
    }
  }

  async acquire() {
    this.wanted = true;
    if (!('wakeLock' in navigator)) return false;
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      return true;
    } catch {
      return false;
    }
  }

  async release() {
    this.wanted = false;
    if (this.sentinel) {
      try { await this.sentinel.release(); } catch {}
      this.sentinel = null;
    }
  }
}

export const wakeLock = new WakeLockManager();

// ---------- Offline WebAudio Alarm & Vibration ----------
let audioCtx = null;

export function unlockAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    // Silent tick to ensure iOS Safari unlocks playback
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.02);
  } catch {}
}

export function playTimerAlarm({ sound = true, vibrate = true } = {}) {
  if (vibrate && 'vibrate' in navigator) {
    try { navigator.vibrate([260, 110, 260, 110, 420]); } catch {}
  }
  if (!sound) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const now = audioCtx.currentTime;
    const freqs = [587.33, 739.99, 880, 1174.66]; // pleasant resonant clocktower chime
    freqs.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.24, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.85);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.9);
    });
  } catch {}
}