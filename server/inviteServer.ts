import crypto from 'crypto';
import type http from 'http';
import type express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  isAllowedSameOriginRequest,
  requireSameOriginMiddleware,
  verifyFirebaseBearerHeader,
  verifyRawFirebaseToken
} from './firebaseAuthVerify.ts';

export interface ServerOnlinePlayer {
  userId: string;
  displayName: string;
  friendCode: string;
  avatarId: string;
  discoverable: boolean;
  isOnline: boolean;
  lastSeenAt: number;
  updatedAt: number;
}

export interface ServerGameInvite {
  id: string;
  fromUid: string;
  fromName: string;
  fromAvatarId: string;
  toUid: string;
  toName: string;
  participantUids: [string, string];
  gameKind: 'chess' | 'arcade';
  gameType: string;
  gameTitle: string;
  roomCode: string;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  createdAt: number;
  updatedAt: number;
}

const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PLAYER_TTL_MS = 15 * 60 * 1000;
const INVITE_TTL_MS = 30 * 60 * 1000;

function deriveFriendCode(uid: string): string {
  const clean = String(uid || 'USER').trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b) >>> 0;
  }
  let code = '';
  let combined = (BigInt(h1) << 32n) | BigInt(h2);
  const base = BigInt(FRIEND_CODE_ALPHABET.length);
  for (let i = 0; i < 6; i++) {
    const idx = Number(combined % base);
    code += FRIEND_CODE_ALPHABET[idx];
    combined = combined / base;
  }
  return `WM-${code}`;
}

function isValidUid(uid: unknown): uid is string {
  if (typeof uid !== 'string') return false;
  const clean = uid.trim();
  if (!clean || clean.length > 128) return false;
  if (clean.startsWith('local_') || clean.startsWith('guest_')) return false;
  return /^[a-zA-Z0-9_-]+$/.test(clean);
}

function sanitizeDisplayName(raw: unknown, fallbackUid: string): string {
  const clean = String(raw || '').trim().slice(0, 64);
  return clean || `Player_${fallbackUid.slice(0, 5)}`;
}

function sanitizeAvatarId(raw: unknown): string {
  const clean = String(raw || '').trim().slice(0, 64);
  return clean || 'melon_classic';
}

