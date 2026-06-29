'use strict';

/* =========================================================================
 * ColorGuesser - フロントエンド
 * ========================================================================= */

// ---- 短縮ヘルパ ----
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const SETTINGS_KEY = 'colorguesser.settings.v1';

// ---- 出題チューニング ----
const MARKER_NORM = 0.02;   // マーカー半径（画像短辺に対する割合）
const ZOOM_WIN_NORM = 0.16; // 拡大表示が映す範囲（画像短辺に対する割合）
const ANALYSIS_MAX = 1200;  // 色解析用キャンバスの最大辺

// =========================================================================
// 色変換ユーティリティ
// =========================================================================
// HSV(0-360,0-100,0-100) <-> RGB(0-255)
function hsvToRgb(h, s, v) {
  s /= 100; v /= 100;
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else[r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255].map((n) => Math.round(n));
}
function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return [Math.round(h), Math.round(s * 100), Math.round(max * 100)];
}
const toHex2 = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
const rgbToHex = (r, g, b) => ('#' + toHex2(r) + toHex2(g) + toHex2(b)).toUpperCase();
function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// sRGB -> Lab (D65)
function rgbToLab(r, g, b) {
  let R = r / 255, G = g / 255, B = b / 255;
  const lin = (c) => (c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92);
  R = lin(R); G = lin(G); B = lin(B);
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let y = (R * 0.2126 + G * 0.7152 + B * 0.0722) / 1.0;
  let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

// CIEDE2000 色差
function ciede2000(lab1, lab2) {
  const [L1, a1, b1] = lab1, [L2, a2, b2] = lab2;
  const rad = Math.PI / 180, deg = 180 / Math.PI;
  const avgL = (L1 + L2) / 2;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const avgC = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Math.pow(avgC, 7) / (Math.pow(avgC, 7) + Math.pow(25, 7))));
  const a1p = a1 * (1 + G), a2p = a2 * (1 + G);
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const avgCp = (C1p + C2p) / 2;
  let h1p = Math.atan2(b1, a1p) * deg; if (h1p < 0) h1p += 360;
  let h2p = Math.atan2(b2, a2p) * deg; if (h2p < 0) h2p += 360;
  let dhp;
  if (C1p * C2p === 0) dhp = 0;
  else if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
  else if (h2p - h1p > 180) dhp = h2p - h1p - 360;
  else dhp = h2p - h1p + 360;
  const dLp = L2 - L1, dCp = C2p - C1p;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  let avghp;
  if (C1p * C2p === 0) avghp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) avghp = (h1p + h2p) / 2;
  else if (h1p + h2p < 360) avghp = (h1p + h2p + 360) / 2;
  else avghp = (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((avghp - 30) * rad) + 0.24 * Math.cos((2 * avghp) * rad)
    + 0.32 * Math.cos((3 * avghp + 6) * rad) - 0.20 * Math.cos((4 * avghp - 63) * rad);
  const dTheta = 30 * Math.exp(-Math.pow((avghp - 275) / 25, 2));
  const Rc = 2 * Math.sqrt(Math.pow(avgCp, 7) / (Math.pow(avgCp, 7) + Math.pow(25, 7)));
  const Sl = 1 + (0.015 * Math.pow(avgL - 50, 2)) / Math.sqrt(20 + Math.pow(avgL - 50, 2));
  const Sc = 1 + 0.045 * avgCp;
  const Sh = 1 + 0.015 * avgCp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt(
    Math.pow(dLp / Sl, 2) + Math.pow(dCp / Sc, 2) + Math.pow(dHp / Sh, 2)
    + Rt * (dCp / Sc) * (dHp / Sh)
  );
}

// 一致率カーブの指数。1=線形、>1 で上位ほどシビア（小さな色差でも点が急に落ちる）。
const ACC_CURVE = 1.6;
// 色差(0-100目安) -> 一致率(%)
function accuracyPercent(rgb1, rgb2) {
  const dE = ciede2000(rgbToLab(...rgb1), rgbToLab(...rgb2));
  const linear = clamp(1 - dE / 100, 0, 1);
  return Math.round(100 * Math.pow(linear, ACC_CURVE) * 10) / 10;
}
const formatPct = (pct) => pct.toFixed(1);

// =========================================================================
// ゲーム状態
// =========================================================================
const G = {
  rounds: 10,
  mode: 'blend',
  source: 'random',  // 'random'(毎問ちがう画像) | 'single'(1枚の画像から)
  retryColor: 'reset',
  current: 0,        // 0-based
  results: [],       // {answer:[r,g,b], guess:[r,g,b], pct, url}
  sessionStartedAt: null,
  // 出題中の1問
  q: null,           // {img, natW, natH, target:{nx,ny}, answer:[r,g,b], display:{w,h}}
  guess: { h: 0, s: 40, v: 70 },
  revealed: false,
  answerMarkerStyle: 'filled',
  practice: false,   // 再チェック中(採点に含めない)
  lastGuess: null,   // 直近に決定した色 [r,g,b]。次問の初期色として引き継ぐ
  singleImage: null, // 1枚モードで使い回す解析済み画像
  usedAnswers: [],   // このゲームで既に出した色 [r,g,b]（1枚モードで散らすため）
  usedPoints: [],    // このゲームで既に出した位置 {nx,ny}
  loadToken: 0,
};

