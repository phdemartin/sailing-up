import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const FEEDBACK_FILE = process.env.FEEDBACK_FILE || path.join(process.cwd(), 'data', 'feedback.jsonl');
const STATS_FILE = path.join(path.dirname(FEEDBACK_FILE), 'stats.json');
const FEEDBACK_ADMIN_TOKEN = (process.env.FEEDBACK_ADMIN_TOKEN || '').trim();
const MAX_FEEDBACK_BYTES = 4096;
const FEEDBACK_RATE_WINDOW_MS = 15 * 60 * 1000;
const FEEDBACK_RATE_MAX = 3;
const feedbackRateMap = new Map();
const ACTIVE_SESSION_TTL_MS = 110_000;
const ALLOWED_MAPS = new Set(['kerrera', 'fastnet', 'stbarth', 'solent']);
const ALLOWED_BOATS = new Set(['tally-ho', 'jolie-brise', 'la-goleta', 'johanna-lucretia', 'la-belle-poule', 'tuiga', 'lady-anne', 'pen-duick', 'duyfken', 'hermione', 'victory']);
const VISITOR_MILESTONES = [1, 5, 15, 30, 50, 100, 250, 500];
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_ROOMS = 100;
const MAX_PER_ROOM = 12;
const MAX_PAYLOAD_BYTES = 32 * 1024;
const ROOM_EMPTY_GRACE_MS = 5 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 20_000;
const MAX_MISSED_PINGS = 4;
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const rooms = new Map();
let nextPeerSeq = 1;

