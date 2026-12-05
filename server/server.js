'use strict';
/**
 * Плеяда — демо-бэкенд НУКЛОНа.
 * Ноль зависимостей: только Node.js (18+). Данные — в JSON-файле рядом.
 *
 *   node server/server.js            # http://localhost:12001
 *   PORT=8080 DB_FILE=/data/db.json node server/server.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'db.json');
const PORT = Number(process.env.PORT) || 12001;
const HOST = process.env.HOST || '0.0.0.0';
const BACKUP_KEY_FILE = path.join(__dirname, 'backup.key');
const BACKUP_KEY = process.env.BACKUP_KEY || (() => {
  try { return fs.readFileSync(BACKUP_KEY_FILE, 'utf8').trim(); } catch (e) { return ''; }
})();
const MAX_BODY = 1.5 * 1024 * 1024;

/* Коды доступа. Пусто — значит выключено (как было до этого). */
/* Хэш кода хозяина: сам код в репозиторий не попадает, только sha256. */
const OWNER_HASH = (() => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'owner.json'), 'utf8'));
    return String(j.adminHash || '').trim().toLowerCase();
  } catch (e) { return ''; }
})();
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');

const JOIN_CODE = process.env.JOIN_CODE || '';
const ADMIN_CODE = process.env.ADMIN_CODE || '';
const normCode = s => String(s == null ? '' : s).replace(/\s+/g, '').toUpperCase();
const gateOn = () => !!normCode(JOIN_CODE);

/* ---------------- хранилище ---------------- */

let db = { users: {}, apps: [], chat: { lobby: [], help: [] }, feedback: [], seeded: false, seq: 1 };

function load() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    db = Object.assign(db, JSON.parse(raw));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('db read:', e.message);
  }
  if (!db.chat || typeof db.chat !== 'object') db.chat = { lobby: [], help: [] };
  if (!Array.isArray(db.feedback)) db.feedback = [];
  if (!Array.isArray(db.apps)) db.apps = [];
  db.apps.forEach(healApp);
}

/* Слепки и старые записи приходят без likedBy/comments — без этого падал весь фид. */
function healApp(a) {
  if (!Array.isArray(a.likedBy)) a.likedBy = [];
  if (!Array.isArray(a.comments)) a.comments = [];
  if (!Array.isArray(a.tags)) a.tags = [];
  a.likes = Number(a.likes) || 0;
  a.remixes = Number(a.remixes) || 0;
  return a;
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DB_FILE);
    } catch (e) {
      console.error('db write:', e.message);
    }
  }, 250);
}

function nextId() {
  db.seq = (db.seq || 1) + 1;
  return 'a' + db.seq.toString(36) + crypto.randomBytes(2).toString('hex');
}

/* ---------------- утилиты ---------------- */

const now = () => Date.now();

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type,x-token',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
    'access-control-max-age': '86400',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Слишком большой запрос'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(new Error('Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

const clean = (s, max) => String(s == null ? '' : s)
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

