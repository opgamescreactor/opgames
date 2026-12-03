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

export interface ServerGroupMemberSummary {
  uid: string;
  displayName: string;
  avatarId: string;
  friendCode: string | null;
}

export interface ServerGroupChat {
  id: string;
  name: string;
  avatarEmoji: string;
  creatorUid: string;
  memberUids: string[];
  members: ServerGroupMemberSummary[];
  lastMessageText: string;
  lastMessageSenderUid: string | null;
  lastMessageSenderName: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ServerGroupMessage {
  id: string;
  groupId: string;
  senderUid: string;
  senderName: string;
  senderAvatarId: string;
  memberUids: string[];
  text: string;
  inviteGameKind: 'chess' | 'arcade' | null;
  inviteGameType: string | null;
  inviteGameTitle: string | null;
  inviteRoomCode: string | null;
  createdAt: number;
}

export interface ServerChatThread {
  threadId: string;
  userAUid: string;
  userBUid: string;
  participantUids: [string, string];
  userAName: string;
  userBName: string;
  userAAvatarId: string;
  userBAvatarId: string;
  lastMessageText: string;
  lastMessageSenderUid: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ServerChatMessage {
  id: string;
  threadId: string;
  senderUid: string;
  senderName: string;
  senderAvatarId: string;
  participantUids: [string, string];
  text: string;
  createdAt: number;
}

const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PLAYER_TTL_MS = 15 * 60 * 1000;
const INVITE_TTL_MS = 30 * 60 * 1000;
const CHAT_TTL_MS = 24 * 60 * 60 * 1000;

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

function isValidEntityId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  const clean = id.trim();
  if (!clean || clean.length > 160) return false;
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

function getCanonicalThreadMeta(uid1: string, uid2: string): {
  threadId: string;
  userAUid: string;
  userBUid: string;
  participantUids: [string, string];
} {
  const sorted = [uid1, uid2].sort();
  return {
    threadId: `${sorted[0]}_${sorted[1]}`,
    userAUid: sorted[0],
    userBUid: sorted[1],
    participantUids: [sorted[0], sorted[1]]
  };
}

function sanitizeGroupMembersList(rawMembers: unknown): {
  members: ServerGroupMemberSummary[];
  memberUids: string[];
} {
  const list = Array.isArray(rawMembers) ? rawMembers : [];
  const map = new Map<string, ServerGroupMemberSummary>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawUid = (item as { uid?: unknown; userId?: unknown }).uid ?? (item as { userId?: unknown }).userId;
    if (!isValidUid(rawUid)) continue;
    const uid = rawUid.trim();
    if (map.size >= 12) break;
    const rawCode = (item as { friendCode?: unknown }).friendCode;
    const friendCode =
      typeof rawCode === 'string' && rawCode.trim().length >= 4
        ? rawCode.trim().slice(0, 16)
        : deriveFriendCode(uid);
    map.set(uid, {
      uid,
      displayName: sanitizeDisplayName((item as { displayName?: unknown }).displayName, uid),
      avatarId: sanitizeAvatarId((item as { avatarId?: unknown }).avatarId),
      friendCode
    });
  }
  const members = Array.from(map.values());
  return {
    members,
    memberUids: members.map((m) => m.uid)
  };
}

export function attachInviteServer(httpServer: http.Server, app: express.Express) {
  const onlinePlayers = new Map<string, ServerOnlinePlayer>();
  const invites = new Map<string, ServerGameInvite>();
  const groups = new Map<string, ServerGroupChat>();
  const groupMessages = new Map<string, ServerGroupMessage[]>();
  const directThreads = new Map<string, ServerChatThread>();
  const directMessages = new Map<string, ServerChatMessage[]>();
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
    for (const [gid, grp] of groups.entries()) {
      if (now - grp.updatedAt > CHAT_TTL_MS) {
        groups.delete(gid);
        groupMessages.delete(gid);
      }
    }
    for (const [tid, thread] of directThreads.entries()) {
      if (now - thread.updatedAt > CHAT_TTL_MS) {
        directThreads.delete(tid);
        directMessages.delete(tid);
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

    const userGroups = Array.from(groups.values())
      .filter((g) => g.memberUids.includes(uid))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30);

    const userThreads = Array.from(directThreads.values())
      .filter((t) => t.userAUid === uid || t.userBUid === uid)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30);

    return {
      players,
      invites: userInvites,
      groups: userGroups,
      threads: userThreads
    };
  };

