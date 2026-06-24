'use strict';

/* =========================================================================
 * ColorGuesser - フロントエンド
 * ========================================================================= */

// ---- 短縮ヘルパ ----
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---- 出題チューニング ----
const MARKER_NORM = 0.02;   // マーカー半径（画像短辺に対する割合）
const ZOOM_WIN_NORM = 0.16; // 拡大表示が映す範囲（画像短辺に対する割合）
const ANALYSIS_MAX = 1200;  // 色解析用キャンバスの最大辺

// =========================================================================
// 色変換ユーティリティ
// =========================================================================
function hslToRgb(h, s, l) {
  h /= 360; s /= 100; l /= 100;
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((x) => Math.round(x * 255));
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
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

// 色差(0-100目安) -> 一致率(%)
function accuracyPercent(rgb1, rgb2) {
  const dE = ciede2000(rgbToLab(...rgb1), rgbToLab(...rgb2));
  return Math.round(clamp(100 * (1 - dE / 100), 0, 100));
}

// =========================================================================
// ゲーム状態
// =========================================================================
const G = {
  rounds: 10,
  mode: 'blend',
  current: 0,        // 0-based
  results: [],       // {answer:[r,g,b], guess:[r,g,b], pct, url}
  // 出題中の1問
  q: null,           // {img, natW, natH, target:{nx,ny}, answer:[r,g,b], display:{w,h}}
  guess: { h: 0, s: 0, l: 50 },
  revealed: false,
  loadToken: 0,
};

const els = {};
function cacheEls() {
  ['screen-start', 'screen-game', 'screen-end',
    'opt-rounds', 'opt-mode', 'btn-start', 'lib-stats',
    'round-label', 'round-bar', 'score-mini',
    'photo', 'overlay', 'zoom', 'loading', 'stage',
    'swatch-now', 'sl-h', 'sl-s', 'sl-l', 'val-h', 'val-s', 'val-l',
    'native', 'hex', 'btn-submit',
    'result', 'cmp-answer', 'cmp-guess', 'cmp-answer-hex', 'cmp-guess-hex',
    'acc-pct', 'acc-msg', 'btn-next',
    'final-pct', 'final-grade', 'final-list', 'btn-again',
  ].forEach((id) => { els[id] = $(id); });
}

function showScreen(name) {
  ['screen-start', 'screen-game', 'screen-end'].forEach((s) => {
    els[s].classList.toggle('hidden', s !== name);
  });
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

function chooseTarget(data, w, h) {
  const R = Math.max(2, Math.round(MARKER_NORM * Math.min(w, h)));
  const m = ZOOM_WIN_NORM / 2 + 0.01; // 拡大窓が画像内に収まるよう余白
  const x0 = Math.floor(w * m), x1 = Math.ceil(w * (1 - m));
  const y0 = Math.floor(h * m), y1 = Math.ceil(h * (1 - m));
  let best = null;
  for (let t = 0; t < 60; t++) {
    const cx = x0 + ((Math.random() * (x1 - x0)) | 0);
    const cy = y0 + ((Math.random() * (y1 - y0)) | 0);
    const st = patchStat(data, w, h, cx, cy, R);
    if (!st) continue;
    if (best === null || st.variance < best.variance) best = { cx, cy, ...st };
    if (st.variance < 80) { best = { cx, cy, ...st }; break; } // 十分均一なら採用
  }
  if (!best) return null;
  return {
    nx: best.cx / w, ny: best.cy / h,
    answer: [best.r, best.g, best.b],
  };
}

// =========================================================================
// 描画
// =========================================================================
function currentGuessRgb() {
  return hslToRgb(G.guess.h, G.guess.s, G.guess.l);
}

function drawMarker(ctx, x, y, r, guessRgb, hollow) {
  ctx.save();
  if (!hollow) {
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
  if (hollow) {
    // 十字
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
  const dpr = window.devicePixelRatio || 1;
  cv.width = display.w * dpr; cv.height = display.h * dpr;
  cv.style.width = display.w + 'px'; cv.style.height = display.h + 'px';
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, display.w, display.h);
  const x = target.nx * display.w, y = target.ny * display.h;
  const r = MARKER_NORM * Math.min(display.w, display.h);
  const hollow = G.revealed || G.mode === 'easy';
  drawMarker(ctx, x, y, Math.max(8, r), currentGuessRgb(), hollow);
}

function renderZoom() {
  if (!G.q) return;
  const { img, natW, natH, target } = G.q;
  const cv = els['zoom'];
  const size = cv.width; // 220
  const ctx = cv.getContext('2d');
  const winNat = ZOOM_WIN_NORM * Math.min(natW, natH);
  const sx = target.nx * natW - winNat / 2;
  const sy = target.ny * natH - winNat / 2;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, winNat, winNat, 0, 0, size, size);
  const r = (MARKER_NORM / ZOOM_WIN_NORM) * size; // 中心マーカー半径
  const hollow = G.revealed || G.mode === 'easy';
  drawMarker(ctx, size / 2, size / 2, r, currentGuessRgb(), hollow);
}

function renderGuessUi() {
  const rgb = currentGuessRgb();
  const hex = rgbToHex(...rgb);
  els['swatch-now'].style.background = hex;
  els['native'].value = hex;
  if (document.activeElement !== els['hex']) els['hex'].value = hex;
  els['val-h'].textContent = G.guess.h;
  els['val-s'].textContent = G.guess.s;
  els['val-l'].textContent = G.guess.l;
  els['sl-h'].value = G.guess.h;
  els['sl-s'].value = G.guess.s;
  els['sl-l'].value = G.guess.l;
  // S/L スライダーの背景を現在の色に合わせる
  const { h, s, l } = G.guess;
  els['sl-s'].style.background =
    `linear-gradient(90deg, hsl(${h},0%,${l}%), hsl(${h},100%,${l}%))`;
  els['sl-l'].style.background =
    `linear-gradient(90deg, #000, hsl(${h},${s}%,50%), #fff)`;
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
  G.q = null;
  els['result'].classList.add('hidden');
  els['btn-submit'].classList.remove('hidden');
  els['btn-submit'].disabled = true;
  els['loading'].classList.remove('hidden');
  els['loading'].textContent = '画像を読み込み中…';
  els['overlay'].getContext('2d').clearRect(0, 0, els['overlay'].width, els['overlay'].height);
  els['zoom'].getContext('2d').clearRect(0, 0, els['zoom'].width, els['zoom'].height);

  els['round-label'].textContent = `第 ${G.current + 1} / ${G.rounds} 問`;
  els['round-bar'].style.width = (G.current / G.rounds * 100) + '%';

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

    try {
      const q = await prepareQuestion(info);
      if (token !== G.loadToken) return;
      if (!q) continue; // 解析に失敗→次の画像へ
      G.q = q;
      // ランダムな初期色（中性に近いところから）
      G.guess = { h: (Math.random() * 360) | 0, s: 30, l: 50 };
      els['loading'].classList.add('hidden');
      els['btn-submit'].disabled = false;
      rerenderColor();
      return;
    } catch (e) {
      // 画像読み込み失敗→次へ
      continue;
    }
  }
  els['loading'].textContent = '使える画像が見つかりませんでした。もう一度お試しを。';
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = url;
  });
}

