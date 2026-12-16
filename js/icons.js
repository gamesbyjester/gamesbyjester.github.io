import { CUSTOM_SVG_ICONS } from './data/scripts.js';

export const GENERIC_SVGS = {
  shroud: `<svg viewBox="0 0 32 38" xmlns="http://www.w3.org/2000/svg"><path d="M6 2h20v24l-5 5-5-5-5 5-5-5V2z" fill="#1e293b" stroke="#cbd5e1" stroke-width="2.2"/><path d="M16 9v11M11.5 13.5h9" stroke="#e2e8f0" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  ghostVote: `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 3a6 6 0 0 0-6 6v9l2.5-2 2.5 2 2.5-2 2.5 2V9a6 6 0 0 0-6-6z" fill="#e2e8f0"/><circle cx="10" cy="9.5" r="1.2" fill="#0f172a"/><circle cx="14" cy="9.5" r="1.2" fill="#0f172a"/></svg>`,
  unknown: `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="21" fill="#1e293b" stroke="#64748b" stroke-width="2.5"/><text x="24" y="31" text-anchor="middle" fill="#cbd5e1" font-size="24" font-weight="800">?</text></svg>`,
  blankBag: `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="20" fill="#2e1d47" stroke="#a855f7" stroke-width="2.5"/><circle cx="24" cy="24" r="14" fill="none" stroke="#c084fc" stroke-dasharray="3 3" stroke-width="1.5"/></svg>`
};

const tintedDataCache = new Map();
const pendingPromises = new Map();

export function normalizeIconId(id) {
  return String(id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function getLocalIconPath(charId) {
  return `assets/icons/Icon_${normalizeIconId(charId)}.png`;
}

export function createFallbackBadgeDataUrl(name, team = 'townsfolk', alignment = null) {
  const eff = alignment || (team === 'minion' || team === 'demon' ? 'evil' : 'good');
  const ring = team === 'fabled' || team === 'loric'
    ? '#a855f7'
    : (eff === 'evil' ? '#ef4444' : '#3b82f6');
  const label = String(name || '?').trim().slice(0, 10);
  const initials = String(name || '?')
    .split(/\s+/)
    .map((w) => w[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
    <circle cx="40" cy="40" r="36" fill="#111827" stroke="${ring}" stroke-width="4"/>
    <text x="40" y="38" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="22" font-weight="800">${escapeXml(initials)}</text>
    <text x="40" y="56" text-anchor="middle" fill="#cbd5e1" font-family="sans-serif" font-size="9" font-weight="600">${escapeXml(label)}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function escapeXml(str) {
  return str.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

// Luminosity-normalized grayscale -> Blue / Red canvas tinting for local Icon_*.png
function tintImageViaCanvas(img, tintMode /* 'good' | 'evil' | 'neutral' */) {
  if (tintMode === 'neutral') return img.src;
  const w = img.naturalWidth || 96;
  const h = img.naturalHeight || 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);

  let imgData;
  try {
    imgData = ctx.getImageData(0, 0, w, h);
  } catch {
    return null; // CORS tainted external image
  }

  const d = imgData.data;
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 12) continue;
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }
  const span = Math.max(18, maxLum - minLum);

  // Target rich blue & vivid crimson gradients
  const target = tintMode === 'evil'
    ? { lo: [115, 16, 22], hi: [252, 118, 118] }
    : { lo: [22, 66, 175], hi: [125, 195, 255] };

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 12) continue;
    const rawLum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const t = Math.max(0, Math.min(1, (rawLum - minLum) / span));
    // Slight gamma lift so dark source icons remain vivid on OLED backgrounds
    const lifted = Math.pow(t, 0.78);
    d[i] = Math.round(target.lo[0] + (target.hi[0] - target.lo[0]) * lifted);
    d[i + 1] = Math.round(target.lo[1] + (target.hi[1] - target.lo[1]) * lifted);
    d[i + 2] = Math.round(target.lo[2] + (target.hi[2] - target.lo[2]) * lifted);
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

export function resolveIconUrlAsync(charDef, alignment = null) {
  if (!charDef || charDef.id === 'unknown') {
    return Promise.resolve({
      src: `data:image/svg+xml;utf8,${encodeURIComponent(GENERIC_SVGS.unknown)}`,
      cssFilter: ''
    });
  }

  const team = charDef.team || 'townsfolk';
  const isNpc = team === 'fabled' || team === 'loric';
  const tintMode = isNpc
    ? 'neutral'
    : (alignment || (team === 'minion' || team === 'demon' ? 'evil' : 'good'));

  // Handle explicit external URLs (homebrew JSON like Actor / Truman)
  if (charDef.image) {
    if (Array.isArray(charDef.image)) {
      if (charDef.image.length >= 3) {
        // [unaligned, good, evil]
        const src = tintMode === 'good' ? charDef.image[1] : tintMode === 'evil' ? charDef.image[2] : charDef.image[0];
        return Promise.resolve({ src, cssFilter: '' });
      }
      if (charDef.image.length === 2) {
        // [defaultAlignment, flippedAlignment]
        const nativeGood = team === 'townsfolk' || team === 'outsider' || team === 'traveller';
        const isNative = (tintMode === 'good') === nativeGood;
        return Promise.resolve({ src: isNative ? charDef.image[0] : charDef.image[1], cssFilter: '' });
      }
      if (charDef.image.length === 1) {
        return Promise.resolve({
          src: charDef.image[0],
          cssFilter: externalCssFilter(tintMode)
        });
      }
    } else if (typeof charDef.image === 'string') {
      return Promise.resolve({
        src: charDef.image,
        cssFilter: externalCssFilter(tintMode)
      });
    }
  }

  const cacheKey = `${normalizeIconId(charDef.id)}_${tintMode}`;
  if (tintedDataCache.has(cacheKey)) {
    return Promise.resolve({ src: tintedDataCache.get(cacheKey), cssFilter: '' });
  }
  if (pendingPromises.has(cacheKey)) {
    return pendingPromises.get(cacheKey);
  }

  const localPath = getLocalIconPath(charDef.id);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (tintMode === 'neutral') {
        tintedDataCache.set(cacheKey, localPath);
        resolve({ src: localPath, cssFilter: '' });
        return;
      }
      const tinted = tintImageViaCanvas(img, tintMode);
      const finalSrc = tinted || localPath;
      tintedDataCache.set(cacheKey, finalSrc);
      resolve({ src: finalSrc, cssFilter: tinted ? '' : externalCssFilter(tintMode) });
    };
    img.onerror = () => {
      const fb = createFallbackBadgeDataUrl(charDef.name, team, tintMode);
      tintedDataCache.set(cacheKey, fb);
      resolve({ src: fb, cssFilter: '' });
    };
    img.src = localPath;
  });

  pendingPromises.set(cacheKey, promise);
  return promise;
}