const BAD = ['хуй', 'пизд', 'ебан', 'бляд', 'сука', 'нахуй'];
function moderate(text) {
  const t = clean(text, 500);
  if (!t) return { error: 'Пустое сообщение' };
  if (/https?:\/\//i.test(t)) return { error: 'Ссылки в чате нельзя — только текст' };
  const low = t.toLowerCase();
  if (BAD.some(w => low.includes(w))) return { error: 'Давай без этого' };
  return { text: t };
}

const rate = new Map();
function allow(token, ms = 1500, perMinute = 20) {
  const t = now();
  const log = (rate.get(token) || []).filter(x => t - x < 60000);
  if (log.length >= perMinute) return false;
  if (log.length && t - log[log.length - 1] < ms) return false;
  log.push(t);
  rate.set(token, log);
  return true;
}

function user(req) {
  const token = req.headers['x-token'] || '';
  const u = token && db.users[token];
  if (u) u.seen = now();
  return u ? { token, name: u.name } : null;
}

const isAdmin = req => {
  const u = user(req);
  return !!(u && db.users[u.token] && db.users[u.token].admin);
};

const online = () => Object.values(db.users).filter(u => now() - (u.seen || 0) < 90000).length;

/* ---------------- статика ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
  '.apk': 'application/vnd.android.package-archive'
};

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(ROOT, safe);
  if (!file.startsWith(ROOT)) return json(res, 403, { error: 'Нельзя' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return json(res, 404, { error: 'Нет файла' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': 'no-cache'
    });
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------------- SSE ---------------- */

const streams = new Set();

function broadcast(payload) {
  const line = 'data: ' + JSON.stringify(payload) + '\n\n';
  for (const res of streams) {
    try { res.write(line); } catch (e) { streams.delete(res); }
  }
}

setInterval(() => {
  for (const res of streams) {
    try { res.write(': ping\n\n'); } catch (e) { streams.delete(res); }
  }
}, 25000).unref();

/* ---------------- API ---------------- */

async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;

  if (m === 'OPTIONS') return json(res, 204, {});

  if (p === '/api/health') return json(res, 200, { ok: true, online: online(), apps: db.apps.length, gate: gateOn(), ts: now() });

  if (p === '/api/join' && m === 'POST') {
    const body = await readBody(req);
    const name = clean(body.name, 24);
    if (name.length < 2) return json(res, 400, { error: 'Имя хотя бы из двух букв' });
    if (gateOn() && normCode(body.code) !== normCode(JOIN_CODE)) {
      return json(res, 403, { error: 'Код не подходит. Спроси код у учителя.' });
    }
    const token = crypto.randomBytes(18).toString('hex');
    db.users[token] = { name, created: now(), seen: now() };
    save();
    return json(res, 200, { token, name });
  }

  if (p === '/api/me') {
    const u = user(req);
    if (!u) return json(res, 401, { error: 'Нужно представиться' });
    return json(res, 200, { name: u.name, online: online(), admin: !!db.users[u.token].admin, gate: gateOn() });
  }

  if (p === '/api/presence') return json(res, 200, { online: online() });

  /* Вход хозяина: один раз вводит код — и может удалять. Код живёт в переменной окружения. */
  if (p === '/api/admin' && m === 'POST') {
    const u = user(req);
    if (!u) return json(res, 401, { error: 'Сначала представься' });
    if (!normCode(ADMIN_CODE) && !OWNER_HASH) return json(res, 503, { error: 'Код хозяина не задан на сервере' });
    if (!allow(u.token, 1000, 8)) return json(res, 429, { error: 'Слишком часто' });
    const body = await readBody(req);
    const given = normCode(body.code);
    const ok = (!!normCode(ADMIN_CODE) && given === normCode(ADMIN_CODE))
      || (!!OWNER_HASH && sha256(given) === OWNER_HASH);
    if (!ok) return json(res, 403, { error: 'Код не подходит' });
    db.users[u.token].admin = true;
    db.users[u.token].seen = now();
    save();
    return json(res, 200, { admin: true, name: u.name });
  }

  /* Загрузить слепок обратно (переезд на новый сервер). Тот же ключ, что у выгрузки. */
  if (p === '/api/restore' && m === 'POST') {
    if (!BACKUP_KEY) return json(res, 503, { error: 'Ключ не задан' });
    if (url.searchParams.get('key') !== BACKUP_KEY) return json(res, 403, { error: 'Нужен ключ' });
    const body = await readBody(req);
    const apps = Array.isArray(body.apps) ? body.apps : [];
    const chat = body.chat && typeof body.chat === 'object' ? body.chat : {};
    const feedback = Array.isArray(body.feedback) ? body.feedback : [];
    db.apps = apps.map(a => ({
      id: String(a.id || newId()), name: String(a.name || 'Приложение').slice(0, 60),
      author: String(a.author || 'Аноним').slice(0, 40), icon: String(a.icon || '🧩').slice(0, 400),
      tags: Array.isArray(a.tags) ? a.tags.slice(0, 6) : [], desc: String(a.desc || '').slice(0, 200),
      prompt: String(a.prompt || '').slice(0, 500), html: String(a.html || '').slice(0, 300000),
      likes: Number(a.likes) || 0, remixes: Number(a.remixes) || 0,
      likedBy: Array.isArray(a.likedBy) ? a.likedBy : [],
      createdAt: Number(a.createdAt) || now(), comments: Array.isArray(a.comments) ? a.comments : []
    }));
    db.chat = { lobby: Array.isArray(chat.lobby) ? chat.lobby : [], help: Array.isArray(chat.help) ? chat.help : [] };
    db.feedback = feedback.slice(-500);
    db.seeded = db.apps.length > 0;
    db.seq = (db.seq || 1) + 1000;
    save();
    return json(res, 200, { ok: true, apps: db.apps.length, chat: db.chat.lobby.length + db.chat.help.length, feedback: db.feedback.length });
  }

  /* Слепок базы для автора: токены вырезаны, файл скачивается. Нужен ключ из server/backup.key. */
  if (p === '/api/backup' && m === 'GET') {
    if (!BACKUP_KEY) return json(res, 503, { error: 'Ключ выгрузки не задан' });
    if (url.searchParams.get('key') !== BACKUP_KEY) return json(res, 403, { error: 'Нужен ключ' });
    const dump = {
      at: now(),
      apps: db.apps.map(a => ({
        id: a.id, name: a.name, author: a.author, icon: a.icon, tags: a.tags, desc: a.desc,
        prompt: a.prompt, html: a.html, likes: a.likes, remixes: a.remixes, createdAt: a.createdAt,
        comments: a.comments
      })),
      chat: db.chat,
      feedback: db.feedback,
      names: Array.from(new Set(Object.values(db.users).map(u => u.name)))
    };
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="pleyada-${new Date().toISOString().slice(0, 10)}.json"`
    });
    return res.end(JSON.stringify(dump, null, 2));
  }

  /* Отзывы тестеров: три настроения + свободный текст. Автор читает их в Плеяде. */
  if (p === '/api/feedback' && m === 'GET') {
    if (gateOn() && !user(req)) return json(res, 401, { error: 'Нужен код входа' });
    return json(res, 200, {
      feedback: db.feedback.slice(-100).reverse().map(f => ({
        id: f.id, mood: f.mood, text: f.text, app: f.app, name: f.name, at: f.at
      }))
    });
  }

  if (p === '/api/feedback' && m === 'POST') {
    const u = user(req);
    if (!u) return json(res, 401, { error: 'Сначала представься' });
    if (!allow(u.token, 1500, 12)) return json(res, 429, { error: 'Слишком часто' });
    const body = await readBody(req);
    const MOODS = ['ok', 'hard', 'wish'];
    const mood = MOODS.includes(body.mood) ? body.mood : 'ok';
    const text = clean(body.text, 600);
    if (!text && body.mood === undefined) return json(res, 400, { error: 'Напиши хоть пару слов' });
    const low = text.toLowerCase();
    if (BAD.some(w => low.includes(w))) return json(res, 400, { error: 'Давай без этого' });
    const item = {
      id: nextId(), mood, text, app: clean(body.app, 60), name: clean(body.name, 40) || u.name, at: now()
    };
    db.feedback.push(item);
    if (db.feedback.length > 500) db.feedback = db.feedback.slice(-500);
    save();
    broadcast({ type: 'feedback', feedback: { mood: item.mood, name: item.name } });
    return json(res, 200, { ok: true, id: item.id });
  }

  if (p === '/api/apps' && m === 'GET') {
    const u = user(req);
    if (gateOn() && !u) return json(res, 401, { error: 'Нужен код входа' });
    return json(res, 200, {
      apps: db.apps.map(a => ({
        id: a.id, name: a.name, icon: a.icon, author: a.author, tags: a.tags,
        desc: a.desc, prompt: a.prompt, html: a.html, likes: a.likes, remixes: a.remixes || 0,
        comments: (a.comments || []).length, liked: !!(u && (a.likedBy || []).includes(u.token)),
        createdAt: a.createdAt
      }))
    });
  }

  if (p === '/api/seed' && m === 'POST') {
    if (db.seeded && db.apps.length) return json(res, 200, { ok: true, seeded: true });
    const body = await readBody(req);
    const list = Array.isArray(body.apps) ? body.apps.slice(0, 20) : [];
    for (const a of list) {
      db.apps.push({
        id: nextId(),
        name: clean(a.name, 60), icon: clean(a.icon, 400), author: clean(a.author, 40),
        tags: (Array.isArray(a.tags) ? a.tags : []).slice(0, 4).map(t => clean(t, 20)),
        desc: clean(a.desc, 300), prompt: clean(a.prompt, 1200),
        html: String(a.html || '').slice(0, 300000),
        likes: Number(a.likes) || 0, remixes: Number(a.remixes) || 0, likedBy: [], createdAt: now(),
        comments: (Array.isArray(a.comments) ? a.comments : []).slice(0, 20).map(c => ({
          id: nextId(), name: clean(c.n || c.name, 40), text: clean(c.t || c.text, 500), at: now()
        }))
      });
    }
    db.seeded = true;
    save();
    return json(res, 200, { ok: true, count: db.apps.length });
  }

  if (p === '/api/apps' && m === 'POST') {
    const u = user(req);
    if (!u) return json(res, 401, { error: 'Сначала представься' });
    if (!allow(u.token, 3000, 6)) return json(res, 429, { error: 'Слишком часто' });
    const body = await readBody(req);
    const html = String(body.html || '');
    if (!html || html.length > 300000) return json(res, 400, { error: 'Нужен HTML до 300 КБ' });
    if (/https?:\/\//i.test(html)) return json(res, 400, { error: 'Приложение не должно грузить что-то из сети' });
    if (/(цена|price|₽|\$)/i.test(html) && /(купить|buy|оплат)/i.test(html)) {
      return json(res, 400, { error: 'Плеяда — не магазин: цены внутри приложений нельзя' });
    }
    const app = {
      id: nextId(),
      name: clean(body.name, 60), icon: clean(body.icon, 400) || '',
      author: u.name, tags: (Array.isArray(body.tags) ? body.tags : []).slice(0, 4).map(t => clean(t, 20)),
      desc: clean(body.desc, 300), prompt: clean(body.prompt, 1200),
      html, likes: 0, remixes: 0, likedBy: [], comments: [], createdAt: now()
    };
    if (!app.name) return json(res, 400, { error: 'Нужно название' });
    // здесь встанет очередь проверки: возрастной рейтинг, жалобы, ручное подтверждение
    for (const f of [app.name, app.desc, app.prompt]) {
      const low = f.toLowerCase();
      if (BAD.some(w => low.includes(w))) return json(res, 400, { error: 'Название или описание не прошли проверку' });
    }
    db.apps.unshift(app);
    save();
    broadcast({ type: 'app', app: { id: app.id, name: app.name, author: app.author } });
    return json(res, 200, { ok: true, id: app.id });
  }

  let mm = p.match(/^\/api\/apps\/([\w]+)\/like$/);
  if (mm && m === 'POST') {
    const u = user(req);
    if (!u) return json(res, 401, { error: 'Сначала представься' });
    const app = db.apps.find(a => a.id === mm[1]);
    if (!app) return json(res, 404, { error: 'Нет такого приложения' });
    healApp(app);
    const i = app.likedBy.indexOf(u.token);
    if (i === -1) { app.likedBy.push(u.token); app.likes += 1; }
    else { app.likedBy.splice(i, 1); app.likes = Math.max(0, app.likes - 1); }
    save();
    return json(res, 200, { likes: app.likes, liked: i === -1 });
  }

  mm = p.match(/^\/api\/apps\/([\w]+)\/remix$/);
  if (mm && m === 'POST') {
    const app = db.apps.find(a => a.id === mm[1]);
    if (!app) return json(res, 404, { error: 'Нет такого приложения' });
    app.remixes = (Number(app.remixes) || 0) + 1;
    save();
    return json(res, 200, { remixes: app.remixes });
  }

  mm = p.match(/^\/api\/apps\/([\w]+)\/comments$/);
  if (mm) {
    const app = db.apps.find(a => a.id === mm[1]);
    if (!app) return json(res, 404, { error: 'Нет такого приложения' });
    healApp(app);
    if (m === 'GET') {
      return json(res, 200, { comments: app.comments.slice(-100), count: app.comments.length });
    }
    if (m === 'POST') {
      const u = user(req);
      if (!u) return json(res, 401, { error: 'Сначала представься' });
      if (!allow(u.token, 1500, 20)) return json(res, 429, { error: 'Слишком часто' });
      const body = await readBody(req);
      const mod = moderate(body.text);
      if (mod.error) return json(res, 400, { error: mod.error });
      const c = { id: nextId(), name: u.name, text: mod.text, at: now() };
      app.comments.push(c);
      save();
      broadcast({ type: 'comment', app: app.id, comment: c });
      return json(res, 200, { ok: true, comment: c });
    }
  }

  mm = p.match(/^\/api\/chat\/(lobby|help)$/);
  if (mm) {
    const room = mm[1];
    if (m === 'GET') {
      if (gateOn() && !user(req)) return json(res, 401, { error: 'Нужен код входа' });
      const since = Number(url.searchParams.get('since') || 0);
      const all = db.chat[room] || [];
      return json(res, 200, { messages: since ? all.filter(x => x.at > since) : all.slice(-80) });
    }
    if (m === 'POST') {
      const u = user(req);
      if (!u) return json(res, 401, { error: 'Сначала представься' });
      if (!allow(u.token, 1200, 20)) return json(res, 429, { error: 'Не так быстро' });
      const body = await readBody(req);
      const mod = moderate(body.text);
      if (mod.error) return json(res, 400, { error: mod.error });
      const msg = { id: nextId(), room, name: u.name, text: mod.text, at: now() };
      db.chat[room].push(msg);
      if (db.chat[room].length > 500) db.chat[room] = db.chat[room].slice(-400);
      save();
      broadcast({ type: 'chat', message: msg });
      return json(res, 200, { ok: true, message: msg });
    }
  }

  if (p === '/api/chat/stream') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'access-control-allow-origin': '*'
    });
    res.write('retry: 3000\n\n');
    streams.add(res);
    req.on('close', () => streams.delete(res));
    return;
  }

  /* ---- модерация: только хозяин ---- */

  let md = p.match(/^\/api\/chat\/(lobby|help)\/([\w]+)$/);
  if (md && m === 'DELETE') {
    if (!isAdmin(req)) return json(res, 403, { error: 'Только хозяин может удалять' });
    const room = md[1], id = md[2];
    const arr = db.chat[room] || [];
    const i = arr.findIndex(x => x.id === id);
    if (i < 0) return json(res, 404, { error: 'Уже удалено' });
    arr.splice(i, 1);
    save();
    broadcast({ type: 'chat-delete', room, id });
    return json(res, 200, { ok: true });
  }

  md = p.match(/^\/api\/apps\/([\w]+)\/comments\/([\w]+)$/);
  if (md && m === 'DELETE') {
    if (!isAdmin(req)) return json(res, 403, { error: 'Только хозяин может удалять' });
    const app = db.apps.find(a => a.id === md[1]);
    if (!app) return json(res, 404, { error: 'Нет такого приложения' });
    healApp(app);
    const i = app.comments.findIndex(c => c.id === md[2]);
    if (i < 0) return json(res, 404, { error: 'Уже удалено' });
    app.comments.splice(i, 1);
    save();
    broadcast({ type: 'comment-delete', app: app.id, id: md[2] });
    return json(res, 200, { ok: true });
  }

  md = p.match(/^\/api\/feedback\/([\w]+)$/);
  if (md && m === 'DELETE') {
    if (!isAdmin(req)) return json(res, 403, { error: 'Только хозяин может удалять' });
    const i = db.feedback.findIndex(f => f.id === md[1]);
    if (i < 0) return json(res, 404, { error: 'Уже удалено' });
    db.feedback.splice(i, 1);
    save();
    return json(res, 200, { ok: true });
  }

  md = p.match(/^\/api\/apps\/([\w]+)$/);
  if (md && m === 'DELETE') {
    if (!isAdmin(req)) return json(res, 403, { error: 'Только хозяин может удалять' });
    const i = db.apps.findIndex(a => a.id === md[1]);
    if (i < 0) return json(res, 404, { error: 'Нет такого приложения' });
    db.apps.splice(i, 1);
    save();
    broadcast({ type: 'app-delete', id: md[1] });
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: 'Нет такого метода' });
}

/* ---------------- запуск ---------------- */

load();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (url.pathname.startsWith('/api/')) {
    const t0 = Date.now();
    res.on('finish', () => console.log(req.method, url.pathname, res.statusCode, (Date.now() - t0) + 'ms'));
    try {
      await api(req, res, url);
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: e.message });
    }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Только GET' });
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, HOST, () => {
  console.log('Плеяда: http://localhost:' + PORT + '  (данные: ' + DB_FILE + ')');
});