function randomCode() {
  for (let attempt = 0; attempt < 32; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += ROOM_ALPHABET[crypto.randomInt(ROOM_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function normalizeCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendJson(client, obj) {
  if (!client || client.closed || client.socket.destroyed) return;
  try {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    client.socket.write(encodeWsFrame(0x1, buf));
  } catch {
    // Ignore socket write errors on closing sockets
  }
}

function sendPong(client, payload) {
  if (!client || client.closed || client.socket.destroyed) return;
  try {
    client.socket.write(encodeWsFrame(0xA, payload));
  } catch {
    // Ignore
  }
}

function broadcastRoom(room, obj, excludeId = null) {
  for (const [cid, peer] of room.clients.entries()) {
    if (cid !== excludeId) {
      sendJson(peer, obj);
    }
  }
}

function serializePeerSummary(c, room) {
  return {
    id: c.id,
    name: c.name,
    boatId: c.boatId,
    isHost: room.hostId === c.id,
    state: c.lastState,
    regattaProgress: c.regattaProgress ?? null,
  };
}

function cancelRoomCleanup(room) {
  if (room && room.emptyCleanupTimer) {
    clearTimeout(room.emptyCleanupTimer);
    room.emptyCleanupTimer = null;
  }
}

function leaveCurrentRoom(client, immediateDelete = false) {
  const code = client.roomCode;
  if (!code) return;
  client.roomCode = null;

  const room = rooms.get(code);
  if (!room) return;
  room.clients.delete(client.id);

  if (room.clients.size === 0) {
    cancelRoomCleanup(room);
    if (immediateDelete) {
      rooms.delete(code);
    } else {
      room.emptyCleanupTimer = setTimeout(() => {
        room.emptyCleanupTimer = null;
        if (room.clients.size === 0) {
          rooms.delete(code);
        }
      }, ROOM_EMPTY_GRACE_MS);
      room.emptyCleanupTimer.unref?.();
    }
    return;
  }

  if (room.hostId === client.id) {
    const [nextHostId] = room.clients.keys();
    room.hostId = nextHostId;
    broadcastRoom(room, { type: 'host_change', hostId: nextHostId });
  }

  broadcastRoom(room, {
    type: 'peer_left',
    id: client.id,
    hostId: room.hostId,
  });
}

function handleMessage(client, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;

  const cleanName = (val) =>
    String(val || 'Marin')
      .replace(/[<>]/g, '')
      .trim()
      .slice(0, 22) || 'Marin';

  const cleanBoatId = (val) =>
    ALLOWED_BOATS.has(val) ? val : 'tally-ho';

  const cleanSessionId = (val) => {
    if (typeof val !== 'string') return null;
    const s = val.trim().slice(0, 64);
    return s || null;
  };

  switch (msg.type) {
    case 'ping': {
      sendJson(client, { type: 'pong', t: msg.t ?? Date.now() });
      break;
    }

    case 'create': {
      leaveCurrentRoom(client, true);
      if (rooms.size >= MAX_ROOMS) {
        sendJson(client, { type: 'error', reason: 'server_full' });
        return;
      }
      const code = randomCode();
      client.sessionId = cleanSessionId(msg.sessionId);
      client.name = cleanName(msg.name);
      client.boatId = cleanBoatId(msg.boatId);
      client.lastState = msg.state ?? null;
      client.roomCode = code;

      const room = {
        code,
        hostId: client.id,
        originalHostSessionId: client.sessionId,
        env: msg.env ?? null,
        regatta: null,
        clients: new Map([[client.id, client]]),
        emptyCleanupTimer: null,
      };
      rooms.set(code, room);

      sendJson(client, {
        type: 'joined',
        code,
        selfId: client.id,
        hostId: room.hostId,
        isHost: true,
        env: room.env,
        regatta: room.regatta,
        peers: [],
      });
      break;
    }

    case 'join': {
      const code = normalizeCode(msg.code);
      const room = rooms.get(code);
      if (!room) {
        sendJson(client, { type: 'error', reason: 'room_not_found' });
        return;
      }
      cancelRoomCleanup(room);
      if (room.clients.size >= MAX_PER_ROOM) {
        sendJson(client, { type: 'error', reason: 'room_full' });
        return;
      }
      leaveCurrentRoom(client, true);

      client.sessionId = cleanSessionId(msg.sessionId);
      client.name = cleanName(msg.name);
      client.boatId = cleanBoatId(msg.boatId);
      client.lastState = msg.state ?? null;
      client.roomCode = code;

      const existingPeers = [];
      for (const peer of room.clients.values()) {
        existingPeers.push(serializePeerSummary(peer, room));
      }
      room.clients.set(client.id, client);

      sendJson(client, {
        type: 'joined',
        code,
        selfId: client.id,
        hostId: room.hostId,
        isHost: room.hostId === client.id,
        env: room.env,
        regatta: room.regatta ?? null,
        peers: existingPeers,
      });

      broadcastRoom(
        room,
        {
          type: 'peer_joined',
          peer: serializePeerSummary(client, room),
        },
        client.id
      );
      break;
    }

    case 'rejoin': {
      const code = normalizeCode(msg.code);
      if (code.length < 4) {
        sendJson(client, { type: 'error', reason: 'room_not_found' });
        return;
      }
      const sid = cleanSessionId(msg.sessionId);
      const wasHost = Boolean(msg.wasHost);
      leaveCurrentRoom(client, true);

      let room = rooms.get(code);
      if (!room) {
        if (rooms.size >= MAX_ROOMS) {
          sendJson(client, { type: 'error', reason: 'server_full' });
          return;
        }
        client.sessionId = sid;
        client.name = cleanName(msg.name);
        client.boatId = cleanBoatId(msg.boatId);
        client.lastState = msg.state ?? null;
        client.roomCode = code;

        room = {
          code,
          hostId: client.id,
          originalHostSessionId: wasHost ? sid : null,
          env: msg.env ?? null,
          regatta: null,
          clients: new Map([[client.id, client]]),
          emptyCleanupTimer: null,
        };
        rooms.set(code, room);

        sendJson(client, {
          type: 'joined',
          code,
          selfId: client.id,
          hostId: room.hostId,
          isHost: true,
          reconnected: true,
          env: room.env,
          regatta: room.regatta,
          peers: [],
        });
        break;
      }

      cancelRoomCleanup(room);
      if (sid) {
        for (const existing of Array.from(room.clients.values())) {
          if (existing.id !== client.id && existing.sessionId === sid) {
            leaveCurrentRoom(existing, false);
            existing.closed = true;
            allClients.delete(existing);
            if (!existing.socket.destroyed) existing.socket.destroy();
          }
        }
        cancelRoomCleanup(room);
      }

      if (room.clients.size >= MAX_PER_ROOM) {
        sendJson(client, { type: 'error', reason: 'room_full' });
        return;
      }

      client.sessionId = sid;
      client.name = cleanName(msg.name);
      client.boatId = cleanBoatId(msg.boatId);
      client.lastState = msg.state ?? null;
      client.roomCode = code;

      const prevHostId = room.hostId;
      const shouldRestoreHost =
        room.clients.size === 0 ||
        (wasHost &&
          sid !== null &&
          (room.originalHostSessionId === sid || room.originalHostSessionId === null));

      if (shouldRestoreHost) {
        room.hostId = client.id;
        if (wasHost && sid) room.originalHostSessionId = sid;
        if (msg.env && (!room.env || room.clients.size === 0)) {
          room.env = msg.env;
        }
      }

      const existingPeers = [];
      for (const peer of room.clients.values()) {
        existingPeers.push(serializePeerSummary(peer, room));
      }
      room.clients.set(client.id, client);

      if (shouldRestoreHost && prevHostId !== room.hostId && existingPeers.length > 0) {
        broadcastRoom(room, { type: 'host_change', hostId: room.hostId }, client.id);
      }

      sendJson(client, {
        type: 'joined',
        code,
        selfId: client.id,
        hostId: room.hostId,
        isHost: room.hostId === client.id,
        reconnected: true,
        env: room.env,
        regatta: room.regatta ?? null,
        peers: existingPeers,
      });

      broadcastRoom(
        room,
        {
          type: 'peer_joined',
          reconnected: true,
          peer: serializePeerSummary(client, room),
        },
        client.id
      );
      break;
    }

    case 'leave': {
      leaveCurrentRoom(client, true);
      sendJson(client, { type: 'left' });
      break;
    }

    case 'state': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || !msg.state || typeof msg.state !== 'object') return;
      client.lastState = msg.state;
      broadcastRoom(
        room,
        {
          type: 'peer_state',
          id: client.id,
          boatId: client.boatId,
          name: client.name,
          state: msg.state,
        },
        client.id
      );
      break;
    }

    case 'env': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.hostId !== client.id || !msg.env) return;
      room.env = msg.env;
      broadcastRoom(room, { type: 'env', env: msg.env }, client.id);
      break;
    }

    case 'regatta': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.hostId !== client.id) return;
      const nextRegatta = msg.regatta && typeof msg.regatta === 'object' ? msg.regatta : null;
      const prevRaceId = room.regatta?.raceId ?? null;
      const nextRaceId = nextRegatta?.raceId ?? null;
      room.regatta = nextRegatta;
      if (prevRaceId !== nextRaceId || !nextRegatta) {
        for (const c of room.clients.values()) {
          c.regattaProgress = null;
        }
      }
      broadcastRoom(room, { type: 'regatta', regatta: room.regatta }, client.id);
      break;
    }

    case 'regatta_progress': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      const prog = msg.progress && typeof msg.progress === 'object' ? msg.progress : null;
      client.regattaProgress = prog;
      broadcastRoom(
        room,
        {
          type: 'peer_regatta_progress',
          id: client.id,
          progress: prog,
        },
        client.id
      );
      break;
    }

    case 'boat': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (msg.boatId !== undefined) client.boatId = cleanBoatId(msg.boatId);
      if (msg.name !== undefined) client.name = cleanName(msg.name);
      if (!room) return;
      broadcastRoom(
        room,
        {
          type: 'peer_meta',
          id: client.id,
          name: client.name,
          boatId: client.boatId,
        },
        client.id
      );
      break;
    }

    case 'chat': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      const cleanText = String(msg.text || '')
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 140);
      if (!cleanText) return;
      broadcastRoom(room, {
        type: 'chat',
        id: client.id,
        name: client.name,
        boatId: client.boatId,
        text: cleanText,
      });
      break;
    }

    default:
      break;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(str) {
  return String(str || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isFeedbackRateLimited(ipKey) {
  const now = Date.now();
  const prev = feedbackRateMap.get(ipKey) || [];
  const recent = prev.filter((ts) => now - ts < FEEDBACK_RATE_WINDOW_MS);
  if (recent.length >= FEEDBACK_RATE_MAX) {
    feedbackRateMap.set(ipKey, recent);
    return true;
  }
  recent.push(now);
  feedbackRateMap.set(ipKey, recent);
  if (feedbackRateMap.size > 2000) {
    for (const [k, list] of feedbackRateMap.entries()) {
      const kept = list.filter((ts) => now - ts < FEEDBACK_RATE_WINDOW_MS);
      if (kept.length === 0) feedbackRateMap.delete(k);
      else feedbackRateMap.set(k, kept);
    }
  }
  return false;
}

function handleFeedbackPost(req, res) {
  let bytes = 0;
  const chunks = [];
  let aborted = false;

  req.on('data', (chunk) => {
    if (aborted) return;
    bytes += chunk.length;
    if (bytes > MAX_FEEDBACK_BYTES) {
      aborted = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'too_large' }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', () => {
    if (aborted) return;
    let data;
    try {
      data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'invalid_json' }));
      return;
    }

    if (!data || typeof data !== 'object') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'invalid_body' }));
      return;
    }

    // Silent honeypot drop for bots
    if (typeof data.website === 'string' && data.website.trim().length > 0) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    const message = String(data.message || '').trim().slice(0, 1200);
    if (message.length < 5) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'message_too_short' }));
      return;
    }

    const ip = getClientIp(req);
    const ipHash = crypto.createHash('sha256').update(ip).digest('hex').slice(0, 12);
    if (isFeedbackRateLimited(ipHash)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'rate_limited' }));
      return;
    }

    const allowedCategories = new Set(['suggestion', 'question', 'bug', 'other']);
    const rawCat = String(data.category || 'suggestion').toLowerCase();
    const category = allowedCategories.has(rawCat) ? rawCat : 'suggestion';
    const name = String(data.name || '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 60);
    const contact = String(data.contact || '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 100);
    const lang = data.lang === 'en' ? 'en' : data.lang === 'es' ? 'es' : 'fr';

    const entry = {
      id: crypto.randomBytes(6).toString('hex'),
      timestamp: new Date().toISOString(),
      category,
      name: name || 'Anonyme',
      contact,
      message,
      lang,
      ipHash,
    };

    try {
      fs.mkdirSync(path.dirname(FEEDBACK_FILE), { recursive: true });
      fs.appendFileSync(FEEDBACK_FILE, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
      console.log(`[feedback] ${entry.timestamp} (${category}) from ${entry.name}: ${message.slice(0, 80)}`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, id: entry.id }));
    } catch (err) {
      console.error('[feedback] Failed to save:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'storage_error' }));
    }
  });
}