function sanitizeRoomCode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function attachInviteServer(httpServer: http.Server, app: express.Express) {
  const onlinePlayers = new Map<string, ServerOnlinePlayer>();
  const invites = new Map<string, ServerGameInvite>();
  const wsByUid = new Map<string, Set<WebSocket>>();
  const wsUidMap = new WeakMap<WebSocket, string>();

  const wss = new WebSocketServer({ noServer: true });

  const sendJson = (ws: WebSocket | null | undefined, payload: unknown) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {}
    }
  };

  const cleanupExpired = () => {
    const now = Date.now();
    for (const [uid, player] of onlinePlayers.entries()) {
      if (now - player.lastSeenAt > PLAYER_TTL_MS && !wsByUid.has(uid)) {
        onlinePlayers.delete(uid);
      }
    }
    for (const [invId, inv] of invites.entries()) {
      if (now - inv.updatedAt > INVITE_TTL_MS) {
        invites.delete(invId);
      }
    }
  };

  setInterval(cleanupExpired, 60 * 1000).unref();

  const buildSnapshotForUid = (uid: string) => {
    cleanupExpired();
    const players = Array.from(onlinePlayers.values())
      .filter((p) => p.discoverable || p.userId === uid)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .slice(0, 60);

    const userInvites = Array.from(invites.values())
      .filter((inv) => inv.fromUid === uid || inv.toUid === uid)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30);

    return {
      players,
      invites: userInvites
    };
  };

  const pushSyncToUid = (uid: string) => {
    const sockets = wsByUid.get(uid);
    if (!sockets || sockets.size === 0) return;
    const payload = {
      type: 'invites:sync',
      ...buildSnapshotForUid(uid)
    };
    for (const sock of sockets) {
      sendJson(sock, payload);
    }
  };

  const pushDirectoryUpdateToConnected = () => {
    for (const uid of wsByUid.keys()) {
      pushSyncToUid(uid);
    }
  };

  const upsertPlayerPresence = (
    uid: string,
    info: { displayName?: unknown; avatarId?: unknown; discoverable?: unknown; isOnline?: unknown }
  ): ServerOnlinePlayer => {
    const now = Date.now();
    const existing = onlinePlayers.get(uid);
    const next: ServerOnlinePlayer = {
      userId: uid,
      displayName: info.displayName !== undefined
        ? sanitizeDisplayName(info.displayName, uid)
        : existing?.displayName || `Player_${uid.slice(0, 5)}`,
      friendCode: deriveFriendCode(uid),
      avatarId: info.avatarId !== undefined
        ? sanitizeAvatarId(info.avatarId)
        : existing?.avatarId || 'melon_classic',
      discoverable:
        typeof info.discoverable === 'boolean'
          ? info.discoverable
          : existing?.discoverable ?? true,
      isOnline: typeof info.isOnline === 'boolean' ? info.isOnline : true,
      lastSeenAt: now,
      updatedAt: now
    };
    onlinePlayers.set(uid, next);
    return next;
  };

  app.post('/api/invites/heartbeat', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const prev = onlinePlayers.get(verified.uid);
    const next = upsertPlayerPresence(verified.uid, {
      displayName: req.body?.displayName ?? verified.name,
      avatarId: req.body?.avatarId,
      discoverable: req.body?.discoverable,
      isOnline: req.body?.isOnline !== false
    });

    if (!prev || prev.displayName !== next.displayName || prev.discoverable !== next.discoverable) {
      pushDirectoryUpdateToConnected();
    }

    return res.json({
      ok: true,
      uid: verified.uid,
      ...buildSnapshotForUid(verified.uid)
    });
  });

  app.get('/api/invites/state', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const existing = onlinePlayers.get(verified.uid);
    if (existing) {
      existing.lastSeenAt = Date.now();
    }
    return res.json({
      ok: true,
      uid: verified.uid,
      ...buildSnapshotForUid(verified.uid)
    });
  });

  app.post('/api/invites/send', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }

    const fromUid = verified.uid;
    const gameKind = req.body?.gameKind === 'chess' ? 'chess' : req.body?.gameKind === 'arcade' ? 'arcade' : null;
    if (!gameKind) {
      return res.status(400).json({ ok: false, error: 'Invalid gameKind.' });
    }

    const gameType = String(req.body?.gameType || '').trim().slice(0, 32);
    const gameTitle = String(req.body?.gameTitle || 'Game').trim().slice(0, 64) || 'Game';
    const roomCode = sanitizeRoomCode(req.body?.roomCode);
    if (!gameType || roomCode.length < 4) {
      return res.status(400).json({ ok: false, error: 'Valid gameType and roomCode are required.' });
    }

    const fromName = sanitizeDisplayName(req.body?.fromName ?? verified.name, fromUid);
    const fromAvatarId = sanitizeAvatarId(req.body?.fromAvatarId);
    upsertPlayerPresence(fromUid, { displayName: fromName, avatarId: fromAvatarId, isOnline: true });

    const rawTargets: Array<{ uid: string; displayName?: unknown }> = Array.isArray(req.body?.targets)
      ? req.body.targets.slice(0, 10)
      : req.body?.toUid
      ? [{ uid: String(req.body.toUid), displayName: req.body?.toName }]
      : [];

    const validTargets = rawTargets.filter((t) => isValidUid(t?.uid) && t.uid !== fromUid);
    if (validTargets.length === 0) {
      return res.status(400).json({ ok: false, error: 'Select a valid online player to invite.' });
    }

    const now = Date.now();
    const createdInvites: ServerGameInvite[] = [];
    const recipientUids = new Set<string>();

    for (const target of validTargets) {
      const toUid = target.uid.trim();
      const targetName = sanitizeDisplayName(
        target.displayName ?? onlinePlayers.get(toUid)?.displayName ?? 'Friend',
        toUid
      );
      const invId = `srv_inv_${crypto.randomBytes(6).toString('hex')}`;
      const inv: ServerGameInvite = {
        id: invId,
        fromUid,
        fromName,
        fromAvatarId,
        toUid,
        toName: targetName,
        participantUids: [fromUid, toUid],
        gameKind,
        gameType,
        gameTitle,
        roomCode,
        status: 'pending',
        createdAt: now,
        updatedAt: now
      };
      invites.set(invId, inv);
      createdInvites.push(inv);
      recipientUids.add(toUid);
    }

    pushSyncToUid(fromUid);
    for (const toUid of recipientUids) {
      pushSyncToUid(toUid);
    }

    return res.json({
      ok: true,
      inviteId: createdInvites[0]?.id || '',
      inviteIds: createdInvites.map((i) => i.id),
      invites: createdInvites
    });
  });

  app.post('/api/invites/respond', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }

    const inviteId = String(req.body?.inviteId || '').trim();
    const status = req.body?.status;
    if (
      !inviteId ||
      (status !== 'accepted' && status !== 'declined' && status !== 'cancelled')
    ) {
      return res.status(400).json({ ok: false, error: 'Valid inviteId and status are required.' });
    }

    const inv = invites.get(inviteId);
    if (!inv) {
      return res.status(404).json({ ok: false, error: 'Invite expired or not found.' });
    }

    if (status === 'cancelled') {
      if (inv.fromUid !== verified.uid) {
        return res.status(403).json({ ok: false, error: 'Only the sender can cancel this invite.' });
      }
    } else if (inv.toUid !== verified.uid) {
      return res.status(403).json({ ok: false, error: 'Only the recipient can respond to this invite.' });
    }

    inv.status = status;
    inv.updatedAt = Date.now();

    pushSyncToUid(inv.fromUid);
    pushSyncToUid(inv.toUid);

    return res.json({ ok: true, invite: inv });
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws/invites') {
      if (!isAllowedSameOriginRequest(req)) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws) => {
    const detachSocket = () => {
      const uid = wsUidMap.get(ws);
      if (uid) {
        const set = wsByUid.get(uid);
        if (set) {
          set.delete(ws);
          if (set.size === 0) wsByUid.delete(uid);
        }
        wsUidMap.delete(ws);
      }
    };

    ws.on('message', async (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'ping') {
        const uid = wsUidMap.get(ws);
        if (uid) {
          const p = onlinePlayers.get(uid);
          if (p) p.lastSeenAt = Date.now();
        }
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (msg.type === 'auth') {
        const verified = await verifyRawFirebaseToken(msg.token);
        if (!verified) {
          sendJson(ws, { type: 'auth:error', message: 'Invalid Firebase token.' });
          return;
        }
        detachSocket();
        wsUidMap.set(ws, verified.uid);
        let set = wsByUid.get(verified.uid);
        if (!set) {
          set = new Set();
          wsByUid.set(verified.uid, set);
        }
        set.add(ws);

        upsertPlayerPresence(verified.uid, {
          displayName: msg.displayName ?? verified.name,
          avatarId: msg.avatarId,
          discoverable: msg.discoverable,
          isOnline: true
        });
        sendJson(ws, {
          type: 'invites:sync',
          ...buildSnapshotForUid(verified.uid)
        });
        pushDirectoryUpdateToConnected();
      }
    });

    ws.on('close', detachSocket);
    ws.on('error', detachSocket);
  });
}