  const pushEventToUid = (uid: string, payload: unknown) => {
    const sockets = wsByUid.get(uid);
    if (!sockets || sockets.size === 0) return;
    for (const sock of sockets) {
      sendJson(sock, payload);
    }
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

  // ======================= GROUP CHAT RELAY =======================

  app.get('/api/groups/list', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const list = Array.from(groups.values())
      .filter((g) => g.memberUids.includes(verified.uid))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30);
    return res.json({ ok: true, groups: list });
  });

  app.post('/api/groups/create', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }

    const cleanName = String(req.body?.name || '').trim().slice(0, 48);
    if (!cleanName) {
      return res.status(400).json({ ok: false, error: 'Enter a name for your group chat.' });
    }
    const cleanEmoji = String(req.body?.avatarEmoji || '🍉').trim().slice(0, 16) || '🍉';

    const requestedId = isValidEntityId(req.body?.id) ? req.body.id.trim() : '';
    const existingGroup = requestedId ? groups.get(requestedId) : undefined;
    if (existingGroup) {
      if (!existingGroup.memberUids.includes(verified.uid)) {
        return res.status(403).json({ ok: false, error: 'Only group members can access this group.' });
      }
      return res.json({ ok: true, group: existingGroup });
    }

    const creatorSummary: ServerGroupMemberSummary = {
      uid: verified.uid,
      displayName: sanitizeDisplayName(req.body?.creator?.displayName ?? verified.name, verified.uid),
      avatarId: sanitizeAvatarId(req.body?.creator?.avatarId),
      friendCode: deriveFriendCode(verified.uid)
    };
    const rawInvited = Array.isArray(req.body?.invitedMembers)
      ? req.body.invitedMembers
      : Array.isArray(req.body?.members)
      ? req.body.members
      : [];
    const { members, memberUids } = sanitizeGroupMembersList([creatorSummary, ...rawInvited]);
    if (memberUids.length < 2) {
      return res.status(400).json({ ok: false, error: 'Select at least 1 other friend or online player to start a group.' });
    }

    const groupId = requestedId || `grp_srv_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const creatorName = creatorSummary.displayName;

    const group: ServerGroupChat = {
      id: groupId,
      name: cleanName,
      avatarEmoji: cleanEmoji,
      creatorUid: verified.uid,
      memberUids,
      members,
      lastMessageText: String(req.body?.lastMessageText || `${creatorName} created the group`).trim().slice(0, 300),
      lastMessageSenderUid: verified.uid,
      lastMessageSenderName: creatorName,
      createdAt: now,
      updatedAt: now
    };

    groups.set(groupId, group);
    if (!groupMessages.has(groupId)) {
      groupMessages.set(groupId, []);
    }

    for (const uid of memberUids) {
      pushSyncToUid(uid);
    }

    return res.json({ ok: true, group });
  });

  app.get('/api/groups/:groupId/messages', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const groupId = String(req.params.groupId || '').trim();
    if (!isValidEntityId(groupId)) {
      return res.status(400).json({ ok: false, error: 'Invalid group ID.' });
    }
    const grp = groups.get(groupId);
    if (!grp) {
      return res.json({ ok: true, messages: [] });
    }
    if (!grp.memberUids.includes(verified.uid)) {
      return res.status(403).json({ ok: false, error: 'Only group members can view group messages.' });
    }
    const msgs = groupMessages.get(groupId) || [];
    return res.json({ ok: true, group: grp, messages: msgs.slice(-80) });
  });

  app.post('/api/groups/:groupId/messages', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const groupId = String(req.params.groupId || '').trim();
    if (!isValidEntityId(groupId)) {
      return res.status(400).json({ ok: false, error: 'Invalid group ID.' });
    }

    const text = String(req.body?.text || '').trim().slice(0, 1000);
    if (!text) {
      return res.status(400).json({ ok: false, error: 'Message text is required.' });
    }

    let grp = groups.get(groupId);
    if (!grp) {
      // Allow hydrating an existing Firestore group if caller provides valid member roster including themselves
      const rawMembers = Array.isArray(req.body?.members)
        ? req.body.members
        : Array.isArray(req.body?.memberUids)
        ? req.body.memberUids.map((uid: unknown) => ({ uid }))
        : [];
      const { members, memberUids } = sanitizeGroupMembersList(rawMembers);
      if (!memberUids.includes(verified.uid) || memberUids.length < 2) {
        return res.status(404).json({ ok: false, error: 'Group chat not found on server relay.' });
      }
      const nowInit = Date.now();
      const senderDisplayName = sanitizeDisplayName(req.body?.senderName ?? verified.name, verified.uid);
      grp = {
        id: groupId,
        name: String(req.body?.groupName || 'Group Chat').trim().slice(0, 48) || 'Group Chat',
        avatarEmoji: String(req.body?.groupEmoji || '🍉').trim().slice(0, 16) || '🍉',
        creatorUid: verified.uid,
        memberUids,
        members,
        lastMessageText: text.slice(0, 300),
        lastMessageSenderUid: verified.uid,
        lastMessageSenderName: senderDisplayName,
        createdAt: nowInit,
        updatedAt: nowInit
      };
      groups.set(groupId, grp);
      groupMessages.set(groupId, []);
    }

    if (!grp.memberUids.includes(verified.uid)) {
      return res.status(403).json({ ok: false, error: 'Only group members can send messages.' });
    }

    const now = Date.now();
    const senderName = sanitizeDisplayName(req.body?.senderName ?? verified.name, verified.uid);
    const senderAvatarId = sanitizeAvatarId(req.body?.senderAvatarId);
    const msgId = isValidEntityId(req.body?.clientMessageId)
      ? req.body.clientMessageId.trim()
      : `srv_gmsg_${crypto.randomBytes(6).toString('hex')}`;

    const inviteGameKind =
      req.body?.inviteGameKind === 'chess'
        ? 'chess'
        : req.body?.inviteGameKind === 'arcade'
        ? 'arcade'
        : null;
    const inviteRoomCode = req.body?.inviteRoomCode
      ? sanitizeRoomCode(req.body.inviteRoomCode) || null
      : null;

    const msg: ServerGroupMessage = {
      id: msgId,
      groupId,
      senderUid: verified.uid,
      senderName,
      senderAvatarId,
      memberUids: grp.memberUids.slice(),
      text,
      inviteGameKind,
      inviteGameType: req.body?.inviteGameType ? String(req.body.inviteGameType).trim().slice(0, 32) : null,
      inviteGameTitle: req.body?.inviteGameTitle ? String(req.body.inviteGameTitle).trim().slice(0, 64) : null,
      inviteRoomCode,
      createdAt: now
    };

    const list = groupMessages.get(groupId) || [];
    if (!list.some((m) => m.id === msg.id)) {
      list.push(msg);
      if (list.length > 100) list.splice(0, list.length - 100);
      groupMessages.set(groupId, list);
    }

    grp.lastMessageText = text.slice(0, 300);
    grp.lastMessageSenderUid = verified.uid;
    grp.lastMessageSenderName = senderName;
    grp.updatedAt = now;

    for (const uid of grp.memberUids) {
      pushEventToUid(uid, {
        type: 'group:message',
        groupId,
        message: msg,
        group: grp
      });
      pushSyncToUid(uid);
    }

    return res.json({ ok: true, message: msg, group: grp });
  });

  app.post('/api/groups/:groupId/members', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const groupId = String(req.params.groupId || '').trim();
    if (!isValidEntityId(groupId)) {
      return res.status(400).json({ ok: false, error: 'Invalid group ID.' });
    }
    const grp = groups.get(groupId);
    if (!grp) {
      return res.status(404).json({ ok: false, error: 'Group chat not found.' });
    }
    if (!grp.memberUids.includes(verified.uid)) {
      return res.status(403).json({ ok: false, error: 'Only group members can update membership.' });
    }

    const prevMemberUids = grp.memberUids.slice();
    const removeUid = isValidUid(req.body?.removeUid) ? req.body.removeUid.trim() : '';

    if (removeUid) {
      if (removeUid !== verified.uid && grp.creatorUid !== verified.uid) {
        return res.status(403).json({ ok: false, error: 'Only the group creator can remove other members.' });
      }
      const nextMembers = grp.members.filter((m) => m.uid !== removeUid);
      if (nextMembers.length === 0) {
        groups.delete(groupId);
        groupMessages.delete(groupId);
        for (const uid of prevMemberUids) {
          pushSyncToUid(uid);
        }
        return res.json({ ok: true, deleted: true, members: [] });
      }
      grp.members = nextMembers;
      grp.memberUids = nextMembers.map((m) => m.uid);
      grp.updatedAt = Date.now();
      for (const uid of new Set([...prevMemberUids, ...grp.memberUids])) {
        pushSyncToUid(uid);
      }
      return res.json({ ok: true, group: grp, members: grp.members });
    }

    const newMembers = Array.isArray(req.body?.members) ? req.body.members : [];
    const { members, memberUids } = sanitizeGroupMembersList([...grp.members, ...newMembers]);
    if (members.length > 12) {
      return res.status(400).json({ ok: false, error: 'Group chats support up to 12 members.' });
    }
    const addedCount = members.length - grp.members.length;
    grp.members = members;
    grp.memberUids = memberUids;
    if (addedCount > 0 && req.body?.actorName) {
      const actorName = sanitizeDisplayName(req.body.actorName, verified.uid);
      grp.lastMessageText = `${actorName} added ${addedCount} member${addedCount > 1 ? 's' : ''}`;
      grp.lastMessageSenderUid = verified.uid;
      grp.lastMessageSenderName = actorName;
    }
    grp.updatedAt = Date.now();

    for (const uid of grp.memberUids) {
      pushSyncToUid(uid);
    }

    return res.json({ ok: true, group: grp, members: grp.members });
  });

  app.patch('/api/groups/:groupId', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const groupId = String(req.params.groupId || '').trim();
    if (!isValidEntityId(groupId)) {
      return res.status(400).json({ ok: false, error: 'Invalid group ID.' });
    }
    const grp = groups.get(groupId);
    if (!grp) {
      return res.status(404).json({ ok: false, error: 'Group chat not found.' });
    }
    if (!grp.memberUids.includes(verified.uid)) {
      return res.status(403).json({ ok: false, error: 'Only group members can edit group settings.' });
    }
    const cleanName = String(req.body?.name || '').trim().slice(0, 48);
    if (!cleanName) {
      return res.status(400).json({ ok: false, error: 'Group name cannot be empty.' });
    }
    const cleanEmoji = String(req.body?.avatarEmoji || grp.avatarEmoji || '🍉').trim().slice(0, 16) || '🍉';
    grp.name = cleanName;
    grp.avatarEmoji = cleanEmoji;
    grp.updatedAt = Date.now();

    for (const uid of grp.memberUids) {
      pushSyncToUid(uid);
    }

    return res.json({ ok: true, group: grp });
  });

  // ======================= DIRECT CHAT RELAY =======================

  app.get('/api/chats/:peerUid/messages', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const peerUid = String(req.params.peerUid || '').trim();
    if (!isValidUid(peerUid) || peerUid === verified.uid) {
      return res.status(400).json({ ok: false, error: 'Valid recipient UID is required.' });
    }
    const meta = getCanonicalThreadMeta(verified.uid, peerUid);
    const msgs = directMessages.get(meta.threadId) || [];
    return res.json({ ok: true, threadId: meta.threadId, messages: msgs.slice(-80) });
  });

  app.post('/api/chats/:peerUid/messages', requireSameOriginMiddleware, async (req, res) => {
    const verified = await verifyFirebaseBearerHeader(req);
    if (!verified) {
      return res.status(401).json({ ok: false, error: 'Valid Firebase session required.' });
    }
    const peerUid = String(req.params.peerUid || '').trim();
    if (!isValidUid(peerUid) || peerUid === verified.uid) {
      return res.status(400).json({ ok: false, error: 'Valid recipient UID is required.' });
    }
    const text = String(req.body?.text || '').trim().slice(0, 1000);
    if (!text) {
      return res.status(400).json({ ok: false, error: 'Message text is required.' });
    }

    const meta = getCanonicalThreadMeta(verified.uid, peerUid);
    const isMeA = meta.userAUid === verified.uid;
    const myName = sanitizeDisplayName(req.body?.senderName ?? verified.name, verified.uid);
    const myAvatar = sanitizeAvatarId(req.body?.senderAvatarId);
    const peerName = sanitizeDisplayName(
      req.body?.peerName ?? onlinePlayers.get(peerUid)?.displayName ?? 'Friend',
      peerUid
    );
    const peerAvatar = sanitizeAvatarId(
      req.body?.peerAvatarId ?? onlinePlayers.get(peerUid)?.avatarId
    );

    const now = Date.now();
    const existing = directThreads.get(meta.threadId);
    const thread: ServerChatThread = {
      threadId: meta.threadId,
      userAUid: meta.userAUid,
      userBUid: meta.userBUid,
      participantUids: meta.participantUids,
      userAName: isMeA ? myName : peerName,
      userBName: isMeA ? peerName : myName,
      userAAvatarId: isMeA ? myAvatar : peerAvatar,
      userBAvatarId: isMeA ? peerAvatar : myAvatar,
      lastMessageText: text.slice(0, 300),
      lastMessageSenderUid: verified.uid,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };
    directThreads.set(meta.threadId, thread);

    const msgId = isValidEntityId(req.body?.clientMessageId)
      ? req.body.clientMessageId.trim()
      : `srv_dmsg_${crypto.randomBytes(6).toString('hex')}`;
    const msg: ServerChatMessage = {
      id: msgId,
      threadId: meta.threadId,
      senderUid: verified.uid,
      senderName: myName,
      senderAvatarId: myAvatar,
      participantUids: meta.participantUids,
      text,
      createdAt: now
    };

    const list = directMessages.get(meta.threadId) || [];
    if (!list.some((m) => m.id === msg.id)) {
      list.push(msg);
      if (list.length > 100) list.splice(0, list.length - 100);
      directMessages.set(meta.threadId, list);
    }

    for (const uid of meta.participantUids) {
      pushEventToUid(uid, {
        type: 'chat:message',
        threadId: meta.threadId,
        message: msg,
        thread
      });
      pushSyncToUid(uid);
    }

    return res.json({ ok: true, message: msg, thread });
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