async function prepareQuestion(info) {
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
  const target = chooseTarget(data, aw, ah);
  if (!target) return null;

  // 表示サイズを計算
  const stageW = els['stage'].clientWidth || 520;
  const maxW = clamp(stageW, 240, 620);
  const maxH = 520;
  const dscale = Math.min(maxW / natW, maxH / natH, 1.4);
  const display = { w: Math.round(natW * dscale), h: Math.round(natH * dscale) };

  els['photo'].src = info.url;
  els['photo'].style.width = display.w + 'px';
  els['photo'].style.height = display.h + 'px';

  return { img, natW, natH, target, answer: target.answer, display };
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
  G.results.push({ answer, guess, pct });

  // マーカーを答え合わせ表示に
  renderOverlay();
  renderZoom();

  els['cmp-answer'].style.background = rgbToHex(...answer);
  els['cmp-guess'].style.background = rgbToHex(...guess);
  els['cmp-answer-hex'].textContent = rgbToHex(...answer);
  els['cmp-guess-hex'].textContent = rgbToHex(...guess);
  els['acc-pct'].textContent = pct;
  els['acc-msg'].textContent = ratingMessage(pct);

  els['btn-submit'].classList.add('hidden');
  els['result'].classList.remove('hidden');

  const total = G.results.reduce((a, r) => a + r.pct, 0);
  els['score-mini'].textContent = Math.round(total / G.results.length);
  els['round-bar'].style.width = ((G.current + 1) / G.rounds * 100) + '%';

  els['btn-next'].textContent = (G.current + 1 >= G.rounds) ? '結果を見る →' : '次へ →';
  els['btn-next'].focus();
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
  const avg = Math.round(G.results.reduce((a, r) => a + r.pct, 0) / G.results.length);
  els['final-pct'].textContent = avg;
  const [g, msg] = gradeOf(avg);
  els['final-grade'].textContent = `${g} ランク ・ ${msg}`;

  els['final-list'].innerHTML = '';
  G.results.forEach((r, i) => {
    const li = document.createElement('li');
    li.innerHTML =
      `<span class="li-no">${i + 1}.</span>` +
      `<span class="li-sw" style="background:${rgbToHex(...r.answer)}"></span>` +
      `<span class="li-arrow">→</span>` +
      `<span class="li-sw" style="background:${rgbToHex(...r.guess)}"></span>` +
      `<span class="li-pct">${r.pct}%</span>`;
    els['final-list'].appendChild(li);
  });
  showScreen('screen-end');
}