const els = {};
function cacheEls() {
  ['screen-start', 'screen-game', 'screen-end', 'screen-history',
    'opt-rounds', 'opt-mode', 'opt-source', 'opt-retry-keep', 'btn-start', 'btn-history', 'lib-stats',
    'round-label', 'round-bar', 'score-mini',
    'photo', 'overlay', 'zoom', 'loading', 'stage',
    'swatch-now', 'sl-h', 'sl-s', 'sl-v', 'val-h', 'val-s', 'val-v',
    'native', 'hex', 'btn-submit',
    'result', 'cmp-answer', 'cmp-guess', 'cmp-answer-hex', 'cmp-guess-hex',
    'acc-pct', 'acc-msg', 'hint-box', 'btn-hint', 'btn-retry', 'btn-next',
    'final-pct', 'final-grade', 'final-list', 'btn-again',
    'btn-history-back', 'hist-summary', 'hist-grid', 'hist-empty',
    'start-history', 'sh-summary', 'sh-recent',
  ].forEach((id) => { els[id] = $(id); });
}

function showScreen(name) {
  ['screen-start', 'screen-game', 'screen-end', 'screen-history'].forEach((s) => {
    els[s].classList.toggle('hidden', s !== name);
  });
  if (name === 'screen-start') refreshStartHistory(); // 戻るたびに最新の履歴へ更新
}

function currentSettings() {
  return {
    rounds: els['opt-rounds'].value,
    mode: els['opt-mode'].value,
    source: els['opt-source'].value,
    retryColor: els['opt-retry-keep'].checked ? 'keep' : 'reset',
  };
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(currentSettings()));
  } catch { /* noop */ }
}

function applySettings(settings) {
  if (!settings || typeof settings !== 'object') return;
  if (['5', '10', '20'].includes(String(settings.rounds))) {
    els['opt-rounds'].value = String(settings.rounds);
  }
  if (['blend', 'pick'].includes(settings.mode)) {
    els['opt-mode'].value = settings.mode;
  }
  if (['random', 'single'].includes(settings.source)) {
    els['opt-source'].value = settings.source;
  }
  if (['reset', 'keep'].includes(settings.retryColor)) {
    els['opt-retry-keep'].checked = settings.retryColor === 'keep';
  }
}

function loadSettings() {
  try {
    applySettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'));
  } catch { /* noop */ }
}

// =========================================================================
// 出題点の選定（色解析）
// =========================================================================
function patchStat(data, w, h, cx, cy, R) {
  let n = 0, sr = 0, sg = 0, sb = 0, sr2 = 0, sg2 = 0, sb2 = 0;
  const R2 = R * R;
  for (let dy = -R; dy <= R; dy++) {
    const y = cy + dy; if (y < 0 || y >= h) continue;
    for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R2) continue;
      const x = cx + dx; if (x < 0 || x >= w) continue;
      const i = (y * w + x) * 4;
      if (data[i + 3] < 128) continue; // 透明はスキップ
      const r = data[i], g = data[i + 1], b = data[i + 2];
      n++; sr += r; sg += g; sb += b;
      sr2 += r * r; sg2 += g * g; sb2 += b * b;
    }
  }
  if (n < 5) return null;
  const mr = sr / n, mg = sg / n, mb = sb / n;
  const variance = ((sr2 / n - mr * mr) + (sg2 / n - mg * mg) + (sb2 / n - mb * mb)) / 3;
  return { r: Math.round(mr), g: Math.round(mg), b: Math.round(mb), variance, n };
}

// 色の「面白さ」: 鮮やか＆中間調を高く、白黒灰を低く
function colorInterest(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const chroma = (max - min) / 255;        // 0(灰)〜1(鮮やか)
  const L = (max + min) / 510;             // 0(黒)〜1(白)
  const mid = 1 - Math.abs(L - 0.5) * 2;   // 中間調ほど1
  return 0.12 + chroma * 1.0 + mid * 0.18;
}
// 白/黒のべた塗り(無彩色の極端)か
function isExtremeFlat(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const chroma = (max - min) / 255, L = (max + min) / 510;
  return chroma < 0.06 && (L > 0.9 || L < 0.07);
}

// 1枚モードで出題を散らすための距離しきい値
const SPREAD_COLOR_FULL = 22;   // CIEDE2000 でこれ以上離れていれば色ペナルティ無し
const SPREAD_SPACE_FULL = 0.22; // 正規化距離でこれ以上離れていれば位置ペナルティ無し

