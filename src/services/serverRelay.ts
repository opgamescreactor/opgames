import { auth, waitForAuthReady } from './firebase';
import type {
  ChatMessage,
  ChatProfile,
  ChatThread,
  GroupChat,
  GroupMemberSummary,
  GroupMessage
} from './chatService';
import type {
  GameInvite,
  InviteGameKind,
  InviteGameType,
  InviteStatus
} from './inviteService';
import type { ArcadeGameType } from '../utils/arcadeEngines';
import type { TeamMode } from '../utils/teamModes';

export interface ServerOnlinePlayerDto {
  userId: string;
  displayName: string;
  friendCode: string;
  avatarId: string;
  discoverable: boolean;
  isOnline: boolean;
  lastSeenAt: number;
  updatedAt: number;
}

export interface ServerGameInviteDto {
  id: string;
  fromUid: string;
  fromName: string;
  fromAvatarId: string;
  toUid: string;
  toName: string;
  participantUids: [string, string];
  gameKind: InviteGameKind;
  gameType: InviteGameType;
  gameTitle: string;
  roomCode: string;
  status: InviteStatus;
  createdAt: number;
  updatedAt: number;
}

export interface ServerInviteSnapshot {
  players: ChatProfile[];
  invites: GameInvite[];
  groups: GroupChat[];
  threads: ChatThread[];
}

let cachedServerSupported: boolean | null = null;
let cachedServerCheckedAt = 0;
let inflightServerProbe: Promise<boolean> | null = null;

const SERVER_SUPPORT_TRUE_TTL_MS = 5 * 60 * 1000;
const SERVER_SUPPORT_FALSE_TTL_MS = 30 * 1000;

export function canUseSameOriginServer(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  if (proto !== 'http:' && proto !== 'https:') return false;
  const host = window.location.hostname.toLowerCase();
  if (!host || host.endsWith('github.io')) return false;
  return true;
}

export function isJsonResponse(res: Response): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('application/json');
}

export async function checkSameOriginServerSupported(force = false): Promise<boolean> {
  if (!canUseSameOriginServer()) return false;
  const now = Date.now();
  if (!force && cachedServerSupported !== null) {
    const ttl = cachedServerSupported
      ? SERVER_SUPPORT_TRUE_TTL_MS
      : SERVER_SUPPORT_FALSE_TTL_MS;
    if (now - cachedServerCheckedAt < ttl) {
      return cachedServerSupported;
    }
  }
  if (!force && inflightServerProbe) {
    return inflightServerProbe;
  }

  inflightServerProbe = (async () => {
    try {
      const res = await fetch('/api/chess/room/__probe', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!res.ok || !isJsonResponse(res)) {
        cachedServerSupported = false;
        cachedServerCheckedAt = Date.now();
        return false;
      }
      const data = (await res.json()) as { exists?: unknown; code?: unknown };
      const valid = typeof data === 'object' && data !== null && typeof data.exists === 'boolean';
      cachedServerSupported = valid;
      cachedServerCheckedAt = Date.now();
      return valid;
    } catch {
      cachedServerSupported = false;
      cachedServerCheckedAt = Date.now();
      return false;
    } finally {
      inflightServerProbe = null;
    }
  })();

  return inflightServerProbe;
}

export async function getCurrentFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  await waitForAuthReady();
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    if (!forceRefresh) {
      try {
        return await user.getIdToken(true);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export class ServerAuthError extends Error {
  status = 401;
  constructor(message: string) {
    super(message);
    this.name = 'ServerAuthError';
  }
}

export function isServerAuthError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof ServerAuthError) return true;
  if (typeof err === 'object' && (err as { status?: unknown }).status === 401) return true;
  return false;
}

