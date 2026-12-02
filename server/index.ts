import { createServer, type IncomingMessage } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { Room, type Player } from './room.ts';
import { roomCode } from './util.ts';

const PORT = Number(process.env.PORT || 3001);
const DIST = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist');

/* ---------------- abuse limits ---------------- */
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 1000);
const MAX_CONNS_PER_IP = Number(process.env.MAX_CONNS_PER_IP || 40);
const JOIN_FAILS_PER_MIN = 15; // per IP — makes brute-forcing room codes impractical
/** Rooms one IP may create per minute — stops a single client exhausting the room cap. */
const createsPerMin = () => Number(process.env.CREATES_PER_MIN || 8);
/** Extra allowed browser origins (comma-separated), e.g. a separately hosted client. */
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);

const rooms = new Map<string, Room>();
const byToken = new Map<string, { room: Room; player: Player }>();
const connsPerIp = new Map<string, number>();
const joinFails = new Map<string, { n: number; since: number }>();
const creates = new Map<string, { n: number; since: number }>();
/** Sliding one-minute counter per IP. Returns false once the limit is reached. */
function allowCreate(ip: string): boolean {
  const now = Date.now();
  const f = creates.get(ip);
  if (!f || now - f.since > 60000) {
    creates.set(ip, { n: 1, since: now });
    return true;
  }
  if (f.n >= createsPerMin()) return false;
  f.n++;
  return true;
}

function newRoom(): Room | null {
  if (rooms.size >= MAX_ROOMS) return null;
  let code = roomCode();
  while (rooms.has(code)) code = roomCode();
  const room = new Room(
    code,
    (c) => {
      const r = rooms.get(c);
      if (r) for (const p of r.players.values()) byToken.delete(p.token);
      rooms.delete(c);
    },
    (tok) => byToken.delete(tok), // seat removed / token rotated: the old token must stop working
  );
  rooms.set(code, room);
  return room;
}

/**
 * Client address used for per-IP limits.
 * Behind a hosting proxy (Render, etc.) every socket comes from the proxy, so with TRUST_PROXY=1 we read
 * X-Forwarded-For — taking the RIGHTMOST entry, the one the proxy itself appended. Earlier entries are
 * supplied by the client and could be forged to dodge the limits.
 */
function ipOf(req: IncomingMessage): string {
  if (process.env.TRUST_PROXY === '1') {
    const xff = req.headers['x-forwarded-for'];
    const chain = (Array.isArray(xff) ? xff.join(',') : xff || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (chain.length) return chain[chain.length - 1];
  }
  return req.socket.remoteAddress || 'unknown';
}

/* ---------------- static file server (production build) ---------------- */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'", // CSP3: 'self' also covers ws:/wss: to this same host — nowhere else
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
};

const http = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://x');
      // Search engines: allow indexing and point them at the (single-page) sitemap for whatever domain we're served on.
    if (url.pathname === '/robots.txt' || url.pathname === '/sitemap.xml') {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
      const origin = `${req.headers['x-forwarded-proto'] === 'https' || process.env.TRUST_PROXY === '1' ? 'https' : 'http'}://${host.replace(/[^\w.:-]/g, '')}`;
      const body =
        url.pathname === '/robots.txt'
          ? `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`
          : `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url></urlset>\n`;
      res.writeHead(200, { 'content-type': url.pathname.endsWith('.xml') ? 'application/xml' : 'text/plain', ...SECURITY_HEADERS });
      res.end(body);
      return;
    }
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json', ...SECURITY_HEADERS });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, SECURITY_HEADERS).end('Bad request');
      return;
    }
    let file = normalize(join(DIST, decoded));
    // Must stay strictly inside dist/ (a bare startsWith(DIST) would also allow sibling folders like dist-x/).
    if (file !== DIST && !file.startsWith(DIST + sep)) {
      res.writeHead(403, SECURITY_HEADERS).end();
      return;
    }
    const s = await stat(file).catch(() => null);
    if (!s || s.isDirectory()) file = join(DIST, 'index.html');
    const body = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    res.end(body);
  } catch {
    if (!res.headersSent) res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS });
    res.end('Client not built. Run "npm run build" (or use "npm run dev" during development).');
  }
});

/* ---------------- realtime ---------------- */

