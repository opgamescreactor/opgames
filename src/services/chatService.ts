import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import {
  auth,
  db,
  formatFriendlyFirestoreError,
  handleFirestoreError,
  isFirestoreQuotaCooldownActive,
  isFirestoreQuotaError,
  markFirestoreQuotaCooldown,
  OperationType,
  withFirestoreNetworkRecovery
} from './firebase';

import { clampUtf8Bytes } from '../utils/teamModes';
import {
  addServerGroupMembers,
  checkSameOriginServerSupported,
  createServerGroupChat,
  fetchServerDirectMessages,
  fetchServerGroupMessages,
  removeServerGroupMember,
  renameServerGroupChat,
  sendServerDirectMessage,
  sendServerGroupMessage,
  subscribeServerDirectMessages,
  subscribeServerGroupMessages
} from './serverRelay';

const CHAT_PROFILES_COLLECTION = 'chatProfiles';
const CHAT_THREADS_COLLECTION = 'chatThreads';
const GROUP_CHATS_COLLECTION = 'groupChats';
const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DISCOVERABLE_PREF_KEY = 'owen_chat_discoverable';
const ONLINE_FRESHNESS_MS = 14 * 60 * 1000;
const PRESENCE_SYNC_COOLDOWN_MS = 90 * 1000;
const DIRECTORY_CACHE_TTL_MS = 20 * 1000;
const DIRECTORY_STORAGE_KEY = 'owen_dir_cache_v1';
const CONTACTS_STORAGE_PREFIX = 'owen_contacts_cache_v1_';
const THREADS_STORAGE_PREFIX = 'owen_threads_cache_v1_';
const GROUPS_STORAGE_PREFIX = 'owen_groups_cache_v1_';
const GROUP_MSGS_STORAGE_PREFIX = 'owen_grp_msgs_v1_';
const THREAD_MSGS_STORAGE_PREFIX = 'owen_thr_msgs_v1_';

function readLocalCache<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalCache(key: string, value: unknown): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

// Tracks threadIds/groupIds confirmed to exist in Firestore so sends skip blocking pre-read RPCs
const knownExistingThreads = new Set<string>();
const knownExistingGroups = new Set<string>();
const knownChatProfileExists = new Set<string>();
let lastPresenceSyncMs = 0;
let lastPresenceSignature = '';

export function hasKnownChatProfile(uid: string): boolean {
  return knownChatProfileExists.has(uid);
}

const initialDirCache = readLocalCache<{ fetchedAt?: number; list?: ChatProfile[] } | null>(
  DIRECTORY_STORAGE_KEY,
  null
);
let cachedDirectoryProfiles: ChatProfile[] = Array.isArray(initialDirCache?.list)
  ? initialDirCache!.list!
  : [];
// Start at 0 on fresh boot so first directory load always queries live online statuses
let cachedDirectoryFetchedAt = 0;
let inflightDirectoryFetch: Promise<ChatProfile[]> | null = null;

export function getCachedDirectoryProfiles(): ChatProfile[] {
  return cachedDirectoryProfiles;
}