function externalCssFilter(tintMode) {
  if (tintMode === 'good') {
    return 'grayscale(100%) brightness(1.15) sepia(100%) hue-rotate(185deg) saturate(320%)';
  }
  if (tintMode === 'evil') {
    return 'grayscale(100%) brightness(1.05) sepia(100%) hue-rotate(315deg) saturate(360%)';
  }
  return '';
}

export function bindIconImg(imgEl, charDef, alignment = null) {
  if (!imgEl) return;
  const fallback = createFallbackBadgeDataUrl(charDef?.name || '?', charDef?.team, alignment);
  resolveIconUrlAsync(charDef, alignment).then(({ src, cssFilter }) => {
    imgEl.onerror = () => {
      imgEl.onerror = null;
      imgEl.src = fallback;
      imgEl.style.filter = '';
    };
    imgEl.src = src;
    imgEl.style.filter = cssFilter || '';
  });
}

export function renderCustomIconHtml(iconType, iconValue, scriptChars = {}) {
  if (iconType === 'svg') {
    const found = CUSTOM_SVG_ICONS.find((i) => i.id === iconValue) || CUSTOM_SVG_ICONS[0];
    return found.svg;
  }
  if (iconType === 'emoji') {
    return `<span>${iconValue || '⭐'}</span>`;
  }
  if (iconType === 'char') {
    const clean = normalizeIconId(iconValue);
    const cached = tintedDataCache.get(`${clean}_good`) || tintedDataCache.get(`${clean}_evil`) || getLocalIconPath(clean);
    const custom = scriptChars?.[clean]?.image;
    const src = Array.isArray(custom) ? custom[0] : (custom || cached);
    return `<img src="${src}" alt="" onerror="this.style.display='none'" />`;
  }
  return '<span>•</span>';
}