// 候補が既出の色/位置からどれだけ離れているかで重み(1=遠い〜下限近く=似ている)を返す。
// 下限を残してあるので、画像が単色寄りで全部似ていても破綻せず選べる。
function spreadFactor(cx, cy, r, g, b, w, h, avoidLabs, avoidPts) {
  let f = 1;
  if (avoidLabs && avoidLabs.length) {
    const lab = rgbToLab(r, g, b);
    let minD = Infinity;
    for (const al of avoidLabs) minD = Math.min(minD, ciede2000(lab, al));
    f *= 0.04 + 0.96 * clamp(minD / SPREAD_COLOR_FULL, 0, 1);
  }
  if (avoidPts && avoidPts.length) {
    const nx = cx / w, ny = cy / h;
    let minS = Infinity;
    for (const p of avoidPts) minS = Math.min(minS, Math.hypot(nx - p.nx, ny - p.ny));
    f *= 0.25 + 0.75 * clamp(minS / SPREAD_SPACE_FULL, 0, 1);
  }
  return f;
}

function chooseTarget(data, w, h, avoid) {
  const R = Math.max(2, Math.round(MARKER_NORM * Math.min(w, h)));
  const m = ZOOM_WIN_NORM / 2 + 0.01; // 拡大窓が画像内に収まるよう余白
  const x0 = Math.floor(w * m), x1 = Math.ceil(w * (1 - m));
  const y0 = Math.floor(h * m), y1 = Math.ceil(h * (1 - m));
  const cands = [];
  let fallback = null; // 均一な点が無いとき用
  for (let t = 0; t < 200 && cands.length < 24; t++) {
    const cx = x0 + ((Math.random() * (x1 - x0)) | 0);
    const cy = y0 + ((Math.random() * (y1 - y0)) | 0);
    const st = patchStat(data, w, h, cx, cy, R);
    if (!st) continue;
    if (st.variance > 120) { // 均一でない→最後の保険として保持
      if (!fallback || st.variance < fallback.variance) fallback = { cx, cy, ...st };
      continue;
    }
    if (isExtremeFlat(st.r, st.g, st.b)) continue; // 白/黒べた塗りは出題しない
    cands.push({ cx, cy, ...st, interest: colorInterest(st.r, st.g, st.b) });
  }

  // 既出の色/位置(1枚モード)を避けるための前計算
  const avoidLabs = avoid && avoid.answers ? avoid.answers.map((a) => rgbToLab(a[0], a[1], a[2])) : null;
  const avoidPts = avoid && avoid.points ? avoid.points : null;

  let pick = null;
  if (cands.length) {
    // interest × 散らし重みで抽選（鮮やか＆既出と違う色・位置が選ばれやすい）
    const weights = cands.map((c) =>
      c.interest * spreadFactor(c.cx, c.cy, c.r, c.g, c.b, w, h, avoidLabs, avoidPts));
    const total = weights.reduce((a, x) => a + x, 0);
    if (total > 0) {
      let r = Math.random() * total;
      for (let i = 0; i < cands.length; i++) { r -= weights[i]; if (r <= 0) { pick = cands[i]; break; } }
    }
    if (!pick) pick = cands[cands.length - 1];
  } else {
    pick = fallback; // 全部が白黒/不均一なら妥協
  }
  if (!pick) return null;
  return { nx: pick.cx / w, ny: pick.cy / h, answer: [pick.r, pick.g, pick.b] };
}

// =========================================================================
// 描画
// =========================================================================
function currentGuessRgb() {
  return hsvToRgb(G.guess.h, G.guess.s, G.guess.v);
}