async function authedJsonFetch<T = Record<string, unknown>>(
  url: string,
  init: RequestInit = {}
): Promise<T> {
  if (!canUseSameOriginServer()) {
    throw new Error('Server relay is unavailable in offline/static mode.');
  }

  let token = await getCurrentFirebaseIdToken(false);
  if (!token) {
    throw new ServerAuthError('Sign in with Google or Firebase first to continue.');
  }

  const perform = async (bearer: string) =>
    fetch(url, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers || {}),
        Authorization: `Bearer ${bearer}`
      }
    });

  let res = await perform(token);
  if (res.status === 401) {
    const refreshed = await getCurrentFirebaseIdToken(true);
    if (refreshed && refreshed !== token) {
      token = refreshed;
      res = await perform(token);
    }
  }

  if (!isJsonResponse(res)) {
    cachedServerSupported = false;
    cachedServerCheckedAt = Date.now();
    throw new Error('Multiplayer relay server is not available on this host.');
  }

  cachedServerSupported = true;
  cachedServerCheckedAt = Date.now();

  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (res.status === 401) {
    throw new ServerAuthError(data?.error || 'Your session expired — please sign in again.');
  }
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Server request failed (${res.status}).`);
  }
  return data;
}

export function mapServerPlayerToChatProfile(p: ServerOnlinePlayerDto): ChatProfile {
  return {
    userId: p.userId,
    displayName: p.displayName,
    friendCode: p.friendCode,
    avatarId: p.avatarId || 'melon_classic',
    discoverable: Boolean(p.discoverable),
    isOnline: Boolean(p.isOnline),
    lastSeenAt: p.lastSeenAt,
    updatedAt: p.updatedAt
  };
}

export function mapServerInviteToGameInvite(inv: ServerGameInviteDto): GameInvite {
  return {
    id: inv.id,
    fromUid: inv.fromUid,
    fromName: inv.fromName,
    fromAvatarId: inv.fromAvatarId || 'melon_classic',
    toUid: inv.toUid,
    toName: inv.toName,
    participantUids: inv.participantUids,
    gameKind: inv.gameKind,
    gameType: inv.gameType,
    gameTitle: inv.gameTitle,
    roomCode: inv.roomCode,
    status: inv.status,
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt
  };
}

export async function sendServerHeartbeat(params: {
  displayName?: string | null;
  avatarId?: string | null;
  discoverable?: boolean;
  isOnline?: boolean;
}): Promise<ServerInviteSnapshot> {
  const data = await authedJsonFetch<{
    ok: boolean;
    uid: string;
    players?: ServerOnlinePlayerDto[];
    invites?: ServerGameInviteDto[];
    groups?: GroupChat[];
    threads?: ChatThread[];
  }>('/api/invites/heartbeat', {
    method: 'POST',
    body: JSON.stringify({
      displayName: params.displayName ?? undefined,
      avatarId: params.avatarId ?? undefined,
      discoverable: params.discoverable,
      isOnline: params.isOnline !== false
    })
  });

  return {
    players: Array.isArray(data.players)
      ? data.players.map(mapServerPlayerToChatProfile)
      : [],
    invites: Array.isArray(data.invites)
      ? data.invites.map(mapServerInviteToGameInvite)
      : [],
    groups: Array.isArray(data.groups) ? data.groups : [],
    threads: Array.isArray(data.threads) ? data.threads : []
  };
}

export async function fetchServerInviteState(): Promise<ServerInviteSnapshot> {
  const data = await authedJsonFetch<{
    ok: boolean;
    uid: string;
    players?: ServerOnlinePlayerDto[];
    invites?: ServerGameInviteDto[];
    groups?: GroupChat[];
    threads?: ChatThread[];
  }>('/api/invites/state', {
    method: 'GET'
  });

  return {
    players: Array.isArray(data.players)
      ? data.players.map(mapServerPlayerToChatProfile)
      : [],
    invites: Array.isArray(data.invites)
      ? data.invites.map(mapServerInviteToGameInvite)
      : [],
    groups: Array.isArray(data.groups) ? data.groups : [],
    threads: Array.isArray(data.threads) ? data.threads : []
  };
}

export async function sendServerGameInvite(params: {
  fromName: string;
  fromAvatarId: string;
  toUid: string;
  toName: string;
  gameKind: InviteGameKind;
  gameType: InviteGameType;
  gameTitle: string;
  roomCode: string;
}): Promise<{ inviteId: string; inviteIds: string[] }> {
  const data = await authedJsonFetch<{
    ok: boolean;
    inviteId: string;
    inviteIds?: string[];
  }>('/api/invites/send', {
    method: 'POST',
    body: JSON.stringify({
      fromName: params.fromName,
      fromAvatarId: params.fromAvatarId,
      toUid: params.toUid,
      toName: params.toName,
      gameKind: params.gameKind,
      gameType: params.gameType,
      gameTitle: params.gameTitle,
      roomCode: params.roomCode
    })
  });

  return {
    inviteId: String(data.inviteId || ''),
    inviteIds: Array.isArray(data.inviteIds) ? data.inviteIds : []
  };
}

export async function sendServerGroupGameInvites(params: {
  fromName: string;
  fromAvatarId: string;
  targets: Array<{ uid: string; displayName?: string | null }>;
  gameKind: InviteGameKind;
  gameType: InviteGameType;
  gameTitle: string;
  roomCode: string;
}): Promise<{ inviteId: string; inviteIds: string[] }> {
  const data = await authedJsonFetch<{
    ok: boolean;
    inviteId: string;
    inviteIds?: string[];
  }>('/api/invites/send', {
    method: 'POST',
    body: JSON.stringify({
      fromName: params.fromName,
      fromAvatarId: params.fromAvatarId,
      targets: params.targets.map((t) => ({
        uid: t.uid,
        displayName: t.displayName || 'Friend'
      })),
      gameKind: params.gameKind,
      gameType: params.gameType,
      gameTitle: params.gameTitle,
      roomCode: params.roomCode
    })
  });

  return {
    inviteId: String(data.inviteId || ''),
    inviteIds: Array.isArray(data.inviteIds) ? data.inviteIds : []
  };
}

export async function respondServerGameInvite(
  inviteId: string,
  status: 'accepted' | 'declined' | 'cancelled'
): Promise<void> {
  await authedJsonFetch('/api/invites/respond', {
    method: 'POST',
    body: JSON.stringify({ inviteId, status })
  });
}

export async function createServerChessRoom(params: {
  playerId: string;
  playerName: string;
  preferredColor: 'w' | 'b' | 'random';
  timeControlId: string;
  teamMode?: TeamMode;
  fillBots?: boolean;
  primaryBotId?: string;
}): Promise<{ code: string; uid: string }> {
  const data = await authedJsonFetch<{ ok: boolean; code: string; uid: string }>(
    '/api/chess/room',
    {
      method: 'POST',
      body: JSON.stringify(params)
    }
  );
  return {
    code: String(data.code || ''),
    uid: String(data.uid || '')
  };
}

export async function createServerArcadeRoom(params: {
  gameType: ArcadeGameType;
  playerId: string;
  playerName: string;
  preferredSeat: 'p1' | 'p2' | 'random';
  teamMode?: TeamMode;
  fillBots?: boolean;
  primaryBotId?: string;
}): Promise<{ code: string; uid: string }> {
  const data = await authedJsonFetch<{ ok: boolean; code: string; uid: string }>(
    '/api/arcade/room',
    {
      method: 'POST',
      body: JSON.stringify(params)
    }
  );
  return {
    code: String(data.code || ''),
    uid: String(data.uid || '')
  };
}

export async function checkServerChessRoomExists(code: string): Promise<{
  exists: boolean;
  joinable?: boolean;
  moveCount?: number;
}> {
  if (!canUseSameOriginServer()) return { exists: false };
  const cleanCode = String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (cleanCode.length < 4) return { exists: false };

  try {
    const res = await fetch(`/api/chess/room/${encodeURIComponent(cleanCode)}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    if (!res.ok || !isJsonResponse(res)) return { exists: false };
    cachedServerSupported = true;
    cachedServerCheckedAt = Date.now();
    const data = (await res.json()) as {
      exists?: boolean;
      joinable?: boolean;
      moveCount?: number;
    };
    return {
      exists: Boolean(data?.exists),
      joinable: typeof data?.joinable === 'boolean' ? data.joinable : undefined,
      moveCount: typeof data?.moveCount === 'number' ? data.moveCount : undefined
    };
  } catch {
    return { exists: false };
  }
}