export function createChatMessageId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createGroupChatId(): string {
  return `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface ChatProfile {
  userId: string;
  displayName: string;
  friendCode: string;
  avatarId: string;
  discoverable: boolean;
  isOnline: boolean;
  lastSeenAt: unknown;
  updatedAt: unknown;
}

export interface UserContact {
  contactUid: string;
  displayName: string;
  friendCode: string;
  avatarId: string;
  nickname?: string | null;
  addedAt: unknown;
}

export interface ChatThread {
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
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  senderUid: string;
  senderName: string;
  senderAvatarId: string;
  participantUids: [string, string];
  text: string;
  createdAt: unknown;
}

export interface GroupMemberSummary {
  uid: string;
  displayName: string;
  avatarId: string;
  friendCode: string | null;
}

export interface GroupChat {
  id: string;
  name: string;
  avatarEmoji: string;
  creatorUid: string;
  memberUids: string[];
  members: GroupMemberSummary[];
  lastMessageText: string;
  lastMessageSenderUid: string | null;
  lastMessageSenderName: string | null;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface GroupMessage {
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
  createdAt: unknown;
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  return (
    e.code === 'permission-denied' ||
    (typeof e.message === 'string' &&
      e.message.toLowerCase().includes('missing or insufficient permissions'))
  );
}

export function deriveFriendCode(uid: string): string {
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

export function getDiscoverablePreference(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    return localStorage.getItem(DISCOVERABLE_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setDiscoverablePreference(discoverable: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    localStorage.setItem(DISCOVERABLE_PREF_KEY, String(discoverable));
  } catch {}
}

export function timestampToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isNaN(t) ? 0 : t;
  }
  if (typeof val === 'object') {
    const ts = val as { toMillis?: () => number; seconds?: number };
    if (typeof ts.toMillis === 'function') {
      try {
        return ts.toMillis();
      } catch {
        return 0;
      }
    }
    if (typeof ts.seconds === 'number') {
      return ts.seconds * 1000;
    }
  }
  return 0;
}

export function isProfileOnlineNow(
  profile: Pick<ChatProfile, 'isOnline' | 'lastSeenAt'> & { updatedAt?: unknown }
): boolean {
  if (!profile.isOnline) return false;
  const lastSeenMs = timestampToMs(profile.lastSeenAt);
  const updatedMs = timestampToMs(profile.updatedAt);
  const ms = Math.max(lastSeenMs, updatedMs);
  if (!ms) return true; // serverTimestamp pending locally
  return Date.now() - ms < ONLINE_FRESHNESS_MS;
}

export function formatChatTimestamp(val: unknown): string {
  const ms = timestampToMs(val);
  if (!ms) return 'Now';
  try {
    const d = new Date(ms);
    const diffMs = Date.now() - ms;
    if (diffMs < 60_000) return 'Just now';
    const isToday = new Date().toDateString() === d.toDateString();
    if (isToday) {
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export function getCanonicalThreadMeta(uid1: string, uid2: string): {
  threadId: string;
  userAUid: string;
  userBUid: string;
  participantUids: [string, string];
} {
  const sorted = [uid1, uid2].sort();
  const userAUid = sorted[0];
  const userBUid = sorted[1];
  return {
    threadId: `${userAUid}_${userBUid}`,
    userAUid,
    userBUid,
    participantUids: [userAUid, userBUid]
  };
}

function sanitizeDisplayName(name: string | null | undefined, fallbackUid: string): string {
  return clampUtf8Bytes(name, 64, `Player_${fallbackUid.slice(0, 5)}`);
}

function sanitizeAvatarId(avatarId: string | null | undefined): string {
  return clampUtf8Bytes(avatarId, 64, 'melon_classic');
}

function sanitizeFriendCodeOrNull(raw: unknown, uid: string): string | null {
  const clean = typeof raw === 'string'
    ? raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16)
    : '';
  if (clean.length >= 4 && /^[A-Z0-9-]+$/.test(clean)) return clean;
  return deriveFriendCode(uid);
}

export async function syncMyChatProfile(params: {
  uid: string;
  displayName?: string | null;
  avatarId?: string | null;
  isOnline: boolean;
  discoverable?: boolean;
  force?: boolean;
}): Promise<ChatProfile | null> {
  if (!auth.currentUser || auth.currentUser.uid !== params.uid) {
    return null;
  }
  if (isFirestoreQuotaCooldownActive()) {
    return null;
  }

  const uid = params.uid;
  const path = `${CHAT_PROFILES_COLLECTION}/${uid}`;
  const ref = doc(db, CHAT_PROFILES_COLLECTION, uid);
  const friendCode = deriveFriendCode(uid);
  const discoverable =
    typeof params.discoverable === 'boolean'
      ? params.discoverable
      : getDiscoverablePreference();

  const cleanName = sanitizeDisplayName(params.displayName, uid);
  const cleanAvatar = sanitizeAvatarId(params.avatarId);
  const sig = `${uid}|${cleanName}|${cleanAvatar}|${discoverable}|${params.isOnline}`;
  const now = Date.now();

  if (
    !params.force &&
    knownChatProfileExists.has(uid) &&
    sig === lastPresenceSignature &&
    now - lastPresenceSyncMs < PRESENCE_SYNC_COOLDOWN_MS
  ) {
    return null;
  }

  const payload = {
    userId: uid,
    displayName: cleanName,
    friendCode,
    avatarId: cleanAvatar,
    discoverable,
    isOnline: params.isOnline,
    lastSeenAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    if (knownChatProfileExists.has(uid)) {
      try {
        await withFirestoreNetworkRecovery(() =>
          updateDoc(ref, {
            displayName: payload.displayName,
            friendCode: payload.friendCode,
            avatarId: payload.avatarId,
            discoverable: payload.discoverable,
            isOnline: payload.isOnline,
            lastSeenAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );
      } catch (updErr) {
        const code = (updErr as { code?: string } | null)?.code;
        if (code === 'not-found') {
          knownChatProfileExists.delete(uid);
          await withFirestoreNetworkRecovery(() => setDoc(ref, payload));
          knownChatProfileExists.add(uid);
        } else {
          throw updErr;
        }
      }
    } else {
      const existingSnap = await withFirestoreNetworkRecovery(() => getDoc(ref));
      if (existingSnap.exists()) {
        await withFirestoreNetworkRecovery(() =>
          updateDoc(ref, {
            displayName: payload.displayName,
            friendCode: payload.friendCode,
            avatarId: payload.avatarId,
            discoverable: payload.discoverable,
            isOnline: payload.isOnline,
            lastSeenAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          })
        );
      } else {
        await withFirestoreNetworkRecovery(() => setDoc(ref, payload));
      }
      knownChatProfileExists.add(uid);
    }

    lastPresenceSignature = sig;
    lastPresenceSyncMs = Date.now();

    return {
      ...payload,
      lastSeenAt: Date.now(),
      updatedAt: Date.now()
    };
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      return null;
    }
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    console.warn('syncMyChatProfile warning:', err);
    return null;
  }
}

export async function setMyChatOffline(uid: string): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid || isFirestoreQuotaCooldownActive()) return;
  const ref = doc(db, CHAT_PROFILES_COLLECTION, uid);
  try {
    await updateDoc(ref, {
      isOnline: false,
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch {
    // Non-fatal offline cleanup during sign-out
  }
}

/**
 * Fetches discoverable profiles (plus any added contacts missing from the first 100)
 * using short-TTL caching and automatic Firestore network recovery.
 */
export async function fetchDiscoverableProfilesCached(
  force = false,
  contactUids: string[] = []
): Promise<ChatProfile[]> {
  if (!auth.currentUser) {
    return [];
  }
  if (
    !force &&
    cachedDirectoryFetchedAt > 0 &&
    cachedDirectoryProfiles.length > 0 &&
    Date.now() - cachedDirectoryFetchedAt < DIRECTORY_CACHE_TTL_MS
  ) {
    return cachedDirectoryProfiles;
  }
  if (isFirestoreQuotaCooldownActive()) {
    return cachedDirectoryProfiles;
  }
  if (!force && inflightDirectoryFetch) {
    return inflightDirectoryFetch;
  }

  const runFetch = async (): Promise<ChatProfile[]> => {
    const q = query(
      collection(db, CHAT_PROFILES_COLLECTION),
      where('discoverable', '==', true),
      limit(100)
    );

    try {
      const snapshot = await withFirestoreNetworkRecovery(() => getDocs(q));
      const byUid = new Map<string, ChatProfile>();
      for (const d of snapshot.docs) {
        const prof = d.data() as ChatProfile;
        if (prof?.userId) byUid.set(prof.userId, prof);
      }

      // Fetch any added contacts that weren't in the top 100 list (silently skipping private/missing ones)
      const missingContacts = contactUids
        .filter(
          uid =>
            Boolean(uid) &&
            uid !== auth.currentUser?.uid &&
            !byUid.has(uid) &&
            /^[a-zA-Z0-9_-]{1,128}$/.test(uid)
        )
        .slice(0, 20);

      if (missingContacts.length > 0) {
        const contactSnaps = await Promise.allSettled(
          missingContacts.map(uid => getDoc(doc(db, CHAT_PROFILES_COLLECTION, uid)))
        );
        for (const res of contactSnaps) {
          if (res.status === 'fulfilled' && res.value.exists()) {
            const prof = res.value.data() as ChatProfile;
            if (prof?.userId) byUid.set(prof.userId, prof);
          }
        }
      }

      const list = Array.from(byUid.values());
      list.sort((a, b) => {
        const aOnline = isProfileOnlineNow(a) ? 1 : 0;
        const bOnline = isProfileOnlineNow(b) ? 1 : 0;
        if (aOnline !== bOnline) return bOnline - aOnline;
        return (
          Math.max(timestampToMs(b.lastSeenAt), timestampToMs(b.updatedAt)) -
          Math.max(timestampToMs(a.lastSeenAt), timestampToMs(a.updatedAt))
        );
      });

      cachedDirectoryProfiles = list;
      cachedDirectoryFetchedAt = Date.now();
      writeLocalCache(DIRECTORY_STORAGE_KEY, {
        fetchedAt: cachedDirectoryFetchedAt,
        list: list.slice(0, 50)
      });
      return list;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        return cachedDirectoryProfiles;
      }
      if (isPermissionDeniedError(err)) {
        handleFirestoreError(err, OperationType.LIST, CHAT_PROFILES_COLLECTION);
      }
      throw err;
    }
  };

  if (force) {
    return runFetch();
  }

  inflightDirectoryFetch = runFetch().finally(() => {
    inflightDirectoryFetch = null;
  });
  return inflightDirectoryFetch;
}

export function subscribeDiscoverableProfiles(
  onUpdate: (profiles: ChatProfile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser) {
    onUpdate([]);
    return () => {};
  }

  let active = true;
  void fetchDiscoverableProfilesCached(false)
    .then((list) => {
      if (active) onUpdate(list);
    })
    .catch((err) => {
      if (active) onError?.(err instanceof Error ? err : new Error(String(err)));
    });

  return () => {
    active = false;
  };
}

export function subscribeMyContacts(
  myUid: string,
  onUpdate: (contacts: UserContact[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== myUid) {
    onUpdate([]);
    return () => {};
  }

  const cacheKey = `${CONTACTS_STORAGE_PREFIX}${myUid}`;
  const localExtraKey = `${CONTACTS_STORAGE_PREFIX}local_${myUid}`;
  const mergeWithLocal = (fsList: UserContact[]): UserContact[] => {
    const localExtra = readLocalCache<UserContact[]>(localExtraKey, []);
    const map = new Map<string, UserContact>();
    for (const c of fsList) {
      if (c?.contactUid) map.set(c.contactUid, c);
    }
    for (const c of localExtra) {
      if (c?.contactUid && !map.has(c.contactUid)) map.set(c.contactUid, c);
    }
    const merged = Array.from(map.values());
    merged.sort((a, b) =>
      (a.nickname || a.displayName || '').localeCompare(b.nickname || b.displayName || '')
    );
    return merged;
  };

  const cachedContacts = mergeWithLocal(readLocalCache<UserContact[]>(cacheKey, []));
  if (cachedContacts.length > 0) {
    onUpdate(cachedContacts);
  }
  if (isFirestoreQuotaCooldownActive()) {
    onError?.(new Error('Daily cloud database quota reached — showing cached friends.'));
    return () => {};
  }

  const path = `users/${myUid}/contacts`;
  const coll = query(collection(db, 'users', myUid, 'contacts'), limit(50));

  return onSnapshot(
    coll,
    (snapshot) => {
      const list = snapshot.docs.map((d) => d.data() as UserContact);
      writeLocalCache(cacheKey, list);
      onUpdate(mergeWithLocal(list));
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        onError?.(new Error(formatFriendlyFirestoreError(err)));
        return;
      }
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          onError?.(wrapped as Error);
        }
      } else {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export async function addFriendContact(
  myUid: string,
  target: Pick<ChatProfile, 'userId' | 'displayName' | 'friendCode' | 'avatarId'>
): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== myUid) {
    throw new Error('Sign in to Firebase first to add friends.');
  }
  if (!target.userId || target.userId === myUid) {
    throw new Error('You cannot add yourself as a friend.');
  }

  const saveLocalContact = () => {
    const localExtraKey = `${CONTACTS_STORAGE_PREFIX}local_${myUid}`;
    const existingLocal = readLocalCache<UserContact[]>(localExtraKey, []);
    const nextEntry: UserContact = {
      contactUid: target.userId,
      displayName: sanitizeDisplayName(target.displayName, target.userId),
      friendCode: target.friendCode || deriveFriendCode(target.userId),
      avatarId: sanitizeAvatarId(target.avatarId),
      addedAt: Date.now()
    };
    const nextList = [
      nextEntry,
      ...existingLocal.filter((c) => c.contactUid !== target.userId)
    ].slice(0, 50);
    writeLocalCache(localExtraKey, nextList);
  };

  if (isFirestoreQuotaCooldownActive()) {
    saveLocalContact();
    return;
  }

  const path = `users/${myUid}/contacts/${target.userId}`;
  const ref = doc(db, 'users', myUid, 'contacts', target.userId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        displayName: sanitizeDisplayName(target.displayName, target.userId),
        friendCode: target.friendCode || deriveFriendCode(target.userId),
        avatarId: sanitizeAvatarId(target.avatarId)
      });
    } else {
      await setDoc(ref, {
        contactUid: target.userId,
        displayName: sanitizeDisplayName(target.displayName, target.userId),
        friendCode: target.friendCode || deriveFriendCode(target.userId),
        avatarId: sanitizeAvatarId(target.avatarId),
        addedAt: serverTimestamp()
      });
    }
    saveLocalContact();
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      saveLocalContact();
      return;
    }
    if (isPermissionDeniedError(err)) {
      // Peer may exist on server relay directory without a Firestore profile doc; save locally so friend actions work seamlessly
      saveLocalContact();
      return;
    }
    throw err;
  }
}

export async function removeFriendContact(myUid: string, contactUid: string): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== myUid) return;
  const localExtraKey = `${CONTACTS_STORAGE_PREFIX}local_${myUid}`;
  const existingLocal = readLocalCache<UserContact[]>(localExtraKey, []);
  writeLocalCache(
    localExtraKey,
    existingLocal.filter((c) => c.contactUid !== contactUid)
  );
  if (isFirestoreQuotaCooldownActive()) return;
  const path = `users/${myUid}/contacts/${contactUid}`;
  const ref = doc(db, 'users', myUid, 'contacts', contactUid);
  try {
    await deleteDoc(ref);
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      return;
    }
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
    throw err;
  }
}

export async function findChatProfileByCodeOrUid(
  rawQuery: string,
  directory: ChatProfile[]
): Promise<ChatProfile | null> {
  const clean = String(rawQuery || '').trim();
  if (!clean) return null;

  const upperCode = clean.toUpperCase();
  const normalizedCode = upperCode.replace(/[^A-Z0-9]/g, '');

  const matchInList = (list: ChatProfile[]) =>
    list.find((p) => {
      const pCode = (p.friendCode || '').toUpperCase();
      const pNorm = pCode.replace(/[^A-Z0-9]/g, '');
      return (
        p.userId === clean ||
        pCode === upperCode ||
        (normalizedCode.length >= 4 && pNorm === normalizedCode)
      );
    });

  const fromDirectory = matchInList(directory);
  if (fromDirectory) return fromDirectory;

  // Try refreshing directory once if lookup didn't hit local list
  if (auth.currentUser && !isFirestoreQuotaCooldownActive()) {
    try {
      const freshDir = await fetchDiscoverableProfilesCached(true);
      const fromFresh = matchInList(freshDir);
      if (fromFresh) return fromFresh;
    } catch {}
  }

  if (/^[a-zA-Z0-9_-]{12,128}$/.test(clean) && auth.currentUser && !isFirestoreQuotaCooldownActive()) {
    const path = `${CHAT_PROFILES_COLLECTION}/${clean}`;
    try {
      const snap = await getDoc(doc(db, CHAT_PROFILES_COLLECTION, clean));
      if (snap.exists()) {
        return snap.data() as ChatProfile;
      }
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
      } else if (isPermissionDeniedError(err)) {
        handleFirestoreError(err, OperationType.GET, path);
      }
    }
  }

  return null;
}

export function subscribeMyChatThreads(
  myUid: string,
  onUpdate: (threads: ChatThread[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== myUid) {
    onUpdate([]);
    return () => {};
  }

  const cacheKey = `${THREADS_STORAGE_PREFIX}${myUid}`;
  const cachedThreads = readLocalCache<ChatThread[]>(cacheKey, []);
  if (cachedThreads.length > 0) {
    onUpdate(cachedThreads);
  }
  if (isFirestoreQuotaCooldownActive()) {
    onError?.(new Error('Daily cloud database quota reached — showing cached chats.'));
    return () => {};
  }

  const q = query(
    collection(db, CHAT_THREADS_COLLECTION),
    where('participantUids', 'array-contains', myUid),
    limit(25)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const t = d.data() as ChatThread;
        if (t?.threadId) knownExistingThreads.add(t.threadId);
        return t;
      });
      list.sort((a, b) => timestampToMs(b.updatedAt) - timestampToMs(a.updatedAt));
      writeLocalCache(cacheKey, list);
      onUpdate(list);
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        onError?.(new Error(formatFriendlyFirestoreError(err)));
        return;
      }
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, CHAT_THREADS_COLLECTION);
        } catch (wrapped) {
          onError?.(wrapped as Error);
        }
      } else {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export function subscribeThreadMessages(
  threadId: string,
  myUid: string,
  onUpdate: (messages: ChatMessage[]) => void,
  onError?: (err: Error) => void,
  peerUid?: string
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== myUid || !threadId) {
    onUpdate([]);
    return () => {};
  }

  const cacheKey = `${THREAD_MSGS_STORAGE_PREFIX}${threadId}`;
  let fsMsgs: ChatMessage[] = [];
  let srvMsgs: ChatMessage[] = [];

  const emitMerged = () => {
    const map = new Map<string, ChatMessage>();
    for (const m of readLocalCache<ChatMessage[]>(cacheKey, [])) {
      if (m?.id) map.set(m.id, m);
    }
    for (const m of fsMsgs) {
      if (m?.id) map.set(m.id, m);
    }
    for (const m of srvMsgs) {
      if (m?.id) map.set(m.id, m);
    }
    const merged = Array.from(map.values()).sort(
      (a, b) => timestampToMs(a.createdAt) - timestampToMs(b.createdAt)
    );
    writeLocalCache(cacheKey, merged.slice(-80));
    onUpdate(merged);
  };

  emitMerged();

  let unsubWs = () => {};
  if (peerUid) {
    unsubWs = subscribeServerDirectMessages(threadId, (msg) => {
      srvMsgs = [...srvMsgs.filter((m) => m.id !== msg.id), msg];
      emitMerged();
    });
    void checkSameOriginServerSupported(false).then((supported) => {
      if (!supported) return;
      void fetchServerDirectMessages(peerUid)
        .then((list) => {
          srvMsgs = list;
          emitMerged();
        })
        .catch(() => {});
    });
  }

  if (isFirestoreQuotaCooldownActive()) {
    return () => {
      unsubWs();
    };
  }

  const path = `${CHAT_THREADS_COLLECTION}/${threadId}/messages`;
  const q = query(
    collection(db, CHAT_THREADS_COLLECTION, threadId, 'messages'),
    where('participantUids', 'array-contains', myUid),
    limit(60)
  );

  const unsubFs = onSnapshot(
    q,
    (snapshot) => {
      fsMsgs = snapshot.docs.map((d) => d.data() as ChatMessage);
      emitMerged();
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        return;
      }
      if (isPermissionDeniedError(err)) {
        // Server relay subscription stays active; avoid breaking UI on missing Firestore thread doc
        console.warn('Firestore direct messages fallback:', path, err);
        return;
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );

  return () => {
    unsubFs();
    unsubWs();
  };
}

export async function openOrCreateDirectThread(params: {
  myProfile: Pick<ChatProfile, 'userId' | 'displayName' | 'avatarId'>;
  targetProfile: Pick<ChatProfile, 'userId' | 'displayName' | 'avatarId'>;
}): Promise<string> {
  const { myProfile, targetProfile } = params;
  if (!auth.currentUser || auth.currentUser.uid !== myProfile.userId) {
    throw new Error('Sign in to Firebase first to open a chat.');
  }
  if (myProfile.userId === targetProfile.userId) {
    throw new Error('Cannot open a chat with yourself.');
  }

  const meta = getCanonicalThreadMeta(myProfile.userId, targetProfile.userId);
  if (knownExistingThreads.has(meta.threadId) || isFirestoreQuotaCooldownActive()) {
    return meta.threadId;
  }

  const threadRef = doc(db, CHAT_THREADS_COLLECTION, meta.threadId);

  const isMeA = meta.userAUid === myProfile.userId;
  const userA = isMeA ? myProfile : targetProfile;
  const userB = isMeA ? targetProfile : myProfile;

  try {
    const snap = await getDoc(threadRef);
    if (!snap.exists()) {
      await setDoc(threadRef, {
        threadId: meta.threadId,
        userAUid: meta.userAUid,
        userBUid: meta.userBUid,
        participantUids: meta.participantUids,
        userAName: sanitizeDisplayName(userA.displayName, meta.userAUid),
        userBName: sanitizeDisplayName(userB.displayName, meta.userBUid),
        userAAvatarId: sanitizeAvatarId(userA.avatarId),
        userBAvatarId: sanitizeAvatarId(userB.avatarId),
        lastMessageText: '',
        lastMessageSenderUid: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    knownExistingThreads.add(meta.threadId);
    return meta.threadId;
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      return meta.threadId;
    }
    if (isPermissionDeniedError(err)) {
      // Peer may only be registered on the live server directory; direct messages still deliver via server relay
      if (await checkSameOriginServerSupported(false)) {
        return meta.threadId;
      }
      handleFirestoreError(err, OperationType.WRITE, `${CHAT_THREADS_COLLECTION}/${meta.threadId}`);
    }
    throw err;
  }
}

export async function sendDirectMessage(params: {
  myProfile: Pick<ChatProfile, 'userId' | 'displayName' | 'avatarId'>;
  targetProfile: Pick<ChatProfile, 'userId' | 'displayName' | 'avatarId'>;
  text: string;
  clientMessageId?: string;
}): Promise<string> {
  const cleanText = clampUtf8Bytes(params.text, 1000, '');
  if (!cleanText) return '';

  const { myProfile, targetProfile } = params;
  if (!auth.currentUser || auth.currentUser.uid !== myProfile.userId) {
    throw new Error('Sign in to Firebase first to send messages.');
  }
  if (myProfile.userId === targetProfile.userId) {
    throw new Error('Cannot send a message to yourself.');
  }

  const meta = getCanonicalThreadMeta(myProfile.userId, targetProfile.userId);
  const threadRef = doc(db, CHAT_THREADS_COLLECTION, meta.threadId);
  const messageId = params.clientMessageId || createChatMessageId();
  const messageRef = doc(db, CHAT_THREADS_COLLECTION, meta.threadId, 'messages', messageId);

  const isMeA = meta.userAUid === myProfile.userId;
  const userA = isMeA ? myProfile : targetProfile;
  const userB = isMeA ? targetProfile : myProfile;

  const previewText = clampUtf8Bytes(cleanText, 300, 'Message');
  const userAName = sanitizeDisplayName(userA.displayName, meta.userAUid);
  const userBName = sanitizeDisplayName(userB.displayName, meta.userBUid);
  const userAAvatarId = sanitizeAvatarId(userA.avatarId);
  const userBAvatarId = sanitizeAvatarId(userB.avatarId);

  const sendViaServer = async () => {
    await sendServerDirectMessage({
      peerUid: targetProfile.userId,
      peerName: sanitizeDisplayName(targetProfile.displayName, targetProfile.userId),
      peerAvatarId: sanitizeAvatarId(targetProfile.avatarId),
      senderName: sanitizeDisplayName(myProfile.displayName, myProfile.userId),
      senderAvatarId: sanitizeAvatarId(myProfile.avatarId),
      text: cleanText,
      clientMessageId: messageId
    });
    return messageId;
  };

  if (isFirestoreQuotaCooldownActive()) {
    return await sendViaServer();
  }

  const messagePayload = {
    id: messageId,
    threadId: meta.threadId,
    senderUid: myProfile.userId,
    senderName: sanitizeDisplayName(myProfile.displayName, myProfile.userId),
    senderAvatarId: sanitizeAvatarId(myProfile.avatarId),
    participantUids: meta.participantUids,
    text: cleanText,
    createdAt: serverTimestamp()
  };

  const path = `${CHAT_THREADS_COLLECTION}/${meta.threadId}/messages/${messageId}`;

  const commitAsUpdate = async () => {
    const batch = writeBatch(db);
    batch.update(threadRef, {
      userAName,
      userBName,
      userAAvatarId,
      userBAvatarId,
      lastMessageText: previewText,
      lastMessageSenderUid: myProfile.userId,
      updatedAt: serverTimestamp()
    });
    batch.set(messageRef, messagePayload);
    await batch.commit();
  };

  const commitWithExistenceCheck = async () => {
    const existingThreadSnap = await getDoc(threadRef);
    const batch = writeBatch(db);

    if (existingThreadSnap.exists()) {
      batch.update(threadRef, {
        userAName,
        userBName,
        userAAvatarId,
        userBAvatarId,
        lastMessageText: previewText,
        lastMessageSenderUid: myProfile.userId,
        updatedAt: serverTimestamp()
      });
    } else {
      batch.set(threadRef, {
        threadId: meta.threadId,
        userAUid: meta.userAUid,
        userBUid: meta.userBUid,
        participantUids: meta.participantUids,
        userAName,
        userBName,
        userAAvatarId,
        userBAvatarId,
        lastMessageText: previewText,
        lastMessageSenderUid: myProfile.userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    batch.set(messageRef, messagePayload);
    await batch.commit();
    knownExistingThreads.add(meta.threadId);
  };

  try {
    if (knownExistingThreads.has(meta.threadId)) {
      try {
        await commitAsUpdate();
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === 'not-found') {
          knownExistingThreads.delete(meta.threadId);
          await commitWithExistenceCheck();
        } else {
          throw err;
        }
      }
    } else {
      await commitWithExistenceCheck();
    }

    // Best-effort mirror to live server relay so peers on server relay also get instant delivery
    void sendViaServer().catch(() => {});
    return messageId;
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      return await sendViaServer();
    }
    if (isPermissionDeniedError(err)) {
      if (await checkSameOriginServerSupported(false)) {
        return await sendViaServer();
      }
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}

// ======================= GROUP CHATS & MESSAGING =======================

function sanitizeGroupMembers(rawMembers: GroupMemberSummary[]): {
  members: GroupMemberSummary[];
  memberUids: string[];
} {
  const map = new Map<string, GroupMemberSummary>();
  for (const m of rawMembers) {
    const uid = String(m?.uid || '').trim();
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) continue;
    if (uid.startsWith('local_') || uid.startsWith('guest_')) continue;
    if (map.size >= 12) break;
    map.set(uid, {
      uid,
      displayName: sanitizeDisplayName(m.displayName, uid),
      avatarId: sanitizeAvatarId(m.avatarId),
      friendCode: sanitizeFriendCodeOrNull(m.friendCode, uid)
    });
  }
  const members = Array.from(map.values());
  return {
    members,
    memberUids: members.map((m) => m.uid)
  };
}

export async function createGroupChat(params: {
  creator: GroupMemberSummary;
  name: string;
  avatarEmoji?: string;
  invitedMembers: GroupMemberSummary[];
}): Promise<GroupChat> {
  if (!auth.currentUser || auth.currentUser.uid !== params.creator.uid) {
    throw new Error('Sign in with Firebase first to create a group chat.');
  }

  const cleanName = clampUtf8Bytes(params.name, 48, '');
  if (!cleanName) {
    throw new Error('Enter a name for your group chat.');
  }
  const cleanEmoji = clampUtf8Bytes(params.avatarEmoji, 16, '🍉');

  const { members, memberUids } = sanitizeGroupMembers([
    params.creator,
    ...params.invitedMembers
  ]);

  if (memberUids.length < 2) {
    throw new Error('Select at least 1 other friend or online player to start a group.');
  }

  const creatorName = sanitizeDisplayName(params.creator.displayName, params.creator.uid);
  const createdPreviewText = clampUtf8Bytes(`${creatorName} created the group`, 300, 'Group created');

  const createViaServer = async (idOverride?: string) =>
    createServerGroupChat({
      id: idOverride,
      creator: members[0],
      name: cleanName,
      avatarEmoji: cleanEmoji,
      invitedMembers: members.slice(1),
      lastMessageText: createdPreviewText
    });

  if (isFirestoreQuotaCooldownActive()) {
    return await createViaServer();
  }

  const groupId = createGroupChatId();
  const groupRef = doc(db, GROUP_CHATS_COLLECTION, groupId);
  const path = `${GROUP_CHATS_COLLECTION}/${groupId}`;

  const payload = {
    id: groupId,
    name: cleanName,
    avatarEmoji: cleanEmoji,
    creatorUid: params.creator.uid,
    memberUids,
    members,
    lastMessageText: createdPreviewText,
    lastMessageSenderUid: params.creator.uid,
    lastMessageSenderName: creatorName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    await setDoc(groupRef, payload);
    knownExistingGroups.add(groupId);
    // Best-effort mirror so members connected over server relay receive it right away
    void createViaServer(groupId).catch(() => {});
    return {
      ...payload,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      return await createViaServer();
    }
    if (isPermissionDeniedError(err)) {
      if (await checkSameOriginServerSupported(false)) {
        return await createViaServer();
      }
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    throw err;
  }
}

export function subscribeMyGroupChats(
  myUid: string,
  onUpdate: (groups: GroupChat[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== myUid) {
    onUpdate([]);
    return () => {};
  }

  const cacheKey = `${GROUPS_STORAGE_PREFIX}${myUid}`;
  const cachedGroups = readLocalCache<GroupChat[]>(cacheKey, []);
  if (cachedGroups.length > 0) {
    onUpdate(cachedGroups);
  }
  if (isFirestoreQuotaCooldownActive()) {
    onError?.(new Error('Daily cloud database quota reached — showing live server & cached groups.'));
    return () => {};
  }

  const q = query(
    collection(db, GROUP_CHATS_COLLECTION),
    where('memberUids', 'array-contains', myUid),
    limit(25)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const g = d.data() as GroupChat;
        if (g?.id) knownExistingGroups.add(g.id);
        return g;
      });
      list.sort((a, b) => timestampToMs(b.updatedAt) - timestampToMs(a.updatedAt));
      writeLocalCache(cacheKey, list);
      onUpdate(list);
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        return;
      }
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, GROUP_CHATS_COLLECTION);
        } catch (wrapped) {
          onError?.(wrapped as Error);
        }
      } else {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export function subscribeGroupMessages(
  groupId: string,
  myUid: string,
  onUpdate: (messages: GroupMessage[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== myUid || !groupId) {
    onUpdate([]);
    return () => {};
  }

  const cacheKey = `${GROUP_MSGS_STORAGE_PREFIX}${groupId}`;
  let fsMsgs: GroupMessage[] = [];
  let srvMsgs: GroupMessage[] = [];

  const emitMerged = () => {
    const map = new Map<string, GroupMessage>();
    for (const m of readLocalCache<GroupMessage[]>(cacheKey, [])) {
      if (m?.id) map.set(m.id, m);
    }
    for (const m of fsMsgs) {
      if (m?.id) map.set(m.id, m);
    }
    for (const m of srvMsgs) {
      if (m?.id) map.set(m.id, m);
    }
    const merged = Array.from(map.values()).sort(
      (a, b) => timestampToMs(a.createdAt) - timestampToMs(b.createdAt)
    );
    writeLocalCache(cacheKey, merged.slice(-80));
    onUpdate(merged);
  };

  emitMerged();

  const unsubWs = subscribeServerGroupMessages(groupId, (msg) => {
    srvMsgs = [...srvMsgs.filter((m) => m.id !== msg.id), msg];
    emitMerged();
  });

  void checkSameOriginServerSupported(false).then((supported) => {
    if (!supported) return;
    void fetchServerGroupMessages(groupId)
      .then((list) => {
        srvMsgs = list;
        emitMerged();
      })
      .catch(() => {});
  });

  if (groupId.startsWith('grp_srv_') || isFirestoreQuotaCooldownActive()) {
    return () => {
      unsubWs();
    };
  }

  const path = `${GROUP_CHATS_COLLECTION}/${groupId}/messages`;
  const q = query(
    collection(db, GROUP_CHATS_COLLECTION, groupId, 'messages'),
    where('memberUids', 'array-contains', myUid),
    limit(60)
  );

  const unsubFs = onSnapshot(
    q,
    (snapshot) => {
      fsMsgs = snapshot.docs.map((d) => d.data() as GroupMessage);
      emitMerged();
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        return;
      }
      if (isPermissionDeniedError(err)) {
        console.warn('Firestore group messages fallback:', path, err);
        return;
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );

  return () => {
    unsubFs();
    unsubWs();
  };
}

export interface SendGroupMessageResult {
  messageId: string;
  resolvedGroupId: string;
  createdGroup?: GroupChat;
}

export async function sendGroupMessageWithResolution(params: {
  groupId: string;
  groupName?: string;
  groupEmoji?: string;
  members?: GroupMemberSummary[];
  myProfile: Pick<ChatProfile, 'userId' | 'displayName' | 'avatarId'>;
  memberUids: string[];
  text: string;
  inviteGameKind?: 'chess' | 'arcade' | null;
  inviteGameType?: string | null;
  inviteGameTitle?: string | null;
  inviteRoomCode?: string | null;
  clientMessageId?: string;
}): Promise<SendGroupMessageResult> {
  const cleanText = clampUtf8Bytes(params.text, 1000, '');
  if (!cleanText) {
    return { messageId: '', resolvedGroupId: params.groupId };
  }

  if (!auth.currentUser || auth.currentUser.uid !== params.myProfile.userId) {
    throw new Error('Sign in to Firebase first to send group messages.');
  }

  const messageId = params.clientMessageId || createChatMessageId();
  const senderName = sanitizeDisplayName(params.myProfile.displayName, params.myProfile.userId);
  const senderAvatarId = sanitizeAvatarId(params.myProfile.avatarId);
  const cleanRoomCode = params.inviteRoomCode
    ? String(params.inviteRoomCode).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || null
    : null;
  const previewText = clampUtf8Bytes(cleanText, 300, 'Message');

  const memberSeed: GroupMemberSummary[] = [
    {
      uid: params.myProfile.userId,
      displayName: senderName,
      avatarId: senderAvatarId,
      friendCode: deriveFriendCode(params.myProfile.userId)
    },
    ...(Array.isArray(params.members) ? params.members : []),
    ...(Array.isArray(params.memberUids) ? params.memberUids : []).map((uid) => ({
      uid,
      displayName: sanitizeDisplayName(undefined, uid),
      avatarId: 'melon_classic',
      friendCode: deriveFriendCode(uid)
    }))
  ];
  const sanitized = sanitizeGroupMembers(memberSeed);

  const sendViaServer = async (targetId = params.groupId): Promise<SendGroupMessageResult> => {
    await sendServerGroupMessage({
      groupId: targetId,
      senderName,
      senderAvatarId,
      memberUids: sanitized.memberUids.length >= 2 ? sanitized.memberUids : params.memberUids,
      members: sanitized.members.length >= 2 ? sanitized.members : params.members,
      groupName: params.groupName,
      groupEmoji: params.groupEmoji,
      text: cleanText,
      inviteGameKind: params.inviteGameKind,
      inviteGameType: params.inviteGameType,
      inviteGameTitle: params.inviteGameTitle,
      inviteRoomCode: cleanRoomCode,
      clientMessageId: messageId
    });
    return { messageId, resolvedGroupId: targetId };
  };

  if (isFirestoreQuotaCooldownActive()) {
    return await sendViaServer();
  }

  const serverSupported = await checkSameOriginServerSupported(false);
  if (params.groupId.startsWith('grp_srv_') && serverSupported) {
    return await sendViaServer();
  }

  const targetGroupId = params.groupId.startsWith('grp_srv_') ? createGroupChatId() : params.groupId;
  const groupRef = doc(db, GROUP_CHATS_COLLECTION, targetGroupId);
  const messageRef = doc(db, GROUP_CHATS_COLLECTION, targetGroupId, 'messages', messageId);
  const path = `${GROUP_CHATS_COLLECTION}/${targetGroupId}/messages/${messageId}`;

  const buildMessagePayload = (targetMemberUids: string[]) => ({
    id: messageId,
    groupId: targetGroupId,
    senderUid: params.myProfile.userId,
    senderName,
    senderAvatarId,
    memberUids: targetMemberUids,
    text: cleanText,
    inviteGameKind: params.inviteGameKind || null,
    inviteGameType: params.inviteGameType ? clampUtf8Bytes(params.inviteGameType, 32, 'chess') : null,
    inviteGameTitle: params.inviteGameTitle ? clampUtf8Bytes(params.inviteGameTitle, 64, 'Game') : null,
    inviteRoomCode: cleanRoomCode,
    createdAt: serverTimestamp()
  });

  const commitBatchWithMemberUids = async (targetMemberUids: string[]) => {
    const batch = writeBatch(db);
    batch.update(groupRef, {
      lastMessageText: previewText,
      lastMessageSenderUid: params.myProfile.userId,
      lastMessageSenderName: senderName,
      updatedAt: serverTimestamp()
    });
    batch.set(messageRef, buildMessagePayload(targetMemberUids));
    await batch.commit();
  };

  const commitCreateGroupAndMessage = async (): Promise<SendGroupMessageResult> => {
    if (sanitized.memberUids.length < 2) {
      throw new Error('Add at least 1 other online player to sync this group chat.');
    }
    const cleanName = clampUtf8Bytes(params.groupName, 48, 'Squad Group');
    const cleanEmoji = clampUtf8Bytes(params.groupEmoji, 16, '🍉');
    const groupPayload = {
      id: targetGroupId,
      name: cleanName,
      avatarEmoji: cleanEmoji,
      creatorUid: params.myProfile.userId,
      memberUids: sanitized.memberUids,
      members: sanitized.members,
      lastMessageText: previewText,
      lastMessageSenderUid: params.myProfile.userId,
      lastMessageSenderName: senderName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    const batch = writeBatch(db);
    batch.set(groupRef, groupPayload);
    batch.set(messageRef, buildMessagePayload(sanitized.memberUids));
    await batch.commit();
    knownExistingGroups.add(targetGroupId);

    const createdGroup: GroupChat = {
      ...groupPayload,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    return { messageId, resolvedGroupId: targetGroupId, createdGroup };
  };

  try {
    if (params.groupId.startsWith('grp_srv_')) {
      return await commitCreateGroupAndMessage();
    }
    await commitBatchWithMemberUids(params.memberUids);
    knownExistingGroups.add(targetGroupId);
    // Best-effort mirror to live server relay
    void sendViaServer(targetGroupId).catch(() => {});
    return { messageId, resolvedGroupId: targetGroupId };
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      return await sendViaServer();
    }
    const code = (err as { code?: string } | null)?.code;
    if (code === 'not-found' || isPermissionDeniedError(err)) {
      // Missing group doc or updated roster; re-read once and update or create atomically
      try {
        const snap = await getDoc(groupRef);
        if (snap.exists()) {
          const fresh = snap.data() as GroupChat;
          if (Array.isArray(fresh.memberUids) && fresh.memberUids.includes(params.myProfile.userId)) {
            await commitBatchWithMemberUids(fresh.memberUids);
            knownExistingGroups.add(targetGroupId);
            void sendViaServer(targetGroupId).catch(() => {});
            return { messageId, resolvedGroupId: targetGroupId };
          }
        } else if (sanitized.memberUids.length >= 2) {
          return await commitCreateGroupAndMessage();
        }
      } catch (retryErr) {
        if (isFirestoreQuotaError(retryErr)) {
          markFirestoreQuotaCooldown();
          return await sendViaServer();
        }
      }
      if (serverSupported) {
        return await sendViaServer();
      }
      if (isPermissionDeniedError(err)) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    }
    throw err;
  }
}

export async function sendGroupMessage(params: {
  groupId: string;
  groupName?: string;
  groupEmoji?: string;
  members?: GroupMemberSummary[];
  myProfile: Pick<ChatProfile, 'userId' | 'displayName' | 'avatarId'>;
  memberUids: string[];
  text: string;
  inviteGameKind?: 'chess' | 'arcade' | null;
  inviteGameType?: string | null;
  inviteGameTitle?: string | null;
  inviteRoomCode?: string | null;
  clientMessageId?: string;
}): Promise<string> {
  const res = await sendGroupMessageWithResolution(params);
  return res.messageId;
}

export async function addMembersToGroupChat(
  groupId: string,
  newMembers: GroupMemberSummary[],
  actorName?: string
): Promise<GroupMemberSummary[]> {
  const myUid = auth.currentUser?.uid;
  if (!myUid) throw new Error('Sign in first to update group members.');

  if (groupId.startsWith('grp_srv_') || isFirestoreQuotaCooldownActive()) {
    return await addServerGroupMembers(groupId, newMembers, actorName);
  }

  const groupRef = doc(db, GROUP_CHATS_COLLECTION, groupId);
  const path = `${GROUP_CHATS_COLLECTION}/${groupId}`;

  try {
    const snap = await getDoc(groupRef);
    if (!snap.exists()) {
      return await addServerGroupMembers(groupId, newMembers, actorName);
    }
    const current = snap.data() as GroupChat;
    const { members, memberUids } = sanitizeGroupMembers([...(current.members || []), ...newMembers]);
    if (members.length > 12) {
      throw new Error('Group chats support up to 12 members.');
    }

    const addedCount = members.length - (current.members?.length || 0);
    await updateDoc(groupRef, {
      members,
      memberUids,
      ...(addedCount > 0 && actorName
        ? {
            lastMessageText: clampUtf8Bytes(
              `${sanitizeDisplayName(actorName, myUid)} added ${addedCount} member${addedCount > 1 ? 's' : ''}`,
              300,
              'Added member'
            ),
            lastMessageSenderUid: myUid,
            lastMessageSenderName: sanitizeDisplayName(actorName, myUid)
          }
        : {}),
      updatedAt: serverTimestamp()
    });
    void addServerGroupMembers(groupId, newMembers, actorName).catch(() => {});
    return members;
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      return await addServerGroupMembers(groupId, newMembers, actorName);
    }
    if (isPermissionDeniedError(err)) {
      if (await checkSameOriginServerSupported(false)) {
        return await addServerGroupMembers(groupId, newMembers, actorName);
      }
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

export async function removeMemberFromGroupChat(
  groupId: string,
  targetUid: string
): Promise<void> {
  const myUid = auth.currentUser?.uid;
  if (!myUid) throw new Error('Sign in first to update group members.');

  if (groupId.startsWith('grp_srv_') || isFirestoreQuotaCooldownActive()) {
    await removeServerGroupMember(groupId, targetUid);
    return;
  }

  const groupRef = doc(db, GROUP_CHATS_COLLECTION, groupId);
  const path = `${GROUP_CHATS_COLLECTION}/${groupId}`;

  try {
    const snap = await getDoc(groupRef);
    if (!snap.exists()) {
      await removeServerGroupMember(groupId, targetUid).catch(() => {});
      return;
    }
    const current = snap.data() as GroupChat;
    const nextMembers = (current.members || []).filter((m) => m.uid !== targetUid);
    if (nextMembers.length === 0) {
      await deleteDoc(groupRef);
      knownExistingGroups.delete(groupId);
      void removeServerGroupMember(groupId, targetUid).catch(() => {});
      return;
    }
    await updateDoc(groupRef, {
      members: nextMembers,
      memberUids: nextMembers.map((m) => m.uid),
      updatedAt: serverTimestamp()
    });
    void removeServerGroupMember(groupId, targetUid).catch(() => {});
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      await removeServerGroupMember(groupId, targetUid);
      return;
    }
    if (isPermissionDeniedError(err)) {
      if (await checkSameOriginServerSupported(false)) {
        await removeServerGroupMember(groupId, targetUid);
        return;
      }
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

export async function leaveGroupChat(groupId: string, myUid: string): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== myUid) return;
  await removeMemberFromGroupChat(groupId, myUid);
}

export async function renameGroupChat(
  groupId: string,
  name: string,
  avatarEmoji: string
): Promise<void> {
  if (!auth.currentUser?.uid) throw new Error('Sign in first to edit group settings.');
  const cleanName = clampUtf8Bytes(name, 48, '');
  if (!cleanName) throw new Error('Group name cannot be empty.');
  const cleanEmoji = clampUtf8Bytes(avatarEmoji, 16, '🍉');

  if (groupId.startsWith('grp_srv_') || isFirestoreQuotaCooldownActive()) {
    await renameServerGroupChat(groupId, cleanName, cleanEmoji);
    return;
  }

  const groupRef = doc(db, GROUP_CHATS_COLLECTION, groupId);
  try {
    await updateDoc(groupRef, {
      name: cleanName,
      avatarEmoji: cleanEmoji,
      updatedAt: serverTimestamp()
    });
    void renameServerGroupChat(groupId, cleanName, cleanEmoji).catch(() => {});
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
      await renameServerGroupChat(groupId, cleanName, cleanEmoji);
      return;
    }
    if (isPermissionDeniedError(err)) {
      if (await checkSameOriginServerSupported(false)) {
        await renameServerGroupChat(groupId, cleanName, cleanEmoji);
        return;
      }
      handleFirestoreError(err, OperationType.UPDATE, `${GROUP_CHATS_COLLECTION}/${groupId}`);
    }
    throw err;
  }
}