function drawMarker(ctx, x, y, r, guessRgb, markerStyle = 'filled') {
  ctx.save();
  if (markerStyle === 'filled') {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${guessRgb[0]},${guessRgb[1]},${guessRgb[2]})`;
    ctx.fill();
  }
  // 位置がわかる薄いリング（白＋黒で背景に依存せず見える）
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,.85)';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0,0,0,.7)';
  ctx.beginPath(); ctx.arc(x, y, r + 1.5, 0, Math.PI * 2); ctx.stroke();
  if (markerStyle === 'cross') {
    const g = r * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - r - 6, y); ctx.lineTo(x - g, y);
    ctx.moveTo(x + g, y); ctx.lineTo(x + r + 6, y);
    ctx.moveTo(x, y - r - 6); ctx.lineTo(x, y - g);
    ctx.moveTo(x, y + g); ctx.lineTo(x, y + r + 6);
    ctx.stroke();
  }
  ctx.restore();
}

function renderOverlay() {
  if (!G.q) return;
  const { display, target } = G.q;
  const cv = els['overlay'];
  cv.classList.toggle('clickable', G.revealed);
  const dpr = window.devicePixelRatio || 1;
  cv.width = display.w * dpr; cv.height = display.h * dpr;
  cv.style.width = display.w + 'px'; cv.style.height = display.h + 'px';
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, display.w, display.h);
  const x = target.nx * display.w, y = target.ny * display.h;
  const r = MARKER_NORM * Math.min(display.w, display.h);
  const markerStyle = G.revealed ? G.answerMarkerStyle : (G.mode === 'pick' ? 'cross' : 'filled');
  drawMarker(ctx, x, y, Math.max(8, r), currentGuessRgb(), markerStyle);
}

function renderZoom() {
  if (!G.q) return;
  const { img, natW, natH, target } = G.q;
  const cv = els['zoom'];
  cv.classList.toggle('clickable', G.revealed);
  const size = cv.width; // 220
  const ctx = cv.getContext('2d');
  const winNat = ZOOM_WIN_NORM * Math.min(natW, natH);
  const sx = target.nx * natW - winNat / 2;
  const sy = target.ny * natH - winNat / 2;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, winNat, winNat, 0, 0, size, size);
  const r = (MARKER_NORM / ZOOM_WIN_NORM) * size; // 中心マーカー半径
  const markerStyle = G.revealed ? G.answerMarkerStyle : (G.mode === 'pick' ? 'cross' : 'filled');
  drawMarker(ctx, size / 2, size / 2, r, currentGuessRgb(), markerStyle);
}

function toggleAnswerMarker() {
  if (!G.q || !G.revealed) return;
  G.answerMarkerStyle = G.answerMarkerStyle === 'filled' ? 'cross' : 'filled';
  renderOverlay();
  renderZoom();
}

function renderGuessUi() {
  const rgb = currentGuessRgb();
  const hex = rgbToHex(...rgb);
  els['swatch-now'].style.background = hex;
  els['native'].value = hex;
  if (document.activeElement !== els['hex']) els['hex'].value = hex;
  els['val-h'].textContent = G.guess.h;
  els['val-s'].textContent = G.guess.s;
  els['val-v'].textContent = G.guess.v;
  els['sl-h'].value = G.guess.h;
  els['sl-s'].value = G.guess.s;
  els['sl-v'].value = G.guess.v;
  // S/V スライダーの背景を現在の色に合わせる
  const { h, s, v } = G.guess;
  const css = (hh, ss, vv) => `rgb(${hsvToRgb(hh, ss, vv).join(',')})`;
  els['sl-s'].style.background =
    `linear-gradient(90deg, ${css(h, 0, v)}, ${css(h, 100, v)})`;
  els['sl-v'].style.background =
    `linear-gradient(90deg, #000, ${css(h, s, 100)})`;
}

function rerenderColor() {
  renderGuessUi();
  if (!G.revealed) { renderOverlay(); renderZoom(); }
}

// =========================================================================
// 出題フロー
// =========================================================================
async function loadNextQuestion() {
  const token = ++G.loadToken;
  G.revealed = false;
  G.answerMarkerStyle = 'filled';
  G.practice = false;
  G.q = null;
  els['overlay'].classList.remove('clickable');
  els['zoom'].classList.remove('clickable');
  els['result'].classList.add('hidden');
  els['hint-box'].classList.add('hidden');
  els['btn-submit'].classList.remove('hidden');
  els['btn-submit'].disabled = true;
  els['loading'].classList.remove('hidden');
  els['loading'].textContent = '画像を読み込み中…';
  els['overlay'].getContext('2d').clearRect(0, 0, els['overlay'].width, els['overlay'].height);
  els['zoom'].getContext('2d').clearRect(0, 0, els['zoom'].width, els['zoom'].height);

  els['round-label'].textContent = `第 ${G.current + 1} / ${G.rounds} 問`;
  els['round-bar'].style.width = (G.current / G.rounds * 100) + '%';

  // 1枚モード: 既に解析済みの画像があれば、同じ画像から新しい出題点を選ぶだけ
  if (G.source === 'single' && G.singleImage) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const q = buildQuestion(G.singleImage);
      if (q) return activateQuestion(q, token);
    }
    G.singleImage = null; // この画像から点が選べない→新しい画像へフォールバック
  }

  for (let attempt = 0; attempt < 8; attempt++) {
    if (token !== G.loadToken) return; // 別の読み込みが始まった
    let info;
    try {
      const res = await fetch('/api/next', { cache: 'no-store' });
      info = await res.json();
      if (!info.ok) throw new Error(info.error || 'fetch error');
    } catch (e) {
      els['loading'].textContent = 'サーバーに接続できません… ' + e.message;
      return;
    }

    let an;
    try {
      an = await analyzeImage(info);
    } catch (e) {
      continue; // 画像読み込み失敗→次へ
    }
    if (token !== G.loadToken) return;
    if (!an) continue; // 解析に失敗→次の画像へ

    const q = buildQuestion(an);
    if (!q) continue; // 出題点が選べない→次の画像へ
    if (G.source === 'single') G.singleImage = an; // 以降の問はこの画像から出題
    return activateQuestion(q, token);
  }
  els['loading'].textContent = '使える画像が見つかりませんでした。もう一度お試しを。';
}

// できあがった1問を画面に反映して操作可能にする
function activateQuestion(q, token) {
  if (token !== G.loadToken) return; // 別の読み込みが始まっていたら破棄
  G.q = q;
  // 1枚モードでは出した色・位置を覚えておき、次問でそこから離す
  if (G.source === 'single') {
    G.usedAnswers.push(q.answer);
    G.usedPoints.push({ nx: q.target.nx, ny: q.target.ny });
  }
  setInitialGuess();
  els['loading'].classList.add('hidden');
  els['btn-submit'].disabled = false;
  rerenderColor();
}

