import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ChatProfile, timestampToMs } from './chatService';
import { LeaderboardProfile } from './leaderboardService';

export const ADMIN_EMAIL = 'owenpan88@gmail.com';
const BANNED_USERS_COLLECTION = 'bannedUsers';
const ADMIN_SESSION_KEY = 'opgames44_admin_verified_session_v1';

// Precomputed SHA-256 hex digests (no plaintext secrets stored in client bundle)
const COVER_CODE_SHA256 = '534c436943a9e7eaa6682a47121cc1e1bc5e56059c8e910bbccd1b80f1f5985b';
const ADMIN_PASS_SHA256 = 'bf3aa025f73da2ac1b8343c39b45ee0d9f765ce98d6b9f11453bb0b5b75b218d';

export interface BannedUserRecord {
  userId: string;
  displayName: string;
  avatarId: string;
  reason: string;
  active: boolean;
  bannedByUid: string;
  bannedByEmail: string | null;
  bannedAt: unknown;
  updatedAt: unknown;
  unbannedAt: unknown | null;
}

export interface AdminPlayerEntry {
  userId: string;
  displayName: string;
  avatarId: string;
  friendCode?: string;
  isOnline?: boolean;
  lastSeenMs?: number;
  overallElo?: number;
  totalMatches?: number;
  wins?: number;
  losses?: number;
  banRecord: BannedUserRecord | null;
  isBanned: boolean;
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

// Lightweight fallback SHA-256 for environments without crypto.subtle
function fallbackSha256Hex(ascii: string): string {
  const rightRotate = (value: number, amount: number) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words: number[] = [];
  const asciiBitLength = ascii.length * 8;
  const hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;

  const isComposite: Record<number, number> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) {
        isComposite[i] = candidate;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  let msg = ascii + '\x80';
  while ((msg.length % 64) - 56) msg += '\x00';
  for (let i = 0; i < msg.length; i++) {
    const j = msg.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash.unshift((temp1 + temp2) | 0);
      hash.pop();
      hash[4] = (hash[4] + temp1) | 0;
    }
    for (let i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

async function sha256Hex(value: string): Promise<string> {
  try {
    if (typeof window !== 'undefined' && window.crypto?.subtle) {
      const encoded = new TextEncoder().encode(value);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  return fallbackSha256Hex(value);
}

export async function verifySiteCoverCode(candidate: string): Promise<boolean> {
  const normalized = candidate.trim().toLowerCase();
  if (!normalized) return false;
  const digest = await sha256Hex(normalized);
  return digest === COVER_CODE_SHA256;
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  const clean = password.trim();
  if (!clean) return false;

  // Prefer server-side verification when backend is present (supports env override)
  try {
    const res = await fetch('/api/admin/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: clean })
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { ok?: boolean };
      if (res.ok && data?.ok) {
        return true;
      }
      if (res.status === 403 || res.status === 400) {
        return false;
      }
    }
  } catch {
    // Fallback to client digest check on static hosting (e.g., GitHub Pages)
  }

  const digest = await sha256Hex(clean);
  return digest === ADMIN_PASS_SHA256;
}

export function getAdminSessionUnlocked(): boolean {
  try {
    return sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAdminSessionUnlocked(unlocked: boolean): void {
  try {
    if (unlocked) {
      sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
    } else {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    }
  } catch {}
}

export function isAdminUser(user: User | null | undefined): boolean {
  if (!user || user.isAnonymous) return false;
  return (user.email || '').toLowerCase() === ADMIN_EMAIL && Boolean(user.emailVerified);
}

export function subscribeMyBanStatus(
  uid: string,
  onUpdate: (record: BannedUserRecord | null) => void
): Unsubscribe {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    onUpdate(null);
    return () => {};
  }

  const path = `${BANNED_USERS_COLLECTION}/${uid}`;
  const ref = doc(db, BANNED_USERS_COLLECTION, uid);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      const data = snap.data() as BannedUserRecord;
      if (data?.active === true) {
        onUpdate(data);
      } else {
        onUpdate(null);
      }
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.GET, path);
        } catch (wrapped) {
          console.warn('Ban status listener warning:', wrapped);
        }
      }
      onUpdate(null);
    }
  );
}

export function subscribeAdminRoster(
  onUpdate: (players: AdminPlayerEntry[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!isAdminUser(auth.currentUser)) {
    onUpdate([]);
    return () => {};
  }

  const bannedMap = new Map<string, BannedUserRecord>();
  const chatMap = new Map<string, ChatProfile>();
  const lbMap = new Map<string, LeaderboardProfile>();
  const usersMap = new Map<string, { userId: string; displayName?: string; avatarId?: string }>();

  const emitMerged = () => {
    const allIds = new Set<string>([
      ...bannedMap.keys(),
      ...chatMap.keys(),
      ...lbMap.keys(),
      ...usersMap.keys()
    ]);

    const myUid = auth.currentUser?.uid;
    const rows: AdminPlayerEntry[] = [];

    for (const uid of allIds) {
      if (!uid || uid === myUid) continue;
      const chat = chatMap.get(uid);
      const lb = lbMap.get(uid);
      const userDoc = usersMap.get(uid);
      const ban = bannedMap.get(uid) || null;
      const isBanned = Boolean(ban?.active);

      const displayName =
        chat?.displayName ||
        lb?.displayName ||
        userDoc?.displayName ||
        ban?.displayName ||
        `Player_${uid.slice(0, 6)}`;

      const avatarId =
        chat?.avatarId ||
        lb?.avatarId ||
        userDoc?.avatarId ||
        ban?.avatarId ||
        'melon_classic';

      rows.push({
        userId: uid,
        displayName,
        avatarId,
        friendCode: chat?.friendCode,
        isOnline: chat?.isOnline,
        lastSeenMs: chat ? timestampToMs(chat.lastSeenAt) : undefined,
        overallElo: lb?.overallElo,
        totalMatches: lb?.totalMatches,
        wins: lb?.wins,
        losses: lb?.losses,
        banRecord: ban,
        isBanned
      });
    }

    rows.sort((a, b) => {
      if (a.isBanned !== b.isBanned) return a.isBanned ? -1 : 1;
      if (Boolean(a.isOnline) !== Boolean(b.isOnline)) return a.isOnline ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

    onUpdate(rows);
  };

  // Real-time listeners on bannedUsers and chatProfiles
  const unsubBanned = onSnapshot(
    query(collection(db, BANNED_USERS_COLLECTION), limit(200)),
    (snap) => {
      bannedMap.clear();
      for (const d of snap.docs) {
        const rec = d.data() as BannedUserRecord;
        if (rec?.userId) bannedMap.set(rec.userId, rec);
      }
      emitMerged();
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, BANNED_USERS_COLLECTION);
        } catch (wrapped) {
          onError?.(wrapped as Error);
        }
      } else {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );

  const unsubChat = onSnapshot(
    query(collection(db, 'chatProfiles'), limit(200)),
    (snap) => {
      chatMap.clear();
      for (const d of snap.docs) {
        const rec = d.data() as ChatProfile;
        if (rec?.userId) chatMap.set(rec.userId, rec);
      }
      emitMerged();
    },
    (err) => {
      console.warn('Admin roster chatProfiles warning:', err);
    }
  );

  // One-time hydration for users + leaderboardProfiles so offline/older accounts also appear
  let active = true;
  void getDocs(query(collection(db, 'leaderboardProfiles'), limit(200)))
    .then((snap) => {
      if (!active) return;
      for (const d of snap.docs) {
        const rec = d.data() as LeaderboardProfile;
        if (rec?.userId) lbMap.set(rec.userId, rec);
      }
      emitMerged();
    })
    .catch((err) => {
      console.warn('Admin roster leaderboardProfiles warning:', err);
    });

  void getDocs(query(collection(db, 'users'), limit(200)))
    .then((snap) => {
      if (!active) return;
      for (const d of snap.docs) {
        const rec = d.data() as { userId?: string; displayName?: string; avatarId?: string };
        const uid = rec?.userId || d.id;
        if (uid) {
          usersMap.set(uid, {
            userId: uid,
            displayName: rec?.displayName,
            avatarId: rec?.avatarId
          });
        }
      }
      emitMerged();
    })
    .catch((err) => {
      console.warn('Admin roster users warning:', err);
    });

  return () => {
    active = false;
    unsubBanned();
    unsubChat();
  };
}

export async function banPlayer(params: {
  targetUid: string;
  displayName?: string;
  avatarId?: string;
  reason?: string;
}): Promise<void> {
  const admin = auth.currentUser;
  if (!admin || !isAdminUser(admin)) {
    throw new Error(`Sign in with the verified admin Google account (${ADMIN_EMAIL}) to ban players.`);
  }

  const targetUid = String(params.targetUid || '').trim();
  if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(targetUid)) {
    throw new Error('Invalid target User ID format.');
  }
  if (targetUid === admin.uid) {
    throw new Error('You cannot ban your own admin account.');
  }

  const cleanName = String(params.displayName || '').trim().slice(0, 64) || `Player_${targetUid.slice(0, 6)}`;
  const cleanAvatar = String(params.avatarId || '').trim().slice(0, 64) || 'melon_classic';
  const cleanReason =
    String(params.reason || '').trim().slice(0, 240) || 'Account suspended by opgames44 administrator.';

  const path = `${BANNED_USERS_COLLECTION}/${targetUid}`;
  const ref = doc(db, BANNED_USERS_COLLECTION, targetUid);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        displayName: cleanName,
        avatarId: cleanAvatar,
        reason: cleanReason,
        active: true,
        bannedByUid: admin.uid,
        bannedByEmail: (admin.email || ADMIN_EMAIL).slice(0, 128),
        updatedAt: serverTimestamp(),
        unbannedAt: null
      });
    } else {
      await setDoc(ref, {
        userId: targetUid,
        displayName: cleanName,
        avatarId: cleanAvatar,
        reason: cleanReason,
        active: true,
        bannedByUid: admin.uid,
        bannedByEmail: (admin.email || ADMIN_EMAIL).slice(0, 128),
        bannedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        unbannedAt: null
      });
    }
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}

export async function unbanPlayer(params: {
  targetUid: string;
  displayName?: string;
  avatarId?: string;
}): Promise<void> {
  const admin = auth.currentUser;
  if (!admin || !isAdminUser(admin)) {
    throw new Error(`Sign in with the verified admin Google account (${ADMIN_EMAIL}) to unban players.`);
  }

  const targetUid = String(params.targetUid || '').trim();
  if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(targetUid)) {
    throw new Error('Invalid target User ID format.');
  }

  const path = `${BANNED_USERS_COLLECTION}/${targetUid}`;
  const ref = doc(db, BANNED_USERS_COLLECTION, targetUid);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) return;
    const prev = existing.data() as BannedUserRecord;
    await updateDoc(ref, {
      displayName: String(params.displayName || prev.displayName || `Player_${targetUid.slice(0, 6)}`).slice(0, 64),
      avatarId: String(params.avatarId || prev.avatarId || 'melon_classic').slice(0, 64),
      reason: String(prev.reason || 'Suspended by administrator').slice(0, 240),
      active: false,
      bannedByUid: admin.uid,
      bannedByEmail: (admin.email || ADMIN_EMAIL).slice(0, 128),
      updatedAt: serverTimestamp(),
      unbannedAt: serverTimestamp()
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}