export async function checkServerArcadeRoomExists(code: string): Promise<{
  exists: boolean;
  gameType?: string;
  joinable?: boolean;
  moveCount?: number;
}> {
  if (!canUseSameOriginServer()) return { exists: false };
  const cleanCode = String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (cleanCode.length < 4) return { exists: false };

  try {
    const res = await fetch(`/api/arcade/room/${encodeURIComponent(cleanCode)}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store'
    });
    if (!res.ok || !isJsonResponse(res)) return { exists: false };
    cachedServerSupported = true;
    cachedServerCheckedAt = Date.now();
    const data = (await res.json()) as {
      exists?: boolean;
      gameType?: string;
      joinable?: boolean;
      moveCount?: number;
    };
    return {
      exists: Boolean(data?.exists),
      gameType: typeof data?.gameType === 'string' ? data.gameType : undefined,
      joinable: typeof data?.joinable === 'boolean' ? data.joinable : undefined,
      moveCount: typeof data?.moveCount === 'number' ? data.moveCount : undefined
    };
  } catch {
    return { exists: false };
  }
}

// ======================= GROUP CHAT & DIRECT CHAT SERVER RELAY =======================

const serverGroupMessageListeners = new Map<string, Set<(msg: GroupMessage) => void>>();
const serverDirectMessageListeners = new Map<string, Set<(msg: ChatMessage) => void>>();

export function subscribeServerGroupMessages(
  groupId: string,
  onMessage: (msg: GroupMessage) => void
): () => void {
  if (!groupId) return () => {};
  let set = serverGroupMessageListeners.get(groupId);
  if (!set) {
    set = new Set();
    serverGroupMessageListeners.set(groupId, set);
  }
  set.add(onMessage);
  return () => {
    const curr = serverGroupMessageListeners.get(groupId);
    if (curr) {
      curr.delete(onMessage);
      if (curr.size === 0) serverGroupMessageListeners.delete(groupId);
    }
  };
}

export function subscribeServerDirectMessages(
  threadId: string,
  onMessage: (msg: ChatMessage) => void
): () => void {
  if (!threadId) return () => {};
  let set = serverDirectMessageListeners.get(threadId);
  if (!set) {
    set = new Set();
    serverDirectMessageListeners.set(threadId, set);
  }
  set.add(onMessage);
  return () => {
    const curr = serverDirectMessageListeners.get(threadId);
    if (curr) {
      curr.delete(onMessage);
      if (curr.size === 0) serverDirectMessageListeners.delete(threadId);
    }
  };
}

export async function fetchServerGroups(): Promise<GroupChat[]> {
  const data = await authedJsonFetch<{ ok: boolean; groups?: GroupChat[] }>('/api/groups/list', {
    method: 'GET'
  });
  return Array.isArray(data.groups) ? data.groups : [];
}

export async function createServerGroupChat(params: {
  id?: string;
  creator: GroupMemberSummary;
  name: string;
  avatarEmoji?: string;
  invitedMembers: GroupMemberSummary[];
  lastMessageText?: string;
}): Promise<GroupChat> {
  const data = await authedJsonFetch<{ ok: boolean; group: GroupChat }>('/api/groups/create', {
    method: 'POST',
    body: JSON.stringify(params)
  });
  return data.group;
}

export async function fetchServerGroupMessages(groupId: string): Promise<GroupMessage[]> {
  if (!groupId) return [];
  const data = await authedJsonFetch<{ ok: boolean; messages?: GroupMessage[] }>(
    `/api/groups/${encodeURIComponent(groupId)}/messages`,
    { method: 'GET' }
  );
  return Array.isArray(data.messages) ? data.messages : [];
}

export async function sendServerGroupMessage(params: {
  groupId: string;
  senderName: string;
  senderAvatarId: string;
  memberUids: string[];
  members?: GroupMemberSummary[];
  groupName?: string;
  groupEmoji?: string;
  text: string;
  inviteGameKind?: 'chess' | 'arcade' | null;
  inviteGameType?: string | null;
  inviteGameTitle?: string | null;
  inviteRoomCode?: string | null;
  clientMessageId?: string;
}): Promise<{ message: GroupMessage; group: GroupChat }> {
  const data = await authedJsonFetch<{ ok: boolean; message: GroupMessage; group: GroupChat }>(
    `/api/groups/${encodeURIComponent(params.groupId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        senderName: params.senderName,
        senderAvatarId: params.senderAvatarId,
        memberUids: params.memberUids,
        members: params.members,
        groupName: params.groupName,
        groupEmoji: params.groupEmoji,
        text: params.text,
        inviteGameKind: params.inviteGameKind,
        inviteGameType: params.inviteGameType,
        inviteGameTitle: params.inviteGameTitle,
        inviteRoomCode: params.inviteRoomCode,
        clientMessageId: params.clientMessageId
      })
    }
  );
  return { message: data.message, group: data.group };
}