// 新しい問の初期色: 前回決定した色を引き継ぐ。まだ無い(初回)ならランダム。
function setInitialGuess() {
  if (G.lastGuess) {
    const [h, s, v] = rgbToHsv(...G.lastGuess);
    G.guess = { h, s, v };
  } else {
    G.guess = { h: (Math.random() * 360) | 0, s: 40, v: 70 };
  }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = url;
  });
}

// 画像を読み込み、色解析用データまで用意する(出題点はまだ選ばない)。
// 1枚モードではこの結果を使い回し、buildQuestion で毎問ちがう点を選ぶ。
async function analyzeImage(info) {
  const img = await loadImage(info.url);
  const natW = img.naturalWidth, natH = img.naturalHeight;
  if (!natW || !natH) return null;

  // 解析用キャンバス（縮小）で色を読む
  const scale = Math.min(1, ANALYSIS_MAX / Math.max(natW, natH));
  const aw = Math.max(1, Math.round(natW * scale));
  const ah = Math.max(1, Math.round(natH * scale));
  const ac = document.createElement('canvas');
  ac.width = aw; ac.height = ah;
  const actx = ac.getContext('2d', { willReadFrequently: true });
  actx.drawImage(img, 0, 0, aw, ah);
  let data;
  try {
    data = actx.getImageData(0, 0, aw, ah).data;
  } catch (e) {
    return null; // 万一の汚染対策
  }
  return {
    img, natW, natH, data, aw, ah,
    source: {
      id: info.id || null,
      name: info.name || null,
      ext: info.ext || null,
      width: info.width || natW,
      height: info.height || natH,
      folder: info.folder || null,
      rel: info.rel || null,
      file: info.file || null,
      url: info.url || null,
      filePath: info.filePath || null,
      folderPath: info.folderPath || null,
      metadataPath: info.metadataPath || null,
    },
  };
}

// 解析済み画像から1問分(出題点＋表示サイズ)を作る
function buildQuestion(an) {
  // 1枚モードでは既出の色・位置を避けて散らす
  const avoid = G.source === 'single' ? { answers: G.usedAnswers, points: G.usedPoints } : null;
  const target = chooseTarget(an.data, an.aw, an.ah, avoid);
  if (!target) return null;
  const display = applyDisplay(an);
  return {
    img: an.img, natW: an.natW, natH: an.natH,
    target, answer: target.answer, display, source: an.source,
  };
}

// 表示サイズを計算して <img> に反映
function applyDisplay(an) {
  const stageW = els['stage'].clientWidth || 520;
  const maxW = clamp(stageW, 240, 620);
  const maxH = 520;
  const dscale = Math.min(maxW / an.natW, maxH / an.natH, 1.4);
  const display = { w: Math.round(an.natW * dscale), h: Math.round(an.natH * dscale) };
  els['photo'].src = an.source.url;
  els['photo'].style.width = display.w + 'px';
  els['photo'].style.height = display.h + 'px';
  return display;
}

function ratingMessage(pct) {
  if (pct >= 97) return '完璧！🎯';
  if (pct >= 90) return 'すごい！👏';
  if (pct >= 80) return 'いい感じ✨';
  if (pct >= 65) return 'おしい！';
  if (pct >= 45) return 'うーん…';
  return 'ぜんぜん違うかも😅';
}

function submitGuess() {
  if (!G.q || G.revealed) return;
  const guess = currentGuessRgb();
  const answer = G.q.answer;
  const pct = accuracyPercent(answer, guess);
  G.revealed = true;
  G.answerMarkerStyle = 'filled';
  G.lastGuess = guess;

  // 採点対象は最初の1回だけ。再チェックは記録しない。
  if (!G.practice) {
    G.results.push(buildResultEntry(answer, guess, pct));
    const total = G.results.reduce((a, r) => a + r.pct, 0);
    els['score-mini'].textContent = formatPct(total / G.results.length);
    els['round-bar'].style.width = ((G.current + 1) / G.rounds * 100) + '%';
  }

  // マーカーを答え合わせ表示に
  renderOverlay();
  renderZoom();

  els['cmp-answer'].style.background = rgbToHex(...answer);
  els['cmp-guess'].style.background = rgbToHex(...guess);
  els['cmp-answer-hex'].textContent = rgbToHex(...answer);
  els['cmp-guess-hex'].textContent = rgbToHex(...guess);
  els['acc-pct'].textContent = formatPct(pct);
  els['acc-msg'].textContent = ratingMessage(pct) + (G.practice ? '（採点対象外）' : '');

  els['hint-box'].classList.add('hidden');
  els['btn-submit'].classList.add('hidden');
  els['result'].classList.remove('hidden');

  els['btn-next'].textContent = (G.current + 1 >= G.rounds) ? '結果を見る →' : '次へ →';
  els['btn-next'].focus();
}

function buildResultEntry(answer, guess, pct) {
  const [ah, as, av] = rgbToHsv(...answer);
  const [gh, gs, gv] = rgbToHsv(...guess);
  const target = G.q.target;
  return {
    round: G.current + 1,
    image: G.q.source,
    target: {
      nx: target.nx,
      ny: target.ny,
      x: Math.round(target.nx * G.q.natW),
      y: Math.round(target.ny * G.q.natH),
    },
    answer: {
      rgb: answer,
      hsv: { h: ah, s: as, v: av },
      hex: rgbToHex(...answer),
    },
    guess: {
      rgb: guess,
      hsv: { h: gh, s: gs, v: gv },
      hex: rgbToHex(...guess),
    },
    pct,
  };
}