// =========================================================================
// 開始
// =========================================================================
function startGame() {
  G.rounds = Number(els['opt-rounds'].value) || 10;
  G.mode = els['opt-mode'].value;
  G.current = 0;
  G.results = [];
  showScreen('screen-game');
  els['score-mini'].textContent = '0';
  loadNextQuestion();
}

// =========================================================================
// 入力ハンドラ
// =========================================================================
function bindEvents() {
  els['btn-start'].addEventListener('click', startGame);
  els['btn-again'].addEventListener('click', () => showScreen('screen-start'));
  els['btn-submit'].addEventListener('click', submitGuess);
  els['btn-next'].addEventListener('click', nextQuestion);

  els['sl-h'].addEventListener('input', (e) => { G.guess.h = +e.target.value; rerenderColor(); });
  els['sl-s'].addEventListener('input', (e) => { G.guess.s = +e.target.value; rerenderColor(); });
  els['sl-l'].addEventListener('input', (e) => { G.guess.l = +e.target.value; rerenderColor(); });

  els['native'].addEventListener('input', (e) => {
    const rgb = hexToRgb(e.target.value);
    if (rgb) { const [h, s, l] = rgbToHsl(...rgb); G.guess = { h, s, l }; rerenderColor(); }
  });
  els['hex'].addEventListener('input', (e) => {
    const rgb = hexToRgb(e.target.value);
    if (rgb) { const [h, s, l] = rgbToHsl(...rgb); G.guess = { h, s, l }; rerenderColor(); }
  });

  document.addEventListener('keydown', (e) => {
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
  bindEvents();
  try {
    const res = await fetch('/api/stats');
    const s = await res.json();
    if (s.ok) els['lib-stats'].textContent = `ライブラリ: ${s.folders.toLocaleString()} 件`;
  } catch { /* noop */ }

  // URL で初期設定＆自動開始 (例: ?rounds=10&mode=blend&auto=1)
  const qs = new URLSearchParams(location.search);
  if (qs.has('rounds')) els['opt-rounds'].value = qs.get('rounds');
  if (qs.has('mode')) els['opt-mode'].value = qs.get('mode');
  if (qs.has('auto')) startGame();
}

document.addEventListener('DOMContentLoaded', init);
