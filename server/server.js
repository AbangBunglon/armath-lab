'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 3080);
const DATA_DIR = path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DB_PATH = path.join(DATA_DIR, 'armath.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

/* =========================================================================
   1. SQLITE DATABASE INITIALIZATION (WAL MODE)
   ========================================================================= */
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    class_name TEXT NOT NULL DEFAULT 'VIII-A',
    role TEXT NOT NULL CHECK(role IN ('student', 'teacher')) DEFAULT 'student',
    password_hash TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    hearts INTEGER NOT NULL DEFAULT 5,
    streak INTEGER NOT NULL DEFAULT 1,
    explored_markers TEXT NOT NULL DEFAULT '[]',
    missions TEXT NOT NULL DEFAULT '{"ar":false,"zero":false,"quiz":false}',
    quizzes_completed INTEGER NOT NULL DEFAULT 0,
    best_quiz_score INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS classrooms (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    active_state TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS classroom_members (
    room_code TEXT NOT NULL REFERENCES classrooms(code) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (room_code, user_id)
  );

  CREATE TABLE IF NOT EXISTS quiz_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_code TEXT,
    category TEXT NOT NULL,
    score INTEGER NOT NULL,
    total INTEGER NOT NULL,
    accuracy INTEGER NOT NULL,
    earned_xp INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

/* =========================================================================
   2. PASSWORD HASHING & HELPERS
   ========================================================================= */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function parseJsonSafe(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function serializeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    className: row.class_name,
    role: row.role,
    xp: row.xp,
    hearts: row.hearts,
    streak: row.streak,
    exploredMarkers: parseJsonSafe(row.explored_markers, []),
    missions: parseJsonSafe(row.missions, { ar: false, zero: false, quiz: false }),
    quizzesCompleted: row.quizzes_completed,
    bestQuizScore: row.best_quiz_score,
    updatedAt: row.updated_at
  };
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

// Seed default classroom MAT8A2 if database is fresh
const userCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get();
if (userCountRow.cnt === 0) {
  const teacherHash = hashPassword('guru1234');
  const res = db.prepare(
    'INSERT INTO users (username, display_name, class_name, role, password_hash, xp, streak) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run('guru', 'Guru Matematika', 'SMPN 1 Suwawa Selatan', 'teacher', teacherHash, 1000, 10);
  const teacherId = Number(res.lastInsertRowid);
  db.prepare(
    'INSERT INTO classrooms (code, name, teacher_id, active_state) VALUES (?, ?, ?, ?)'
  ).run('MAT8A2', 'Matematika VIII-A', teacherId, JSON.stringify({
    marker: 'MK-GEO-06',
    arMode: 'markerless',
    renderMode: 'transparent',
    showUnsur: true,
    netPct: 0,
    dimVal: 3,
    label: 'Kerucut • Sorot Garis Pelukis (s)',
    updatedAt: new Date().toISOString()
  }));
  db.prepare('INSERT OR IGNORE INTO classroom_members (room_code, user_id) VALUES (?, ?)').run('MAT8A2', teacherId);
}

/* =========================================================================
   3. HTTP & CORS UTILITIES
   ========================================================================= */
function setCorsHeaders(req, res) {
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(req, res, statusCode, payload) {
  setCorsHeaders(req, res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 65536) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthUser(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+([a-f0-9]{32,128})$/i);
  if (!match) return null;
  const token = match[1];
  const row = db.prepare(`
    SELECT u.* FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);
  return row ? { token, user: row } : null;
}

/* =========================================================================
   4. REAL-TIME ROOM PRESENCE & BROADCAST ENGINE
   ========================================================================= */
const roomSockets = new Map(); // roomCode -> Set<ws>

function getOnlineUserIds(roomCode) {
  const set = roomSockets.get(roomCode);
  if (!set) return [];
  const ids = new Set();
  for (const client of set) {
    if (client.readyState === 1 && client.userId) ids.add(client.userId);
  }
  return [...ids];
}

function getRoomSnapshot(roomCode) {
  const room = db.prepare(`
    SELECT c.code, c.name, c.teacher_id, c.active_state, c.created_at,
           u.display_name AS teacher_name
    FROM classrooms c
    JOIN users u ON u.id = c.teacher_id
    WHERE c.code = ?
  `).get(roomCode);
  if (!room) return null;

  const onlineIds = new Set(getOnlineUserIds(roomCode));
  const members = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.class_name, u.role, u.xp,
           u.explored_markers, u.quizzes_completed, u.best_quiz_score
    FROM classroom_members cm
    JOIN users u ON u.id = cm.user_id
    WHERE cm.room_code = ?
    ORDER BY u.role DESC, u.xp DESC, u.display_name ASC
  `).all(roomCode).map(m => ({
    id: m.id,
    username: m.username,
    displayName: m.display_name,
    className: m.class_name,
    role: m.role,
    xp: m.xp,
    exploredCount: parseJsonSafe(m.explored_markers, []).length,
    quizzesCompleted: m.quizzes_completed,
    bestQuizScore: m.best_quiz_score,
    online: onlineIds.has(m.id)
  }));

  return {
    code: room.code,
    name: room.name,
    teacherId: room.teacher_id,
    teacherName: room.teacher_name,
    activeState: parseJsonSafe(room.active_state, {}),
    onlineCount: onlineIds.size,
    memberCount: members.length,
    members
  };
}

function broadcastToRoom(roomCode, messageObj) {
  const set = roomSockets.get(roomCode);
  if (!set || set.size === 0) return;
  const text = JSON.stringify(messageObj);
  for (const client of set) {
    if (client.readyState === 1) {
      try { client.send(text); } catch {}
    }
  }
}

/* =========================================================================
   5. STATIC FILE SERVING (OPTIONAL MIRROR OF ARMATH LAB ON STB)
   ========================================================================= */
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function tryServeStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, rel);
  if (!fullPath.startsWith(PUBLIC_DIR)) return false;
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) return false;
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

/* =========================================================================
   6. HTTP API ROUTER
   ========================================================================= */
const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(req, res);
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  try {
    // Health endpoint
    if (req.method === 'GET' && pathname === '/api/health') {
      const usersCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
      const roomsCount = db.prepare('SELECT COUNT(*) AS c FROM classrooms').get().c;
      let onlineClients = 0;
      for (const s of roomSockets.values()) onlineClients += s.size;
      return sendJson(req, res, 200, {
        ok: true,
        server: 'ARMath Lab STB Armbian',
        users: usersCount,
        rooms: roomsCount,
        onlineClients,
        uptimeSec: Math.floor(process.uptime())
      });
    }

    // Auth: Register
    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      const displayName = String(body.displayName || '').trim() || username;
      const className = String(body.className || 'VIII-A').trim().slice(0, 32) || 'VIII-A';
      const role = body.role === 'teacher' ? 'teacher' : 'student';

      if (!/^[a-z0-9_.-]{3,24}$/.test(username)) {
        return sendJson(req, res, 400, { error: 'Username harus 3–24 karakter (huruf kecil, angka, titik, atau garis bawah).' });
      }
      if (password.length < 4 || password.length > 64) {
        return sendJson(req, res, 400, { error: 'Kata sandi minimal 4 karakter.' });
      }

      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        return sendJson(req, res, 409, { error: 'Username sudah dipakai. Pilih username lain atau masuk ke akun Anda.' });
      }

      const pwHash = hashPassword(password);
      const xp = Math.max(0, Math.min(100000, Number(body.xp) || 0));
      const explored = Array.isArray(body.exploredMarkers) ? JSON.stringify(body.exploredMarkers.slice(0, 20)) : '[]';
      const ins = db.prepare(
        'INSERT INTO users (username, display_name, class_name, role, password_hash, xp, explored_markers) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(username, displayName.slice(0, 48), className, role, pwHash, xp, explored);

      const userId = Number(ins.lastInsertRowid);
      const token = crypto.randomBytes(32).toString('hex');
      db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, userId);
      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      return sendJson(req, res, 201, { token, user: serializeUser(userRow) });
    }

    // Auth: Login
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');

      const userRow = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        return sendJson(req, res, 401, { error: 'Username atau kata sandi salah.' });
      }

      const token = crypto.randomBytes(32).toString('hex');
      db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, userRow.id);
      return sendJson(req, res, 200, { token, user: serializeUser(userRow) });
    }

    // Auth: Logout
    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const auth = getAuthUser(req);
      if (auth) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(auth.token);
      }
      return sendJson(req, res, 200, { ok: true });
    }

    // Protected User Profile
    if (req.method === 'GET' && pathname === '/api/me') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(req, res, 401, { error: 'Silakan masuk akun terlebih dahulu.' });
      const rooms = db.prepare(`
        SELECT c.code, c.name, c.teacher_id, u.display_name AS teacher_name
        FROM classroom_members cm
        JOIN classrooms c ON c.code = cm.room_code
        JOIN users u ON u.id = c.teacher_id
        WHERE cm.user_id = ?
        ORDER BY cm.joined_at DESC
      `).all(auth.user.id);
      return sendJson(req, res, 200, { user: serializeUser(auth.user), rooms });
    }

    // Save User Progress
    if (req.method === 'PUT' && pathname === '/api/me/progress') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(req, res, 401, { error: 'Unauthorized' });
      const body = await readJsonBody(req);

      const xp = Math.max(auth.user.xp, Math.min(1000000, Number(body.xp ?? auth.user.xp)));
      const hearts = Math.max(1, Math.min(5, Number(body.hearts ?? auth.user.hearts)));
      const streak = Math.max(1, Math.min(3650, Number(body.streak ?? auth.user.streak)));
      const quizzesCompleted = Math.max(auth.user.quizzes_completed, Number(body.quizzesCompleted ?? auth.user.quizzes_completed));

      // Merge explored markers so progress from multiple devices never overwrites/loses cards
      const existingExplored = parseJsonSafe(auth.user.explored_markers, []);
      const incomingExplored = Array.isArray(body.exploredMarkers) ? body.exploredMarkers : [];
      const mergedExplored = [...new Set([...existingExplored, ...incomingExplored])].slice(0, 20);

      const existingMissions = parseJsonSafe(auth.user.missions, { ar: false, zero: false, quiz: false });
      const incomingMissions = body.missions && typeof body.missions === 'object' ? body.missions : {};
      const mergedMissions = {
        ar: Boolean(existingMissions.ar || incomingMissions.ar),
        zero: Boolean(existingMissions.zero || incomingMissions.zero),
        quiz: Boolean(existingMissions.quiz || incomingMissions.quiz)
      };

      db.prepare(`
        UPDATE users
        SET xp = ?, hearts = ?, streak = ?, explored_markers = ?, missions = ?,
            quizzes_completed = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(xp, hearts, streak, JSON.stringify(mergedExplored), JSON.stringify(mergedMissions), quizzesCompleted, auth.user.id);

      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(auth.user.id);

      // Notify any active rooms this user belongs to
      const userRooms = db.prepare('SELECT room_code FROM classroom_members WHERE user_id = ?').all(auth.user.id);
      for (const r of userRooms) {
        const snap = getRoomSnapshot(r.room_code);
        if (snap) broadcastToRoom(r.room_code, { type: 'ROOM_UPDATE', room: snap });
      }

      return sendJson(req, res, 200, { user: serializeUser(updated) });
    }

    // Record Quiz Attempt
    if (req.method === 'POST' && pathname === '/api/quiz/attempt') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(req, res, 401, { error: 'Unauthorized' });
      const body = await readJsonBody(req);
      const category = String(body.category || 'ALL').slice(0, 24);
      const score = Math.max(0, Number(body.score) || 0);
      const total = Math.max(1, Number(body.total) || 1);
      const accuracy = Math.max(0, Math.min(100, Math.round((score / total) * 100)));
      const earnedXP = Math.max(0, Number(body.earnedXP) || 0);
      const roomCode = body.roomCode ? String(body.roomCode).trim().toUpperCase() : null;

      db.prepare(`
        INSERT INTO quiz_attempts (user_id, room_code, category, score, total, accuracy, earned_xp)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(auth.user.id, roomCode, category, score, total, accuracy, earnedXP);

      const bestScore = Math.max(auth.user.best_quiz_score || 0, accuracy);
      db.prepare(`
        UPDATE users
        SET best_quiz_score = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(bestScore, auth.user.id);

      const userRooms = db.prepare('SELECT room_code FROM classroom_members WHERE user_id = ?').all(auth.user.id);
      for (const r of userRooms) {
        const snap = getRoomSnapshot(r.room_code);
        if (snap) broadcastToRoom(r.room_code, { type: 'ROOM_UPDATE', room: snap });
      }

      return sendJson(req, res, 201, { ok: true, accuracy, bestQuizScore: bestScore });
    }

    // Create Classroom (Teacher only)
    if (req.method === 'POST' && pathname === '/api/rooms') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(req, res, 401, { error: 'Silakan masuk akun terlebih dahulu.' });
      if (auth.user.role !== 'teacher') {
        return sendJson(req, res, 403, { error: 'Hanya akun Guru yang dapat membuat ruang kelas baru.' });
      }
      const body = await readJsonBody(req);
      const name = String(body.name || 'Kelas Matematika VIII').trim().slice(0, 48) || 'Kelas Matematika VIII';
      let code = body.code ? String(body.code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : '';
      if (code.length < 4) {
        do { code = generateRoomCode(); } while (db.prepare('SELECT code FROM classrooms WHERE code = ?').get(code));
      } else {
        const exists = db.prepare('SELECT code FROM classrooms WHERE code = ?').get(code);
        if (exists) return sendJson(req, res, 409, { error: `Kode kelas ${code} sudah digunakan.` });
      }

      db.prepare('INSERT INTO classrooms (code, name, teacher_id, active_state) VALUES (?, ?, ?, ?)').run(code, name, auth.user.id, '{}');
      db.prepare('INSERT OR IGNORE INTO classroom_members (room_code, user_id) VALUES (?, ?)').run(code, auth.user.id);

      return sendJson(req, res, 201, { room: getRoomSnapshot(code) });
    }

    // Join Classroom
    if (req.method === 'POST' && pathname === '/api/rooms/join') {
      const auth = getAuthUser(req);
      if (!auth) return sendJson(req, res, 401, { error: 'Silakan masuk atau daftar akun terlebih dahulu untuk bergabung ke kelas online.' });
      const body = await readJsonBody(req);
      const code = String(body.code || '').trim().toUpperCase();
      const room = db.prepare('SELECT code FROM classrooms WHERE code = ?').get(code);
      if (!room) {
        return sendJson(req, res, 404, { error: `Kode kelas "${code}" tidak ditemukan. Periksa kembali kode dari Guru.` });
      }
      db.prepare('INSERT OR IGNORE INTO classroom_members (room_code, user_id) VALUES (?, ?)').run(code, auth.user.id);
      const snap = getRoomSnapshot(code);
      broadcastToRoom(code, { type: 'ROOM_UPDATE', room: snap });
      return sendJson(req, res, 200, { room: snap });
    }

    // Room details & Broadcast
    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,8})(\/broadcast)?$/i);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const isBroadcast = Boolean(roomMatch[2]);

      if (req.method === 'GET' && !isBroadcast) {
        const snap = getRoomSnapshot(code);
        if (!snap) return sendJson(req, res, 404, { error: 'Kelas tidak ditemukan.' });
        return sendJson(req, res, 200, { room: snap });
      }

      if (req.method === 'POST' && isBroadcast) {
        const auth = getAuthUser(req);
        if (!auth) return sendJson(req, res, 401, { error: 'Unauthorized' });
        const room = db.prepare('SELECT * FROM classrooms WHERE code = ?').get(code);
        if (!room) return sendJson(req, res, 404, { error: 'Kelas tidak ditemukan.' });
        if (auth.user.role !== 'teacher' && room.teacher_id !== auth.user.id) {
          return sendJson(req, res, 403, { error: 'Hanya Guru yang dapat menyiarkan kontrol 3D ke kelas.' });
        }
        const body = await readJsonBody(req);
        const statePayload = {
          marker: String(body.marker || 'MK-GEO-01'),
          arMode: body.arMode === 'marker' ? 'marker' : 'markerless',
          renderMode: ['solid', 'transparent', 'wireframe'].includes(body.renderMode) ? body.renderMode : 'solid',
          showUnsur: Boolean(body.showUnsur),
          netPct: Math.max(0, Math.min(100, Number(body.netPct) || 0)),
          dimVal: Math.max(2, Math.min(7, Number(body.dimVal) || 3)),
          alg2Mode: body.alg2Mode === 'factor' ? 'factor' : 'tiles',
          factorPresetIdx: Number(body.factorPresetIdx) || 0,
          factorX: Math.max(2, Math.min(5, Number(body.factorX) || 3)),
          factorSplitPct: Math.max(0, Math.min(100, Number(body.factorSplitPct) || 25)),
          plsvPresetIdx: Number(body.plsvPresetIdx) || 0,
          plsvStep: Math.max(0, Math.min(2, Number(body.plsvStep) || 0)),
          plsvTestX: Math.max(1, Math.min(9, Number(body.plsvTestX) || 4)),
          label: String(body.label || body.marker || 'Proyeksi 3D Guru').slice(0, 80),
          teacherName: auth.user.display_name,
          updatedAt: new Date().toISOString()
        };

        db.prepare('UPDATE classrooms SET active_state = ? WHERE code = ?').run(JSON.stringify(statePayload), code);
        broadcastToRoom(code, { type: 'AR_SYNC', state: statePayload });
        const snap = getRoomSnapshot(code);
        return sendJson(req, res, 200, { ok: true, state: statePayload, room: snap });
      }
    }

    // Serve static ARMath Lab web files if present in /public
    if (req.method === 'GET' && tryServeStatic(req, res, pathname)) {
      return;
    }

    return sendJson(req, res, 404, { error: 'Endpoint tidak ditemukan.' });
  } catch (err) {
    if (err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(req, res, 413, { error: 'Ukuran data terlalu besar.' });
    }
    if (err.message === 'INVALID_JSON') {
      return sendJson(req, res, 400, { error: 'Format JSON tidak valid.' });
    }
    console.error('Server error:', err);
    return sendJson(req, res, 500, { error: 'Terjadi kesalahan internal pada server.' });
  }
});

/* =========================================================================
   7. WEBSOCKET SERVER (/ws)
   ========================================================================= */
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (parsedUrl.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const token = parsedUrl.searchParams.get('token') || '';
  const roomCode = String(parsedUrl.searchParams.get('room') || '').trim().toUpperCase();

  const userRow = db.prepare(`
    SELECT u.* FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);

  const roomRow = roomCode ? db.prepare('SELECT code FROM classrooms WHERE code = ?').get(roomCode) : null;
  if (!userRow || !roomRow) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.userId = userRow.id;
    ws.userRole = userRow.role;
    ws.displayName = userRow.display_name;
    ws.roomCode = roomCode;
    ws.isAlive = true;

    db.prepare('INSERT OR IGNORE INTO classroom_members (room_code, user_id) VALUES (?, ?)').run(roomCode, userRow.id);

    if (!roomSockets.has(roomCode)) roomSockets.set(roomCode, new Set());
    roomSockets.get(roomCode).add(ws);

    const snap = getRoomSnapshot(roomCode);
    ws.send(JSON.stringify({ type: 'ROOM_SNAPSHOT', room: snap }));
    broadcastToRoom(roomCode, { type: 'ROOM_UPDATE', room: snap });

    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg.type === 'PING') {
          ws.send(JSON.stringify({ type: 'PONG' }));
        }
      } catch {}
    });

    ws.on('close', () => {
      const set = roomSockets.get(roomCode);
      if (set) {
        set.delete(ws);
        if (set.size === 0) roomSockets.delete(roomCode);
      }
      const nextSnap = getRoomSnapshot(roomCode);
      if (nextSnap) broadcastToRoom(roomCode, { type: 'ROOM_UPDATE', room: nextSnap });
    });
  });
});

// Clean up broken connections every 30s
const heartbeatTimer = setInterval(() => {
  for (const set of roomSockets.values()) {
    for (const ws of set) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
  }
}, 30000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ARMath Lab Server listening on http://0.0.0.0:${PORT} (DB: ${DB_PATH})`);
});

process.on('SIGTERM', () => {
  clearInterval(heartbeatTimer);
  server.close(() => process.exit(0));
});