// 同じ場所をもう一度（採点に含めない）
function retryQuestion() {
  if (!G.q) return;
  G.practice = true;
  G.revealed = false;
  G.answerMarkerStyle = 'filled';
  els['result'].classList.add('hidden');
  els['hint-box'].classList.add('hidden');
  els['btn-submit'].classList.remove('hidden');
  els['btn-submit'].disabled = false;
  if (G.retryColor === 'reset') {
    G.guess = { h: (Math.random() * 360) | 0, s: 40, v: 70 };
  }
  rerenderColor();
}

// 色相のおおまかな名前
function hueName(h) {
  h = ((h % 360) + 360) % 360;
  const table = [
    [15, '赤'], [45, '橙'], [65, '黄'], [90, '黄緑'], [150, '緑'],
    [190, '青緑'], [210, '水色'], [250, '青'], [280, '青紫'], [310, '紫'], [345, '赤紫'],
  ];
  for (const [lim, name] of table) if (h < lim) return name;
  return '赤';
}

// 直近の回答が正解に対してどうズレているかを言葉で出す
function showHint() {
  if (!G.lastGuess || !G.q) return;
  const [ah, as, av] = rgbToHsv(...G.q.answer);
  const [gh, gs, gv] = rgbToHsv(...G.lastGuess);
  const pct = accuracyPercent(G.q.answer, G.lastGuess);
  const signed = (n, unit = '') => `${n > 0 ? '+' : ''}${n}${unit}`;
  const arrow = (n) => (n > 0 ? '↑' : n < 0 ? '↓' : '−');
  const hueArrow = (n) => (n > 0 ? '↻' : n < 0 ? '↺' : '−');
  const tone = (n) => (n === 0 ? 'same' : n > 0 ? 'up' : 'down');
  const dh = Math.round(((ah - gh + 540) % 360) - 180); // 正:正解は時計回り側
  const ds = Math.round(as - gs);
  const dv = Math.round(av - gv);

  let html;
  if (pct >= 100) {
    html = '<b>完璧！</b> そのままでOK 👌';
  } else {
    const hueNote = (as > 12 && gs > 12) ? `${hueName(ah)}寄り` : '低彩度のため参考';
    const rows = [
      { key: 'H', icon: '🎨', name: 'Hue', tone: tone(dh), delta: `${hueArrow(dh)} ${signed(dh, '°')}`, note: hueNote },
      { key: 'S', icon: '💧', name: 'Saturation', tone: tone(ds), delta: `${arrow(ds)} ${signed(ds)}`, note: ds > 0 ? '鮮やかに' : ds < 0 ? 'くすませる' : '一致' },
      { key: 'V', icon: '💡', name: 'Value', tone: tone(dv), delta: `${arrow(dv)} ${signed(dv)}`, note: dv > 0 ? '明るく' : dv < 0 ? '暗く' : '一致' },
    ];
    html = '<b>差分</b><div class="hint-metrics">' + rows.map((r) =>
      `<div class="hint-metric ${r.tone}">` +
      `<span class="hm-icon">${r.icon}</span>` +
      `<span class="hm-axis">${r.key}</span>` +
      `<span class="hm-name">${r.name}</span>` +
      `<span class="hm-delta">${r.delta}</span>` +
      `<span class="hm-note">${r.note}</span>` +
      '</div>'
    ).join('') + '</div>';
  }
  els['hint-box'].innerHTML = html;
  els['hint-box'].classList.remove('hidden');
}

function nextQuestion() {
  G.current++;
  if (G.current >= G.rounds) { showEnd(); return; }
  loadNextQuestion();
}

// =========================================================================
// 結果画面
// =========================================================================
function gradeOf(avg) {
  if (avg >= 95) return ['S', '🏆 色のソムリエ！'];
  if (avg >= 88) return ['A', '🎨 すばらしい色感！'];
  if (avg >= 78) return ['B', '👍 なかなかの目！'];
  if (avg >= 65) return ['C', '🙂 これからこれから'];
  return ['D', '🔰 練習あるのみ！'];
}

function showEnd() {
  const avg = Math.round((G.results.reduce((a, r) => a + r.pct, 0) / G.results.length) * 10) / 10;
  els['final-pct'].textContent = formatPct(avg);
  const [g, msg] = gradeOf(avg);
  els['final-grade'].textContent = `${g} ランク ・ ${msg}`;

  els['final-list'].innerHTML = '';
  G.results.forEach((r, i) => {
    const li = document.createElement('li');
    li.innerHTML =
      `<span class="li-no">${i + 1}.</span>` +
      `<span class="li-sw" style="background:${r.answer.hex}"></span>` +
      `<span class="li-arrow">→</span>` +
      `<span class="li-sw" style="background:${r.guess.hex}"></span>` +
      `<span class="li-pct">${formatPct(r.pct)}%</span>`;
    els['final-list'].appendChild(li);
  });
  savePlayHistory(avg, g);
  showScreen('screen-end');
}