export async function addServerGroupMembers(
  groupId: string,
  members: GroupMemberSummary[],
  actorName?: string
): Promise<GroupMemberSummary[]> {
  const data = await authedJsonFetch<{ ok: boolean; members?: GroupMemberSummary[] }>(
    `/api/groups/${encodeURIComponent(groupId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify({ members, actorName })
    }
  );
  return Array.isArray(data.members) ? data.members : [];
}

export async function removeServerGroupMember(
  groupId: string,
  removeUid: string
): Promise<void> {
  await authedJsonFetch(`/api/groups/${encodeURIComponent(groupId)}/members`, {
    method: 'POST',
    body: JSON.stringify({ removeUid })
  });
}

export async function renameServerGroupChat(
  groupId: string,
  name: string,
  avatarEmoji: string
): Promise<GroupChat> {
  const data = await authedJsonFetch<{ ok: boolean; group: GroupChat }>(
    `/api/groups/${encodeURIComponent(groupId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ name, avatarEmoji })
    }
  );
  return data.group;
}

export async function fetchServerDirectMessages(peerUid: string): Promise<ChatMessage[]> {
  if (!peerUid) return [];
  const data = await authedJsonFetch<{ ok: boolean; messages?: ChatMessage[] }>(
    `/api/chats/${encodeURIComponent(peerUid)}/messages`,
    { method: 'GET' }
  );
  return Array.isArray(data.messages) ? data.messages : [];
}