function buildReplyLinks(it) {
  const email = String(it.contact || '').trim();
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) return null;
  const isEn = it.lang === 'en';
  const senderName = it.name && it.name !== 'Anonyme' ? it.name : '';
  const subject = isEn
    ? 'Re: Tally Ho Sailing Simulator — your message'
    : 'Re: Simulateur Tally Ho — votre message';
  const greeting = isEn
    ? (senderName ? `Hi ${senderName},` : 'Hello,')
    : (senderName ? `Bonjour ${senderName},` : 'Bonjour,');
  const intro = isEn
    ? 'Thank you for your message about the Tally Ho Sailing Simulator!'
    : 'Merci pour votre message au sujet du simulateur Tally Ho !';
  const quoteHeader = isEn ? 'Your message:' : 'Votre message :';
  const quoted = String(it.message || '')
    .slice(0, 600)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  const body = `${greeting}\n\n${intro}\n\n\n---\n${quoteHeader}\n${quoted}`;

  const mailtoUrl = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return { email, mailtoUrl, gmailUrl };
}

function handleFeedbackInboxGet(req, res, pathToken = null, forcedFormat = null) {
  if (!FEEDBACK_ADMIN_TOKEN) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const u = new URL(req.url || '/', 'http://localhost');
  const provided = pathToken !== null ? pathToken : (u.searchParams.get('token') || '');
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(FEEDBACK_ADMIN_TOKEN, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let items = [];
  try {
    if (fs.existsSync(FEEDBACK_FILE)) {
      const lines = fs.readFileSync(FEEDBACK_FILE, 'utf8').split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          items.push(JSON.parse(line));
        } catch {
          // Skip malformed lines
        }
      }
    }
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Read error');
    return;
  }

  items.reverse();
  const format = forcedFormat || u.searchParams.get('format') || (u.pathname.endsWith('.xml') ? 'rss' : 'html');
  if (format === 'json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ count: items.length, items }, null, 2));
    return;
  }

  if (format === 'rss') {
    const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const host = String(req.headers.host || 'localhost').replace(/[^\w.:-]/g, '');
    const siteLink = `${proto}://${host}/`;
    const lastBuild = items.length > 0 ? new Date(items[0].timestamp).toUTCString() : new Date().toUTCString();
    const rssItems = items
      .slice(0, 100)
      .map((it) => {
        const cat = String(it.category || 'suggestion').toUpperCase();
        const title = `[${cat}] ${it.name || 'Anonyme'}`;
        const pubDate = new Date(it.timestamp || Date.now()).toUTCString();
        const reply = buildReplyLinks(it);
        const msgHtml = escapeHtml(it.message || '').replace(/\n/g, '<br/>');
        const replyHtml = reply
          ? `<p style="margin-top:12px;"><strong>Répondre à ${escapeHtml(reply.email)} :</strong><br/><a href="${escapeHtml(reply.mailtoUrl)}">✉ Répondre par e-mail (client par défaut)</a> &nbsp;|&nbsp; <a href="${escapeHtml(reply.gmailUrl)}">✉ Ouvrir dans Gmail</a></p>`
          : `<p style="margin-top:12px;color:#666;"><em>Contact : ${escapeHtml(it.contact || 'non renseigné')}</em></p>`;
        const descHtml = `<p>${msgHtml}</p><hr/><p><strong>Catégorie :</strong> ${escapeHtml(cat)} &nbsp;|&nbsp; <strong>Langue :</strong> ${escapeHtml((it.lang || 'fr').toUpperCase())}</p>${replyHtml}`;
        const itemLink = reply ? `\n      <link>${escapeXml(reply.mailtoUrl)}</link>` : '';
        return `    <item>
      <title>${escapeXml(title)}</title>${itemLink}
      <guid isPermaLink="false">tallyho-feedback-${escapeXml(it.id || it.timestamp)}</guid>
      <pubDate>${escapeXml(pubDate)}</pubDate>
      <category>${escapeXml(cat)}</category>
      <description>${escapeXml(descHtml)}</description>
    </item>`;
      })
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Tally Ho Simulator — Messages &amp; Suggestions</title>
    <link>${escapeXml(siteLink)}</link>
    <description>Questions, bugs et suggestions envoyés au développeur (Philippe).</description>
    <language>fr</language>
    <lastBuildDate>${escapeXml(lastBuild)}</lastBuildDate>
${rssItems}
  </channel>
</rss>
`;
    res.writeHead(200, {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(xml);
    return;
  }

  const rowsHtml = items.length === 0
    ? '<p style="color:#9bb3c2">Aucun message pour le moment.</p>'
    : items
        .map((it) => {
          const reply = buildReplyLinks(it);
          const replyBtns = reply
            ? `<div style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap"><a href="${escapeHtml(reply.mailtoUrl)}" style="color:#ffd978;text-decoration:none;font-size:12px;font-weight:700;padding:4px 10px;border-radius:6px;border:1px solid #d9b56b66;background:#d9b56b22">✉ Répondre (${escapeHtml(reply.email)})</a><a href="${escapeHtml(reply.gmailUrl)}" target="_blank" rel="noopener noreferrer" style="color:#8ee2ff;text-decoration:none;font-size:12px;font-weight:700;padding:4px 10px;border-radius:6px;border:1px solid #5ec2e655;background:#5ec2e618">✉ Ouvrir dans Gmail ↗</a></div>`
            : '';
          return `<div style="background:#0f2232;border:1px solid #2b475c;border-radius:10px;padding:12px 14px;margin-bottom:10px">
            <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;color:#d9b56b;margin-bottom:6px">
              <strong>[${escapeHtml(it.category).toUpperCase()}] ${escapeHtml(it.name)}${it.contact ? ' · ' + escapeHtml(it.contact) : ''}</strong>
              <span style="color:#8ea3b0">${escapeHtml(it.timestamp)}</span>
            </div>
            <div style="white-space:pre-wrap;font-size:13.5px;line-height:1.45;color:#f2f6f8">${escapeHtml(it.message)}</div>${replyBtns}
          </div>`;
        })
        .join('');

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tally Ho · Messages</title></head><body style="margin:0;padding:24px;background:#07131d;color:#eef4f8;font-family:system-ui,sans-serif;max-width:780px;margin-inline:auto"><h2 style="color:#f4d28b;margin-top:0">Messages &amp; Suggestions · Tally Ho Simulator (${items.length})</h2>${rowsHtml}</body></html>`);
}

// --- Server Telemetry, Visitor Presence & Status RSS ---
const activeSessions = new Map(); // sid -> { lastSeen, mapId, boatId, lang, ipHash, quality, deviceType, device, countryCode, countryName }
const countedSids = new Set(); // sids counted into daily aggregates for current day
const ipCountryCache = new Map(); // ip -> { code, name, expiresAt } (memory-only, never persisted)
const ALLOWED_QUALITIES = new Set(['ld', 'med', 'hd']);
const ALLOWED_DEVICES = new Set(['desktop', 'mobile', 'tablet']);

function countryCodeToFlag(cc) {
  if (!cc || cc.length !== 2 || !/^[A-Z]{2}$/.test(cc)) return '🌐';
  return String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function isPrivateIp(ip) {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/, '');
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(clean)
  );
}

function resolveCountryForSession(req, ip, sidRaw) {
  // 1. Instant CDN/proxy country header if present
  const hdrCode = String(req.headers['cf-ipcountry'] || req.headers['x-country-code'] || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(hdrCode) && hdrCode !== 'XX' && hdrCode !== 'T1') {
    return { code: hdrCode, name: hdrCode };
  }
  const cleanIp = String(ip || '').replace(/^::ffff:/, '').trim();
  if (isPrivateIp(cleanIp)) return { code: 'LOCAL', name: 'Local' };

  const cached = ipCountryCache.get(cleanIp);
  if (cached && cached.expiresAt > Date.now()) {
    return { code: cached.code, name: cached.name };
  }
  if (!cached) {
    // Mark in-flight to avoid duplicate lookups for the same IP
    ipCountryCache.set(cleanIp, { code: '--', name: '…', expiresAt: Date.now() + 60_000 });
    if (ipCountryCache.size > 4000) {
      const firstKey = ipCountryCache.keys().next().value;
      if (firstKey) ipCountryCache.delete(firstKey);
    }
    fetch(`https://ipwho.is/${encodeURIComponent(cleanIp)}?fields=success,country_code,country`, {
      signal: AbortSignal.timeout(4000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && j.success && typeof j.country_code === 'string' && /^[A-Z]{2}$/i.test(j.country_code)) {
          const code = j.country_code.toUpperCase();
          const name = String(j.country || code).slice(0, 32);
          ipCountryCache.set(cleanIp, { code, name, expiresAt: Date.now() + 24 * 3600_000 });
          const sess = activeSessions.get(sidRaw);
          if (sess) {
            sess.countryCode = code;
            sess.countryName = name;
          }
          statsState.countriesToday[code] = (statsState.countriesToday[code] || 0) + 1;
          scheduleStatsSave();
        }
      })
      .catch(() => {});
  }
  return { code: '--', name: '—' };
}