async function savePlayHistory(avg, grade) {
  const endedAt = new Date().toISOString();
  const entry = {
    id: `play-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    startedAt: G.sessionStartedAt,
    endedAt,
    rounds: G.rounds,
    mode: G.mode,
    source: G.source,
    retryColor: G.retryColor,
    averagePct: avg,
    grade,
    userAgent: navigator.userAgent,
    results: G.results,
  };
  try {
    await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  } catch { /* noop */ }
}

// =========================================================================
// 踏破履歴画面
// =========================================================================
const MODE_LABELS = { blend: 'ブレンド', pick: 'ピック' };
const modeLabel = (m) => MODE_LABELS[m] || m || '—';

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const RECENT_ON_START = 4; // スタート画面に出す直近件数

async function loadHistory() {
  try {
    const res = await fetch('/api/history', { cache: 'no-store' });
    const data = await res.json();
    return data.ok && Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

function renderSummaryInto(el, items) {
  const scored = items.filter((it) => typeof it.averagePct === 'number');
  const totalRounds = items.reduce((a, it) => a + (it.playedRounds || 0), 0);
  const best = scored.length ? Math.max(...scored.map((it) => it.averagePct)) : null;
  const avg = scored.length
    ? scored.reduce((a, it) => a + it.averagePct, 0) / scored.length : null;
  el.innerHTML =
    `<span>総プレイ <b>${items.length}</b></span>` +
    `<span>総問題数 <b>${totalRounds}</b></span>` +
    (best != null ? `<span>最高 <b>${formatPct(best)}%</b></span>` : '') +
    (avg != null ? `<span>平均 <b>${formatPct(Math.round(avg * 10) / 10)}%</b></span>` : '');
}

// スタート画面の「最近のプレイ」プレビュー(統計＋直近数件)。履歴が無ければ非表示。
async function refreshStartHistory() {
  const items = await loadHistory();
  if (!items.length) {
    els['start-history'].classList.add('hidden');
    return;
  }
  els['start-history'].classList.remove('hidden');
  renderSummaryInto(els['sh-summary'], items);
  els['sh-recent'].innerHTML = '';
  for (const it of items.slice(0, RECENT_ON_START)) {
    els['sh-recent'].appendChild(buildHistoryCard(it));
  }
}

// 全履歴ページ
async function showHistory() {
  els['hist-summary'].innerHTML = '';
  els['hist-grid'].innerHTML = '';
  els['hist-empty'].classList.add('hidden');
  showScreen('screen-history');
  renderHistory(await loadHistory());
}

function renderHistory(items) {
  const has = items.length > 0;
  els['hist-empty'].classList.toggle('hidden', has);
  els['hist-grid'].classList.toggle('hidden', !has);
  if (has) renderSummaryInto(els['hist-summary'], items);
  else els['hist-summary'].innerHTML = '';
  els['hist-grid'].innerHTML = '';
  for (const it of items) els['hist-grid'].appendChild(buildHistoryCard(it));
}

function buildHistoryCard(it) {
  const card = document.createElement('div');
  card.className = `hist-card tier-${it.grade || 'none'}`;

  // 色パレット帯(上=正解 / 下=あなたの回答)。色当てゲームならではの「その回の見た目」
  const palette = document.createElement('div');
  palette.className = 'hist-palette';
  (it.palette || []).forEach((p) => {
    const bar = document.createElement('div');
    bar.className = 'hist-bar';
    bar.style.background = p.answer || '#3a3f4b';
    if (p.guess) {
      const g = document.createElement('span');
      g.className = 'hist-bar-guess';
      g.style.background = p.guess;
      bar.appendChild(g);
    }
    if (p.pct != null) {
      bar.title = `正解 ${p.answer || '?'} / あなた ${p.guess || '?'}　${formatPct(p.pct)}%`;
    }
    palette.appendChild(bar);
  });

  const body = document.createElement('div');
  body.className = 'hist-body';
  const pct = typeof it.averagePct === 'number' ? formatPct(it.averagePct) : '--';
  const played = it.playedRounds || it.rounds || 0;
  const sourceTag = it.source === 'single' ? ' ・ 1枚' : '';
  body.innerHTML =
    '<div class="hist-top">' +
    `<span class="hist-grade">${it.grade || '–'}</span>` +
    `<span class="hist-pct">${pct}<i>%</i></span>` +
    '</div>' +
    '<div class="hist-meta">' +
    `<span class="hist-mode">${modeLabel(it.mode)} ・ ${played}問${sourceTag}</span>` +
    `<span class="hist-date">${formatDateTime(it.endedAt || it.startedAt)}</span>` +
    '</div>';

  card.appendChild(palette);
  card.appendChild(body);
  return card;
}

// =========================================================================
// 開始
// =========================================================================
function startGame() {
  saveSettings();
  const settings = currentSettings();
  G.rounds = Number(settings.rounds) || 10;
  G.mode = settings.mode;
  G.source = settings.source;
  G.retryColor = settings.retryColor;
  G.current = 0;
  G.results = [];
  G.lastGuess = null;    // 初回はランダム初期色から
  G.singleImage = null;  // 1枚モードの画像は開始時に選び直す
  G.usedAnswers = [];
  G.usedPoints = [];
  G.sessionStartedAt = new Date().toISOString();
  showScreen('screen-game');
  els['score-mini'].textContent = formatPct(0);
  loadNextQuestion();
}

// =========================================================================
// 入力ハンドラ
// =========================================================================
function bindEvents() {
  els['btn-start'].addEventListener('click', startGame);
  els['btn-history'].addEventListener('click', showHistory);
  els['btn-history-back'].addEventListener('click', () => showScreen('screen-start'));
  els['btn-again'].addEventListener('click', () => showScreen('screen-start'));
  els['btn-submit'].addEventListener('click', submitGuess);
  els['btn-next'].addEventListener('click', nextQuestion);
  els['btn-retry'].addEventListener('click', retryQuestion);
  els['btn-hint'].addEventListener('click', showHint);
  els['overlay'].addEventListener('click', toggleAnswerMarker);
  els['zoom'].addEventListener('click', toggleAnswerMarker);
  ['opt-rounds', 'opt-mode', 'opt-source', 'opt-retry-keep'].forEach((id) => {
    els[id].addEventListener('change', saveSettings);
  });

  els['sl-h'].addEventListener('input', (e) => { G.guess.h = +e.target.value; rerenderColor(); });
  els['sl-s'].addEventListener('input', (e) => { G.guess.s = +e.target.value; rerenderColor(); });
  els['sl-v'].addEventListener('input', (e) => { G.guess.v = +e.target.value; rerenderColor(); });

  // バー上でマウスホイール → 1ずつ微調整（上で＋・下で−）
  const bindWheel = (id, key, max) => {
    els[id].addEventListener('wheel', (e) => {
      e.preventDefault(); // ページスクロールを抑止
      const dir = e.deltaY < 0 ? 1 : -1;
      G.guess[key] = clamp(G.guess[key] + dir, 0, max);
      rerenderColor();
    }, { passive: false });
  };
  bindWheel('sl-h', 'h', 360);
  bindWheel('sl-s', 's', 100);
  bindWheel('sl-v', 'v', 100);

  const setFromHex = (val) => {
    const rgb = hexToRgb(val);
    if (rgb) { const [h, s, v] = rgbToHsv(...rgb); G.guess = { h, s, v }; rerenderColor(); }
  };
  els['native'].addEventListener('input', (e) => setFromHex(e.target.value));
  els['hex'].addEventListener('input', (e) => setFromHex(e.target.value));

  document.addEventListener('keydown', (e) => {
    // 履歴画面は Enter / Esc どちらでもスタートへ戻る
    if (!els['screen-history'].classList.contains('hidden')) {
      if (e.key === 'Enter' || e.key === 'Escape') showScreen('screen-start');
      return;
    }
    if (e.key !== 'Enter') return;
    if (!els['screen-game'].classList.contains('hidden')) {
      if (G.revealed) nextQuestion();
      else if (!els['btn-submit'].disabled) submitGuess();
    } else if (!els['screen-start'].classList.contains('hidden')) {
      startGame();
    } else if (!els['screen-end'].classList.contains('hidden')) {
      showScreen('screen-start');
    }
  });

  window.addEventListener('resize', () => {
    if (!els['screen-game'].classList.contains('hidden') && G.q) {
      // 表示サイズを再計算
      const natW = G.q.natW, natH = G.q.natH;
      const maxW = clamp(els['stage'].clientWidth || 520, 240, 620);
      const dscale = Math.min(maxW / natW, 520 / natH, 1.4);
      G.q.display = { w: Math.round(natW * dscale), h: Math.round(natH * dscale) };
      els['photo'].style.width = G.q.display.w + 'px';
      els['photo'].style.height = G.q.display.h + 'px';
      renderOverlay();
    }
  });
}

async function init() {
  cacheEls();
  loadSettings();
  bindEvents();
  try {
    const res = await fetch('/api/stats');
    const s = await res.json();
    if (s.ok) els['lib-stats'].textContent = `ライブラリ: ${s.folders.toLocaleString()} 件`;
  } catch { /* noop */ }

  refreshStartHistory(); // 初回表示時にスタート画面のプレビューを読み込む

  // URL で初期設定＆自動開始 (例: ?rounds=10&mode=blend&auto=1)
  const qs = new URLSearchParams(location.search);
  if (qs.has('rounds')) els['opt-rounds'].value = qs.get('rounds');
  if (qs.has('mode')) els['opt-mode'].value = qs.get('mode');
  if (qs.has('source')) els['opt-source'].value = qs.get('source');
  if (qs.has('retryColor')) els['opt-retry-keep'].checked = qs.get('retryColor') === 'keep';
  if (qs.has('rounds') || qs.has('mode') || qs.has('source') || qs.has('retryColor')) saveSettings();
  if (qs.has('auto')) startGame();
}

document.addEventListener('DOMContentLoaded', init);