export async function sendServerDirectMessage(params: {
  peerUid: string;
  peerName: string;
  peerAvatarId: string;
  senderName: string;
  senderAvatarId: string;
  text: string;
  clientMessageId?: string;
}): Promise<{ message: ChatMessage; thread: ChatThread }> {
  const data = await authedJsonFetch<{ ok: boolean; message: ChatMessage; thread: ChatThread }>(
    `/api/chats/${encodeURIComponent(params.peerUid)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        peerName: params.peerName,
        peerAvatarId: params.peerAvatarId,
        senderName: params.senderName,
        senderAvatarId: params.senderAvatarId,
        text: params.text,
        clientMessageId: params.clientMessageId
      })
    }
  );
  return { message: data.message, thread: data.thread };
}

export function subscribeServerInvitesWs(params: {
  uid: string;
  displayName: string;
  avatarId: string;
  discoverable: boolean;
  onSync: (snapshot: ServerInviteSnapshot) => void;
}): () => void {
  if (!canUseSameOriginServer() || !params.uid) {
    return () => {};
  }

  let disposed = false;
  let ws: WebSocket | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelayMs = 2500;
  let handshakeFailures = 0;

  const clearTimers = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = () => {
    if (disposed) return;
    if (typeof WebSocket === 'undefined') return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/invites`;
    let openedOnce = false;
    let retriedAuth = false;

    try {
      const sock = new WebSocket(url);
      ws = sock;

      const sendAuth = async (forceRefresh: boolean) => {
        if (disposed || sock.readyState !== WebSocket.OPEN) return;
        const token = await getCurrentFirebaseIdToken(forceRefresh);
        if (!token || disposed || sock.readyState !== WebSocket.OPEN) return;
        sock.send(
          JSON.stringify({
            type: 'auth',
            token,
            displayName: params.displayName,
            avatarId: params.avatarId,
            discoverable: params.discoverable
          })
        );
      };

      sock.onopen = () => {
        openedOnce = true;
        handshakeFailures = 0;
        reconnectDelayMs = 2500;
        void sendAuth(false);
        pingTimer = setInterval(() => {
          if (sock.readyState === WebSocket.OPEN) {
            try {
              sock.send(JSON.stringify({ type: 'ping' }));
            } catch {}
          }
        }, 25_000);
      };

      sock.onmessage = (ev) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(ev.data || '')) as {
            type?: string;
            players?: ServerOnlinePlayerDto[];
            invites?: ServerGameInviteDto[];
            groups?: GroupChat[];
            threads?: ChatThread[];
            groupId?: string;
            threadId?: string;
            message?: unknown;
          };
          if (msg.type === 'invites:sync') {
            params.onSync({
              players: Array.isArray(msg.players)
                ? msg.players.map(mapServerPlayerToChatProfile)
                : [],
              invites: Array.isArray(msg.invites)
                ? msg.invites.map(mapServerInviteToGameInvite)
                : [],
              groups: Array.isArray(msg.groups) ? msg.groups : [],
              threads: Array.isArray(msg.threads) ? msg.threads : []
            });
          } else if (msg.type === 'group:message' && msg.groupId && msg.message) {
            const listeners = serverGroupMessageListeners.get(msg.groupId);
            if (listeners) {
              for (const cb of listeners) {
                try {
                  cb(msg.message as GroupMessage);
                } catch {}
              }
            }
          } else if (msg.type === 'chat:message' && msg.threadId && msg.message) {
            const listeners = serverDirectMessageListeners.get(msg.threadId);
            if (listeners) {
              for (const cb of listeners) {
                try {
                  cb(msg.message as ChatMessage);
                } catch {}
              }
            }
          } else if (msg.type === 'auth:error' && !retriedAuth) {
            retriedAuth = true;
            void sendAuth(true);
          }
        } catch {}
      };

      sock.onclose = () => {
        clearTimers();
        if (ws === sock) ws = null;
        if (disposed) return;

        if (!openedOnce) {
          handshakeFailures += 1;
          if (handshakeFailures >= 3) {
            return;
          }
        }

        const delay = reconnectDelayMs;
        reconnectDelayMs = Math.min(15_000, Math.round(reconnectDelayMs * 1.6));
        reconnectTimer = setTimeout(() => {
          connect();
        }, delay);
      };

      sock.onerror = () => {
        try {
          sock.close();
        } catch {}
      };
    } catch {
      handshakeFailures += 1;
      if (handshakeFailures < 3 && !disposed) {
        reconnectTimer = setTimeout(connect, reconnectDelayMs);
      }
    }
  };

  void checkSameOriginServerSupported(false).then((supported) => {
    if (!disposed && supported) {
      connect();
    }
  });

  return () => {
    disposed = true;
    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch {}
      ws = null;
    }
  };
}
