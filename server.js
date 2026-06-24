'use strict';

/*
 * ColorGuesser - ローカル色当てゲーム用サーバー
 *
 * Eagle ライブラリ (C:\Eagle\illustration.library\images) を走査して
 * ランダムな画像を1枚返す軽量サーバー。依存パッケージなし(Node標準のみ)。
 *
 * 画像はブラウザの canvas でピクセル色を読み取るため、同一オリジンで配信する。
 */

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { exec } = require('child_process');

// ---- 設定 -----------------------------------------------------------------
// 画像ライブラリの場所。環境変数 IMAGES_DIR で上書き可能。
const IMAGES_DIR = process.env.IMAGES_DIR || 'C:\\Eagle\\illustration.library\\images';
const PORT = Number(process.env.PORT) || 8787;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'play-history.json');

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

// ---- ライブラリ走査 -------------------------------------------------------
let infoFolders = null; // .info フォルダ名の配列(キャッシュ)

async function loadFolders() {
  const entries = await fsp.readdir(IMAGES_DIR, { withFileTypes: true });
  infoFolders = entries
    .filter((e) => e.isDirectory() && e.name.toLowerCase().endsWith('.info'))
    .map((e) => e.name);
  return infoFolders;
}

function extOf(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

// 1つの .info フォルダから「画像として使えるか」を判定し、使えるなら情報を返す
async function pickFromFolder(folder) {
  const dir = path.join(IMAGES_DIR, folder);
  let meta;
  try {
    meta = JSON.parse(await fsp.readFile(path.join(dir, 'metadata.json'), 'utf8'));
  } catch {
    return null;
  }
  if (meta.isDeleted) return null;
  const ext = String(meta.ext || '').toLowerCase();
  if (!IMAGE_EXTS.has(ext)) return null;

  // 実ファイルを特定する。通常は <name>.<ext>。見つからなければフォルダ内を探す。
  let file = null;
  const guess = `${meta.name}.${ext}`;
  try {
    await fsp.access(path.join(dir, guess));
    file = guess;
  } catch {
    try {
      const files = await fsp.readdir(dir);
      file = files.find(
        (f) => IMAGE_EXTS.has(extOf(f)) && !/_thumbnail\.\w+$/i.test(f)
      ) || null;
    } catch {
      file = null;
    }
  }
  if (!file) return null;

  const rel = `${folder}/${file}`;
  const filePath = path.join(dir, file);
  return {
    id: meta.id || folder,
    name: meta.name || file,
    ext,
    width: meta.width || null,
    height: meta.height || null,
    folder,
    rel,
    file,
    filePath,
    folderPath: dir,
    metadataPath: path.join(dir, 'metadata.json'),
    url: '/image?p=' + encodeURIComponent(rel),
  };
}

async function nextImage() {
  if (!infoFolders) await loadFolders();
  if (!infoFolders.length) throw new Error('画像が見つかりません: ' + IMAGES_DIR);
  for (let i = 0; i < 40; i++) {
    const folder = infoFolders[(Math.random() * infoFolders.length) | 0];
    const info = await pickFromFolder(folder);
    if (info) return info;
  }
  throw new Error('画像をうまく選べませんでした(動画/削除済みが多い可能性)');
}

// ---- 静的ファイル配信 -----------------------------------------------------
function sendFileStream(res, filePath, contentType, cacheControl) {
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });
  stream.on('open', () => {
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl || 'no-store',
    });
  });
  stream.pipe(res);
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) {
        reject(new Error('request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : null);
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

async function readHistory() {
  try {
    const current = JSON.parse(await fsp.readFile(HISTORY_FILE, 'utf8'));
    return Array.isArray(current) ? current : [];
  } catch {
    return [];
  }
}

async function appendHistory(entry) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const history = await readHistory();
  history.push(entry);
  await fsp.writeFile(HISTORY_FILE, JSON.stringify(history, null, 2) + '\n', 'utf8');
  return history.length;
}

// 1プレイ分を一覧表示用に要約する(巨大なファイルパス等は省き、色パレットだけ抽出)
function summarizeEntry(e) {
  const results = Array.isArray(e.results) ? e.results : [];
  return {
    id: e.id || null,
    startedAt: e.startedAt || null,
    endedAt: e.endedAt || null,
    rounds: e.rounds || results.length,
    playedRounds: results.length,
    mode: e.mode || null,
    source: e.source || null,
    retryColor: e.retryColor || null,
    averagePct: typeof e.averagePct === 'number' ? e.averagePct : null,
    grade: e.grade || null,
    palette: results.map((r) => ({
      answer: (r && r.answer && r.answer.hex) || null,
      guess: (r && r.guess && r.guess.hex) || null,
      pct: r && typeof r.pct === 'number' ? r.pct : null,
    })),
  };
}

// ---- ルーティング ---------------------------------------------------------
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = decodeURIComponent(u.pathname);

    // API: 次の画像
    if (pathname === '/api/next') {
      try {
        const info = await nextImage();
        return json(res, 200, { ok: true, ...info });
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err.message || err) });
      }
    }

    // API: プレイ履歴
    if (pathname === '/api/history') {
      // 保存
      if (req.method === 'POST') {
        try {
          const entry = await readJsonBody(req);
          if (!entry || !Array.isArray(entry.results)) {
            return json(res, 400, { ok: false, error: 'invalid history entry' });
          }
          const count = await appendHistory(entry);
          return json(res, 200, { ok: true, count, file: HISTORY_FILE });
        } catch (err) {
          return json(res, 500, { ok: false, error: String(err.message || err) });
        }
      }
      // 一覧(新しい順・要約のみ)
      if (req.method === 'GET') {
        try {
          const history = await readHistory();
          const items = history.map(summarizeEntry).reverse();
          return json(res, 200, { ok: true, count: items.length, items });
        } catch (err) {
          return json(res, 500, { ok: false, error: String(err.message || err) });
        }
      }
      return json(res, 405, { ok: false, error: 'method not allowed' });
    }

    // ライブラリ統計
    if (pathname === '/api/stats') {
      if (!infoFolders) await loadFolders();
      return json(res, 200, { ok: true, folders: infoFolders.length, dir: IMAGES_DIR });
    }

    // 画像本体
    if (pathname === '/image') {
      const rel = u.searchParams.get('p') || '';
      const target = path.resolve(IMAGES_DIR, rel);
      const base = path.resolve(IMAGES_DIR);
      if (!target.startsWith(base + path.sep)) {
        res.writeHead(403); return res.end('Forbidden');
      }
      const ext = path.extname(target).toLowerCase();
      // 同じ画像を解析用と表示用で2回取得するため、キャッシュ可にして二重DLを防ぐ
      return sendFileStream(res, target, MIME[ext] || 'application/octet-stream', 'public, max-age=3600');
    }

    // 静的ファイル (public/)
    let fileRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, fileRel);
    if (!filePath.startsWith(path.resolve(PUBLIC_DIR))) {
      res.writeHead(403); return res.end('Forbidden');
    }
    const ext = path.extname(filePath).toLowerCase();
    return sendFileStream(res, filePath, MIME[ext] || 'application/octet-stream');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server error: ' + (err.message || err));
  }
});

server.listen(PORT, async () => {
  const url = `http://localhost:${PORT}`;
  console.log('========================================');
  console.log('  🎨 ColorGuesser - 色当てゲーム');
  console.log('========================================');
  console.log('  画像フォルダ : ' + IMAGES_DIR);
  try {
    await loadFolders();
    console.log('  読み込み件数 : ' + infoFolders.length + ' フォルダ');
  } catch (e) {
    console.log('  ⚠ フォルダを読めません: ' + e.message);
  }
  console.log('  URL          : ' + url);
  console.log('========================================');
  console.log('  ブラウザで上記URLを開いてください (Ctrl+C で終了)');
  // Windows なら自動でブラウザを開く（NO_OPEN=1 で抑止）
  if (process.platform === 'win32' && !process.env.NO_OPEN) {
    exec('start "" "' + url + '"');
  }
});