/** Browsers always send Origin; refuse pages hosted on other sites (defence in depth). */
function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients (tests, bots) — they can't ride on a victim's session anyway
  if (EXTRA_ORIGINS.includes(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

const wss = new WebSocketServer({
  server: http,
  path: '/ws',
  maxPayload: 4096,
  verifyClient: ({ req }, cb) => {
    if (!originAllowed(req)) return cb(false, 403, 'Origin not allowed');
    if ((connsPerIp.get(ipOf(req)) ?? 0) >= MAX_CONNS_PER_IP) return cb(false, 429, 'Too many connections');
    cb(true);
  },
});

wss.on('error', (e) => console.error('websocket server error:', e));
http.on('clientError', (_e, socket) => socket.destroy());

interface Conn {
  ws: WebSocket;
  ip: string;
  room: Room | null;
  player: Player | null;
  alive: boolean;
  bucket: number;
}

const send = (ws: WebSocket, msg: ServerMsg) => {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
};

const allConns = new Set<Conn>();

function joinThrottled(ip: string): boolean {
  const now = Date.now();
  const f = joinFails.get(ip);
  if (!f || now - f.since > 60000) return false;
  return f.n >= JOIN_FAILS_PER_MIN;
}
function noteJoinFail(ip: string) {
  const now = Date.now();
  const f = joinFails.get(ip);
  if (!f || now - f.since > 60000) joinFails.set(ip, { n: 1, since: now });
  else f.n++;
}

wss.on('connection', (ws, req) => {
  const ip = ipOf(req);
  connsPerIp.set(ip, (connsPerIp.get(ip) ?? 0) + 1);
  const c: Conn = { ws, ip, room: null, player: null, alive: true, bucket: 20 };
  allConns.add(c);
  ws.on('pong', () => (c.alive = true));
  // Protocol errors (oversized frame, bad UTF-8, invalid opcode…) are emitted as 'error' events.
  // Without a listener Node treats them as fatal and the WHOLE server crashes — one client could kill every game.
  ws.on('error', () => ws.terminate());

  const bind = (room: Room, player: Player) => {
    c.room = room;
    c.player = player;
    byToken.set(player.token, { room, player });
    send(ws, { t: 'welcome', token: player.token });
    room.queue();
  };

  const handleMessage = (raw: unknown) => {
    // token-bucket rate limit: ~20 msgs burst, refills 10/s
    if (c.bucket <= 0) return;
    c.bucket--;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw));
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof (msg as { t?: unknown }).t !== 'string') return;
    } catch {
      return;
    }
    const fail = (message: string) => send(ws, { t: 'error', message });

    switch (msg.t) {
      case 'ping':
        return send(ws, { t: 'pong', now: Date.now() });
      case 'hello': {
        if (c.player) return fail('Already in a room');
        const found = typeof msg.token === 'string' ? byToken.get(msg.token) : undefined;
        if (found && rooms.has(found.room.code) && found.room.players.get(found.player.id) === found.player && found.player.token === msg.token) {
          found.room.attach(found.player, ws);
          bind(found.room, found.player);
        } else {
          send(ws, { t: 'left' });
        }
        return;
      }
      case 'create': {
        if (c.player) return fail('Leave your current room first');
        if (!allowCreate(c.ip)) return fail('Too many rooms created — wait a minute and try again');
        const room = newRoom();
        if (!room) return fail('The server is full right now — try again later');
        const p = room.addPlayer(msg.name, ws);
        if (typeof p === 'string') {
          rooms.delete(room.code);
          return fail(p);
        }
        return bind(room, p);
      }
      case 'join': {
        if (c.player) return fail('Leave your current room first');
        if (joinThrottled(c.ip)) return fail('Too many failed attempts — wait a minute and try again');
        const code = String(typeof msg.code === 'string' ? msg.code : '').toUpperCase().trim();
        const room = /^[A-Z]{4}$/.test(code) ? rooms.get(code) : undefined;
        if (!room) {
          noteJoinFail(c.ip);
          return fail('No room with that code');
        }
        const p = room.addPlayer(msg.name, ws, msg.pin);
        if (typeof p === 'string') {
          if (p.includes('PIN')) noteJoinFail(c.ip);
          return fail(p);
        }
        return bind(room, p);
      }
      case 'leave': {
        if (c.room && c.player) {
          byToken.delete(c.player.token);
          if (c.room.phase === 'lobby') c.room.removePlayer(c.player.id);
          else c.room.detach(c.player, ws);
        }
        c.room = null;
        c.player = null;
        return send(ws, { t: 'left' });
      }
      default: {
        if (!c.room || !c.player) return fail('Not in a room');
        if (c.player.socket !== ws) return fail('Session moved to another tab');
        const err = c.room.handle(c.player, msg);
        if (err) fail(err);
      }
    }
  };

  ws.on('message', (raw) => {
    // Never let one malformed or malicious message take the whole server down.
    try {
      handleMessage(raw);
    } catch (e) {
      console.error('message handler error:', e);
      send(ws, { t: 'error', message: 'Invalid request' });
    }
  });

  ws.on('close', () => {
    allConns.delete(c);
    const n = (connsPerIp.get(ip) ?? 1) - 1;
    if (n <= 0) connsPerIp.delete(ip);
    else connsPerIp.set(ip, n);
    if (c.room && c.player) c.room.detach(c.player, ws);
  });
});

// Rate-limit refill (10 msgs/s, burst 20) + expire join-failure windows.
setInterval(() => {
  for (const c of allConns) c.bucket = Math.min(20, c.bucket + 10);
  const now = Date.now();
  for (const [ip, f] of joinFails) if (now - f.since > 60000) joinFails.delete(ip);
  for (const [ip, f] of creates) if (now - f.since > 60000) creates.delete(ip);
}, 1000);
// Heartbeat: terminate sockets of phones that silently dropped off.
setInterval(() => {
  for (const c of allConns) {
    if (!c.alive) {
      c.ws.terminate();
      continue;
    }
    c.alive = false;
    try {
      c.ws.ping();
    } catch {
      /* ignore */
    }
  }
}, 15000);

// Game clock — each room is isolated so a bug in one game can't stop the others.
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    try {
      room.tick(now);
    } catch (e) {
      console.error(`room ${room.code} tick error:`, e);
    }
  }
}, 200);

process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e));

http.listen(PORT, '0.0.0.0', () => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i!.address}:${PORT}`);
  console.log(`\n  PROJECT: DECEPTION server listening on http://localhost:${PORT}`);
  if (lan.length) console.log(`  On your Wi-Fi, friends can open: ${lan.join('  ')}`);
  console.log('');
});