const statsState = {
  todayKey: new Date().toISOString().slice(0, 10),
  todayIpHashes: [],
  totalVisitorsAllTime: 0,
  peakOnlineToday: 0,
  peakOnlineAllTime: 0,
  peakOnlineThisHour: 0,
  boatsToday: { 'tally-ho': 0, 'jolie-brise': 0, 'la-goleta': 0, 'johanna-lucretia': 0, 'la-belle-poule': 0, tuiga: 0, 'lady-anne': 0, 'pen-duick': 0, duyfken: 0, hermione: 0, victory: 0 },
  mapsToday: { solent: 0, fastnet: 0, stbarth: 0, kerrera: 0 },
  langsToday: { en: 0, fr: 0, es: 0 },
  devicesToday: { desktop: 0, mobile: 0, tablet: 0 },
  qualitiesToday: { ld: 0, med: 0, hd: 0 },
  countriesToday: {},
  hitMilestonesToday: [],
  snapshots: [],
};

function loadPersistedStats() {
  try {
    if (!fs.existsSync(STATS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    if (typeof raw.totalVisitorsAllTime === 'number') statsState.totalVisitorsAllTime = raw.totalVisitorsAllTime;
    if (typeof raw.peakOnlineAllTime === 'number') statsState.peakOnlineAllTime = raw.peakOnlineAllTime;
    if (Array.isArray(raw.snapshots)) statsState.snapshots = raw.snapshots.slice(-72);
    if (raw.todayKey === statsState.todayKey) {
      if (Array.isArray(raw.todayIpHashes)) statsState.todayIpHashes = raw.todayIpHashes.slice(-5000);
      if (typeof raw.peakOnlineToday === 'number') statsState.peakOnlineToday = raw.peakOnlineToday;
      if (raw.boatsToday && typeof raw.boatsToday === 'object') Object.assign(statsState.boatsToday, raw.boatsToday);
      if (raw.mapsToday && typeof raw.mapsToday === 'object') Object.assign(statsState.mapsToday, raw.mapsToday);
      if (raw.langsToday && typeof raw.langsToday === 'object') Object.assign(statsState.langsToday, raw.langsToday);
      if (raw.devicesToday && typeof raw.devicesToday === 'object') Object.assign(statsState.devicesToday, raw.devicesToday);
      if (raw.qualitiesToday && typeof raw.qualitiesToday === 'object') Object.assign(statsState.qualitiesToday, raw.qualitiesToday);
      if (raw.countriesToday && typeof raw.countriesToday === 'object') Object.assign(statsState.countriesToday, raw.countriesToday);
      if (Array.isArray(raw.hitMilestonesToday)) statsState.hitMilestonesToday = raw.hitMilestonesToday;
    }
  } catch {
    // Start fresh if stats file is missing or corrupt
  }
}

let statsSaveTimer = null;
function scheduleStatsSave() {
  if (statsSaveTimer) return;
  statsSaveTimer = setTimeout(() => {
    statsSaveTimer = null;
    try {
      fs.mkdirSync(path.dirname(STATS_FILE), { recursive: true });
      fs.writeFileSync(STATS_FILE, JSON.stringify(statsState), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Ignore write failures
    }
  }, 15_000);
}

function ensureStatsDayCurrent() {
  const key = new Date().toISOString().slice(0, 10);
  if (statsState.todayKey !== key) {
    statsState.todayKey = key;
    statsState.todayIpHashes = [];
    statsState.peakOnlineToday = 0;
    statsState.boatsToday = { 'tally-ho': 0, 'jolie-brise': 0, 'la-goleta': 0, 'johanna-lucretia': 0, 'la-belle-poule': 0, tuiga: 0, 'lady-anne': 0, 'pen-duick': 0, duyfken: 0, hermione: 0, victory: 0 };
    statsState.mapsToday = { solent: 0, fastnet: 0, stbarth: 0, kerrera: 0 };
    statsState.langsToday = { en: 0, fr: 0, es: 0 };
    statsState.devicesToday = { desktop: 0, mobile: 0, tablet: 0 };
    statsState.qualitiesToday = { ld: 0, med: 0, hd: 0 };
    statsState.countriesToday = {};
    statsState.hitMilestonesToday = [];
    countedSids.clear();
  }
}

function pruneActiveSessions() {
  const cutoff = Date.now() - ACTIVE_SESSION_TTL_MS;
  for (const [sid, info] of activeSessions.entries()) {
    if (info.lastSeen < cutoff) activeSessions.delete(sid);
  }
}

function countFeedbackMessages() {
  try {
    if (!fs.existsSync(FEEDBACK_FILE)) return 0;
    return fs.readFileSync(FEEDBACK_FILE, 'utf8').split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
}

function formatUptime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}j ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m} min`;
}

function collectLiveMetrics() {
  ensureStatsDayCurrent();
  pruneActiveSessions();
  let wsPlayers = 0;
  const activeRoomsList = [];
  for (const r of rooms.values()) {
    wsPlayers += r.clients.size;
    if (r.clients.size > 0) {
      activeRoomsList.push({
        code: r.code,
        players: r.clients.size,
        mapId: r.env?.mapId || 'stbarth',
      });
    }
  }
  const onlineNow = Math.max(activeSessions.size, wsPlayers);
  if (onlineNow > statsState.peakOnlineThisHour) statsState.peakOnlineThisHour = onlineNow;
  if (onlineNow > statsState.peakOnlineToday) statsState.peakOnlineToday = onlineNow;
  if (onlineNow > statsState.peakOnlineAllTime) statsState.peakOnlineAllTime = onlineNow;

  const totalMem = os.totalmem() || 1;
  const freeMem = os.freemem();
  const memUsedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
  const nodeRssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const [load1, load5] = os.loadavg();

  return {
    timestamp: new Date().toISOString(),
    onlineNow,
    soloPingSessions: activeSessions.size,
    wsPlayers,
    wsRooms: activeRoomsList.length,
    activeRoomsList,
    visitorsToday: statsState.todayIpHashes.length,
    totalVisitorsAllTime: statsState.totalVisitorsAllTime,
    peakOnlineToday: statsState.peakOnlineToday,
    peakOnlineAllTime: statsState.peakOnlineAllTime,
    peakOnlineThisHour: statsState.peakOnlineThisHour,
    boatsToday: { ...statsState.boatsToday },
    mapsToday: { ...statsState.mapsToday },
    langsToday: { ...statsState.langsToday },
    devicesToday: { ...statsState.devicesToday },
    qualitiesToday: { ...statsState.qualitiesToday },
    countriesToday: { ...statsState.countriesToday },
    feedbackCount: countFeedbackMessages(),
    uptimeSec: Math.round(process.uptime()),
    osUptimeSec: Math.round(os.uptime()),
    load1: Number(load1.toFixed(2)),
    load5: Number(load5.toFixed(2)),
    memUsedPct,
    nodeRssMb,
  };
}

function pushStatusSnapshot(reason, customId = null) {
  const m = collectLiveMetrics();
  const now = new Date();
  const id = customId || `${reason}-${now.toISOString().slice(0, 16).replace(/[:T]/g, '-')}`;
  if (statsState.snapshots.some((s) => s.id === id)) return;
  statsState.snapshots.push({
    id,
    reason,
    timestamp: m.timestamp,
    onlineNow: m.onlineNow,
    peakHour: m.peakOnlineThisHour,
    visitorsToday: m.visitorsToday,
    totalVisitorsAllTime: m.totalVisitorsAllTime,
    peakOnlineToday: m.peakOnlineToday,
    wsPlayers: m.wsPlayers,
    wsRooms: m.wsRooms,
    boatsToday: m.boatsToday,
    mapsToday: m.mapsToday,
    langsToday: m.langsToday,
    feedbackCount: m.feedbackCount,
    uptimeSec: m.uptimeSec,
    load1: m.load1,
    load5: m.load5,
    memUsedPct: m.memUsedPct,
    nodeRssMb: m.nodeRssMb,
  });
  if (statsState.snapshots.length > 72) {
    statsState.snapshots = statsState.snapshots.slice(-72);
  }
  scheduleStatsSave();
}

loadPersistedStats();
if (statsState.snapshots.length === 0) {
  pushStatusSnapshot('boot', `boot-${new Date().toISOString().slice(0, 13)}`);
}

// Hourly snapshot check: logs every active hour, or quiet heartbeat every 6h (00, 06, 12, 18 UTC)
let lastSnapshotHourKey = new Date().toISOString().slice(0, 13);
setInterval(() => {
  ensureStatsDayCurrent();
  pruneActiveSessions();
  const now = new Date();
  const hourKey = now.toISOString().slice(0, 13);
  if (hourKey !== lastSnapshotHourKey) {
    const hadActivity = statsState.peakOnlineThisHour > 0 || activeSessions.size > 0;
    const isHeartbeatHour = now.getUTCHours() % 6 === 0;
    if (hadActivity || isHeartbeatHour) {
      pushStatusSnapshot(hadActivity ? 'hourly' : 'heartbeat', `hr-${hourKey}`);
    }
    statsState.peakOnlineThisHour = activeSessions.size;
    lastSnapshotHourKey = hourKey;
    scheduleStatsSave();
  }
}, 60_000);

function handlePingPost(req, res) {
  let bytes = 0;
  const chunks = [];
  let aborted = false;
  req.on('data', (chunk) => {
    if (aborted) return;
    bytes += chunk.length;
    if (bytes > 1024) {
      aborted = true;
      res.writeHead(413);
      res.end();
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (aborted) return;
    ensureStatsDayCurrent();
    let data = {};
    try {
      data = JSON.parse(Buffer.concat(chunks).toString('utf8')) || {};
    } catch {
      data = {};
    }
    const ip = getClientIp(req);
    const ipHash = crypto.createHash('sha256').update(`${ip}|${statsState.todayKey}`).digest('hex').slice(0, 12);
    const sidRaw = String(data.sid || ipHash).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || ipHash;
    const mapId = ALLOWED_MAPS.has(data.mapId) ? data.mapId : 'stbarth';
    const boatId = ALLOWED_BOATS.has(data.boatId) ? data.boatId : 'tally-ho';
    const lang = data.lang === 'en' ? 'en' : data.lang === 'es' ? 'es' : 'fr';
    const quality = ALLOWED_QUALITIES.has(data.quality) ? data.quality : 'med';
    const deviceType = ALLOWED_DEVICES.has(data.deviceType) ? data.deviceType : 'desktop';
    const device = String(data.device || (deviceType === 'mobile' ? 'Mobile' : deviceType === 'tablet' ? 'Tablette' : 'PC'))
      .replace(/[^\w\s·.-]/g, '')
      .slice(0, 28) || 'PC';
    const country = resolveCountryForSession(req, ip, sidRaw);

    activeSessions.set(sidRaw, {
      lastSeen: Date.now(),
      mapId,
      boatId,
      lang,
      ipHash,
      quality,
      deviceType,
      device,
      countryCode: country.code,
      countryName: country.name,
    });
    if (activeSessions.size > 5000) pruneActiveSessions();

    let changed = false;
    if (!statsState.todayIpHashes.includes(ipHash)) {
      statsState.todayIpHashes.push(ipHash);
      statsState.totalVisitorsAllTime += 1;
      changed = true;
    }
    if (!countedSids.has(sidRaw)) {
      countedSids.add(sidRaw);
      statsState.boatsToday[boatId] = (statsState.boatsToday[boatId] || 0) + 1;
      statsState.mapsToday[mapId] = (statsState.mapsToday[mapId] || 0) + 1;
      statsState.langsToday[lang] = (statsState.langsToday[lang] || 0) + 1;
      statsState.devicesToday[deviceType] = (statsState.devicesToday[deviceType] || 0) + 1;
      statsState.qualitiesToday[quality] = (statsState.qualitiesToday[quality] || 0) + 1;
      if (country.code && country.code.length === 2) {
        statsState.countriesToday[country.code] = (statsState.countriesToday[country.code] || 0) + 1;
      }
      changed = true;
    }

    const m = collectLiveMetrics();
    for (const ms of VISITOR_MILESTONES) {
      if (m.visitorsToday >= ms && !statsState.hitMilestonesToday.includes(ms)) {
        statsState.hitMilestonesToday.push(ms);
        pushStatusSnapshot('milestone', `ms-${statsState.todayKey}-${ms}`);
        changed = true;
      }
    }
    if (changed) scheduleStatsSave();

    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
  });
}

function handleStatusGet(req, res, pathToken, forcedFormat) {
  if (!FEEDBACK_ADMIN_TOKEN) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const a = Buffer.from(pathToken || '', 'utf8');
  const b = Buffer.from(FEEDBACK_ADMIN_TOKEN, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const m = collectLiveMetrics();
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const host = String(req.headers.host || 'localhost').replace(/[^\w.:-]/g, '');
  const dashUrl = `${proto}://${host}/api/status/${FEEDBACK_ADMIN_TOKEN}`;

  if (forcedFormat === 'rss') {
    const snaps = [...statsState.snapshots].reverse();
    const lastBuild = snaps.length > 0 ? new Date(snaps[0].timestamp).toUTCString() : new Date().toUTCString();
    const itemsXml = snaps
      .slice(0, 50)
      .map((s) => {
        const prefix =
          s.reason === 'milestone'
            ? '🎉 '
            : s.onlineNow > 0 || s.peakHour > 0
              ? '⛵ '
              : '🟢 ';
        const title = `${prefix}${s.onlineNow} en ligne (pic ${s.peakHour}) · ${s.visitorsToday} visiteurs aujourd’hui · Serveur OK`;
        const pubDate = new Date(s.timestamp).toUTCString();
        const boatsStr = `Tally Ho: ${s.boatsToday?.['tally-ho'] || 0} | Jolie Brise: ${s.boatsToday?.['jolie-brise'] || 0} | La Goleta: ${s.boatsToday?.['la-goleta'] || 0} | Johanna Lucretia: ${s.boatsToday?.['johanna-lucretia'] || 0} | La Belle Poule: ${s.boatsToday?.['la-belle-poule'] || 0} | Tuiga: ${s.boatsToday?.tuiga || 0} | Lady Anne: ${s.boatsToday?.['lady-anne'] || 0} | Pen Duick: ${s.boatsToday?.['pen-duick'] || 0} | Duyfken: ${s.boatsToday?.duyfken || 0} | L'Hermione: ${s.boatsToday?.hermione || 0} | HMS Victory: ${s.boatsToday?.victory || 0}`;
        const mapsStr = `Solent: ${s.mapsToday?.solent || 0} | Fastnet: ${s.mapsToday?.fastnet || 0} | St-Barth: ${s.mapsToday?.stbarth || 0} | Écosse: ${s.mapsToday?.kerrera || 0}`;
        const langsStr = `EN: ${s.langsToday?.en || 0} | FR: ${s.langsToday?.fr || 0} | ES: ${s.langsToday?.es || 0}`;
        const descHtml = [
          `<p><strong>Connectés (au relevé) :</strong> ${s.onlineNow} navigateur(s) &nbsp;|&nbsp; <strong>Pic heure :</strong> ${s.peakHour} &nbsp;|&nbsp; <strong>Multijoueur :</strong> ${s.wsPlayers} joueur(s) (${s.wsRooms} salon(s))</p>`,
          `<p><strong>Visiteurs aujourd’hui :</strong> ${s.visitorsToday} (pic simultané : ${s.peakOnlineToday}) &nbsp;|&nbsp; <strong>Total cumulé :</strong> ${s.totalVisitorsAllTime}</p>`,
          `<p><strong>Voiliers du jour :</strong> ${escapeHtml(boatsStr)}<br/><strong>Plans d’eau :</strong> ${escapeHtml(mapsStr)}<br/><strong>Langues :</strong> ${escapeHtml(langsStr)}</p>`,
          `<hr/>`,
          `<p><strong>Santé serveur :</strong> Uptime ${escapeHtml(formatUptime(s.uptimeSec))} &nbsp;|&nbsp; CPU Load ${s.load1} / ${s.load5} &nbsp;|&nbsp; RAM VPS ${s.memUsedPct}% &nbsp;|&nbsp; Node ${s.nodeRssMb} Mo &nbsp;|&nbsp; Messages reçus : ${s.feedbackCount}</p>`,
          `<p><a href="${escapeHtml(dashUrl)}">📊 Ouvrir le tableau de bord en temps réel →</a></p>`,
        ].join('');
        return `    <item>
      <title>${escapeXml(title)}</title>
      <link>${escapeXml(dashUrl)}</link>
      <guid isPermaLink="false">tallyho-status-${escapeXml(s.id)}</guid>
      <pubDate>${escapeXml(pubDate)}</pubDate>
      <category>${escapeXml(s.reason)}</category>
      <description>${escapeXml(descHtml)}</description>
    </item>`;
      })
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Tally Ho Simulator — État du serveur &amp; Visiteurs</title>
    <link>${escapeXml(dashUrl)}</link>
    <description>Suivi en direct des navigateurs connectés, statistiques du jour et santé du serveur.</description>
    <language>fr</language>
    <lastBuildDate>${escapeXml(lastBuild)}</lastBuildDate>
${itemsXml}
  </channel>
</rss>
`;
    res.writeHead(200, {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(xml);
    return;
  }

  // Live Real-Time HTML Dashboard (auto-refresh every 20s)
  const fmtQual = (q) => (q === 'hd' ? 'HD' : q === 'ld' ? 'LD' : 'Std');
  const fmtDevIco = (dt) => (dt === 'mobile' ? '📱' : dt === 'tablet' ? '📲' : '💻');
  const sessionsRows = [...activeSessions.values()]
    .map(
      (s) =>
        `<tr><td>${escapeHtml(s.boatId)}</td><td>${escapeHtml(s.mapId)}</td><td>${countryCodeToFlag(s.countryCode)} ${escapeHtml(s.countryName || s.countryCode || '—')}</td><td>${fmtDevIco(s.deviceType)} ${escapeHtml(s.device || 'PC')}</td><td><strong>${fmtQual(s.quality)}</strong></td><td>${escapeHtml(s.lang.toUpperCase())}</td><td>il y a ${Math.max(0, Math.round((Date.now() - s.lastSeen) / 1000))} s</td></tr>`
    )
    .join('');
  const countriesSummary = Object.entries(m.countriesToday || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([cc, cnt]) => `${countryCodeToFlag(cc)} ${escapeHtml(cc)} (${cnt})`)
    .join(' · ') || '<span style="color:#8ea3b0">Aucune donnée encore</span>';
  const roomsHtml =
    m.activeRoomsList.length === 0
      ? '<span style="color:#8ea3b0">Aucun salon multijoueur actif</span>'
      : m.activeRoomsList
          .map((r) => `<span style="display:inline-block;background:#163147;border:1px solid #2e597a;border-radius:6px;padding:3px 8px;margin-right:6px"><strong>${escapeHtml(r.code)}</strong> · ${r.players} joueur(s) · ${escapeHtml(r.mapId)}</span>`)
          .join('');

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="20"><title>Tally Ho · État du serveur</title><style>body{margin:0;padding:24px;background:#07131d;color:#eef4f8;font-family:system-ui,sans-serif;max-width:960px;margin-inline:auto}h1{color:#f4d28b;font-size:20px;margin:0 0 4px}.sub{color:#8ea3b0;font-size:12px;margin-bottom:18px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:16px}.card{background:#0f2232;border:1px solid #254156;border-radius:10px;padding:12px 14px}.lbl{font-size:11px;color:#8ea3b0;text-transform:uppercase;letter-spacing:.06em}.val{font-size:26px;font-weight:800;color:#5be09d;margin-top:4px}.val.gold{color:#ffd978}.box{background:#0f2232;border:1px solid #254156;border-radius:10px;padding:14px;margin-bottom:12px;line-height:1.6}h2{font-size:13px;color:#ecd08c;margin:0 0 8px;text-transform:uppercase;letter-spacing:.06em}table{width:100%;border-collapse:collapse;font-size:13px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #1d3548}th{color:#8ea3b0;font-size:11px;text-transform:uppercase}a{color:#8ee2ff}</style></head><body><h1>⛵ Tally Ho Simulator — État en direct</h1><div class="sub">Actualisation auto toutes les 20 s · ${escapeHtml(m.timestamp)} · Uptime Node : ${escapeHtml(formatUptime(m.uptimeSec))}</div><div class="grid"><div class="card"><div class="lbl">En ligne maintenant</div><div class="val">${m.onlineNow}</div></div><div class="card"><div class="lbl">Visiteurs aujourd’hui</div><div class="val gold">${m.visitorsToday}</div></div><div class="card"><div class="lbl">Pic simultané (jour)</div><div class="val gold">${m.peakOnlineToday}</div></div><div class="card"><div class="lbl">Total cumulé</div><div class="val">${m.totalVisitorsAllTime}</div></div></div><div class="box"><h2>Santé du serveur</h2>CPU Load : <strong>${m.load1} / ${m.load5}</strong> &nbsp;|&nbsp; RAM VPS : <strong>${m.memUsedPct}%</strong> &nbsp;|&nbsp; Node RSS : <strong>${m.nodeRssMb} Mo</strong> &nbsp;|&nbsp; Messages reçus : <strong>${m.feedbackCount}</strong></div><div class="box"><h2>Salons Multijoueur (${m.wsRooms} · ${m.wsPlayers} joueur(s))</h2>${roomsHtml}</div><div class="box"><h2>Répartition du jour</h2><strong>Voiliers :</strong> Tally Ho (${m.boatsToday['tally-ho']}) · Jolie Brise (${m.boatsToday['jolie-brise']}) · La Goleta (${m.boatsToday['la-goleta']}) · Johanna Lucretia (${m.boatsToday['johanna-lucretia'] || 0}) · La Belle Poule (${m.boatsToday['la-belle-poule'] || 0}) · Tuiga (${m.boatsToday.tuiga || 0}) · The Lady Anne (${m.boatsToday['lady-anne'] || 0}) · Pen Duick (${m.boatsToday['pen-duick'] || 0}) · Duyfken (${m.boatsToday.duyfken || 0}) · L’Hermione (${m.boatsToday.hermione || 0}) · HMS Victory (${m.boatsToday.victory || 0})<br/><strong>Plans d’eau :</strong> Solent (${m.mapsToday.solent}) · Fastnet (${m.mapsToday.fastnet}) · St-Barth (${m.mapsToday.stbarth}) · Écosse (${m.mapsToday.kerrera})<br/><strong>Appareils :</strong> 💻 PC (${m.devicesToday.desktop || 0}) · 📱 Mobile (${m.devicesToday.mobile || 0}) · 📲 Tablette (${m.devicesToday.tablet || 0}) &nbsp;|&nbsp; <strong>Qualité :</strong> HD (${m.qualitiesToday.hd || 0}) · Std (${m.qualitiesToday.med || 0}) · LD (${m.qualitiesToday.ld || 0})<br/><strong>Pays :</strong> ${countriesSummary}<br/><strong>Langues :</strong> EN (${m.langsToday.en}) · FR (${m.langsToday.fr}) · ES (${m.langsToday.es || 0})</div><div class="box"><h2>Sessions actives (${activeSessions.size})</h2>${sessionsRows ? `<table><thead><tr><th>Voilier</th><th>Plan d’eau</th><th>Pays</th><th>Appareil</th><th>Qualité</th><th>Langue</th><th>Dernier signal</th></tr></thead><tbody>${sessionsRows}</tbody></table>` : '<span style="color:#8ea3b0">Aucun navigateur actif dans les 2 dernières minutes.</span>'}</div></body></html>`);
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/health') {
    let totalPlayers = 0;
    for (const r of rooms.values()) totalPlayers += r.clients.size;
    pruneActiveSessions();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, players: totalPlayers, online: Math.max(activeSessions.size, totalPlayers) }));
    return;
  }
  if (urlPath === '/api/ping') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'POST') {
      handlePingPost(req, res);
      return;
    }
    res.writeHead(405);
    res.end();
    return;
  }
  const statusRssMatch = urlPath.match(/^\/api\/status\/([A-Za-z0-9_-]{8,128})\.xml$/);
  if (statusRssMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    handleStatusGet(req, res, statusRssMatch[1], 'rss');
    return;
  }
  const statusHtmlMatch = urlPath.match(/^\/api\/status\/([A-Za-z0-9_-]{8,128})$/);
  if (statusHtmlMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    handleStatusGet(req, res, statusHtmlMatch[1], 'html');
    return;
  }
  if (urlPath === '/api/feedback' || urlPath === '/api/feedback.xml') {
    if (urlPath === '/api/feedback') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
    }
    if (req.method === 'POST' && urlPath === '/api/feedback') {
      handleFeedbackPost(req, res);
      return;
    }
    if (req.method === 'GET') {
      handleFeedbackInboxGet(req, res);
      return;
    }
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
    return;
  }
  const rssMatch = urlPath.match(/^\/api\/rss\/([A-Za-z0-9_-]{8,128})\.xml$/);
  if (rssMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    handleFeedbackInboxGet(req, res, rssMatch[1], 'rss');
    return;
  }
  const inboxMatch = urlPath.match(/^\/api\/inbox\/([A-Za-z0-9_-]{8,128})$/);
  if (inboxMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    handleFeedbackInboxGet(req, res, inboxMatch[1], 'html');
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

const allClients = new Set();

server.on('upgrade', (req, socket) => {
  const urlPath = (req.url || '/').split('?')[0];
  const key = req.headers['sec-websocket-key'];
  if (urlPath !== '/ws' || typeof key !== 'string') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n')
  );
  socket.setNoDelay(true);

  const client = {
    id: `p${nextPeerSeq++}`,
    sessionId: null,
    name: 'Marin',
    boatId: 'tally-ho',
    roomCode: null,
    lastState: null,
    regattaProgress: null,
    socket,
    closed: false,
    missedPings: 0,
  };
  allClients.add(client);

  let rxBuf = Buffer.alloc(0);
  let fragChunks = [];

  const cleanup = () => {
    if (client.closed) return;
    client.closed = true;
    allClients.delete(client);
    leaveCurrentRoom(client);
    if (!socket.destroyed) socket.destroy();
  };

  socket.on('data', (chunk) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    if (rxBuf.length > MAX_PAYLOAD_BYTES * 2) {
      cleanup();
      return;
    }

    while (rxBuf.length >= 2) {
      const b0 = rxBuf[0];
      const b1 = rxBuf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (rxBuf.length < 4) return;
        payloadLen = rxBuf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (rxBuf.length < 10) return;
        const bigLen = rxBuf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          cleanup();
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        cleanup();
        return;
      }

      const maskBytes = masked ? 4 : 0;
      const totalLen = offset + maskBytes + payloadLen;
      if (rxBuf.length < totalLen) return;

      let payload = rxBuf.subarray(offset + maskBytes, totalLen);
      if (masked) {
        const mask = rxBuf.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      }
      rxBuf = rxBuf.subarray(totalLen);

      client.missedPings = 0;
      if (opcode === 0x8) {
        // Close frame
        try {
          socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
        } catch {
          // Ignore
        }
        cleanup();
        return;
      }
      if (opcode === 0x9) {
        sendPong(client, payload);
        continue;
      }
      if (opcode === 0xA) {
        continue;
      }
      if (opcode === 0x1 || opcode === 0x0) {
        fragChunks.push(payload);
        if (fin) {
          const full = fragChunks.length === 1 ? fragChunks[0] : Buffer.concat(fragChunks);
          fragChunks = [];
          handleMessage(client, full.toString('utf8'));
        }
      }
    }
  });

  socket.on('end', cleanup);
  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

const heartbeat = setInterval(() => {
  for (const client of Array.from(allClients)) {
    if (client.closed) {
      allClients.delete(client);
      continue;
    }
    client.missedPings += 1;
    if (client.missedPings >= MAX_MISSED_PINGS) {
      client.closed = true;
      allClients.delete(client);
      leaveCurrentRoom(client, false);
      if (!client.socket.destroyed) client.socket.destroy();
      continue;
    }
    try {
      client.socket.write(encodeWsFrame(0x9, Buffer.alloc(0)));
    } catch {
      client.closed = true;
      allClients.delete(client);
      leaveCurrentRoom(client, false);
      if (!client.socket.destroyed) client.socket.destroy();
    }
  }
}, HEARTBEAT_INTERVAL_MS);
heartbeat.unref();

server.listen(PORT, HOST, () => {
  console.log(`Tally Ho multiplayer relay listening on http://${HOST}:${PORT} (WS /ws)`);
});
