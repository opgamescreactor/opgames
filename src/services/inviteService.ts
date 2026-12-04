import {
  collection,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  doc
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreQuotaCooldownActive,
  isFirestoreQuotaError,
  markFirestoreQuotaCooldown,
  OperationType,
  withFirestoreNetworkRecovery
} from './firebase';
import { timestampToMs } from './chatService';
import type { ArcadeGameType } from '../utils/arcadeEngines';
import { clampUtf8Bytes } from '../utils/teamModes';

const GAME_INVITES_COLLECTION = 'gameInvites';

export type InviteGameKind = 'chess' | 'arcade';
export type InviteGameType = 'chess' | ArcadeGameType;
export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

export interface GameInvite {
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
  createdAt: unknown;
  updatedAt: unknown;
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

export function isValidInviteTargetUid(uid: unknown): uid is string {
  if (typeof uid !== 'string') return false;
  const clean = uid.trim();
  if (!clean || clean.length > 128) return false;
  if (clean.startsWith('local_') || clean.startsWith('guest_')) return false;
  return /^[a-zA-Z0-9_-]+$/.test(clean);
}

export async function sendGameInvite(params: {
  fromUid: string;
  fromName: string;
  fromAvatarId: string;
  toUid: string;
  toName: string;
  gameKind: InviteGameKind;
  gameType: InviteGameType;
  gameTitle: string;
  roomCode: string;
}): Promise<string> {
  const liveUser = auth.currentUser;
  if (!liveUser || liveUser.uid !== params.fromUid) {
    throw new Error('Sign in with Google or Firebase first to invite friends directly.');
  }
  const toUid = String(params.toUid || '').trim();
  if (!isValidInviteTargetUid(toUid) || toUid === liveUser.uid) {
    throw new Error('Select a valid online player to invite.');
  }

  const cleanRoomCode = String(params.roomCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  if (cleanRoomCode.length < 4) {
    throw new Error('Room code must be ready before sending an invite.');
  }

  const inviteId = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `${GAME_INVITES_COLLECTION}/${inviteId}`;
  const ref = doc(db, GAME_INVITES_COLLECTION, inviteId);

  const payload = {
    id: inviteId,
    fromUid: liveUser.uid,
    fromName: clampUtf8Bytes(params.fromName, 64, 'Player'),
    fromAvatarId: clampUtf8Bytes(params.fromAvatarId, 64, 'melon_classic'),
    toUid,
    toName: clampUtf8Bytes(params.toName, 64, 'Friend'),
    participantUids: [liveUser.uid, toUid] as [string, string],
    gameKind: params.gameKind,
    gameType: params.gameType,
    gameTitle: clampUtf8Bytes(params.gameTitle, 64, 'Game'),
    roomCode: cleanRoomCode,
    status: 'pending' as InviteStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    await liveUser.getIdToken();
  } catch {
    try {
      await liveUser.getIdToken(true);
    } catch {
      const authErr = new Error('Your sign-in session expired. Please sign in once to send game invites.');
      authErr.name = 'InviteAuthRequiredError';
      throw authErr;
    }
  }

  try {
    await withFirestoreNetworkRecovery(() => setDoc(ref, payload));
    return inviteId;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      try {
        await liveUser.getIdToken(true);
        await withFirestoreNetworkRecovery(() => setDoc(ref, payload));
        return inviteId;
      } catch (retryErr) {
        if (isPermissionDeniedError(retryErr)) {
          handleFirestoreError(retryErr, OperationType.CREATE, path);
        }
        throw retryErr;
      }
    }
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
    }
    throw err;
  }
}

export async function respondToGameInvite(
  inviteId: string,
  status: 'accepted' | 'declined'
): Promise<void> {
  if (!auth.currentUser?.uid) {
    throw new Error('Sign in with Firebase first to respond to invites.');
  }
  const path = `${GAME_INVITES_COLLECTION}/${inviteId}`;
  const ref = doc(db, GAME_INVITES_COLLECTION, inviteId);

  try {
    await withFirestoreNetworkRecovery(() =>
      updateDoc(ref, {
        status,
        updatedAt: serverTimestamp()
      })
    );
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
    }
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

export async function cancelGameInvite(inviteId: string): Promise<void> {
  if (!auth.currentUser?.uid) return;
  const path = `${GAME_INVITES_COLLECTION}/${inviteId}`;
  const ref = doc(db, GAME_INVITES_COLLECTION, inviteId);

  try {
    await updateDoc(ref, {
      status: 'cancelled',
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaCooldown();
    }
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export function subscribeMyGameInvites(
  myUid: string,
  onUpdate: (invites: GameInvite[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== myUid) {
    onUpdate([]);
    return () => {};
  }
  if (isFirestoreQuotaCooldownActive()) {
    onError?.(new Error('Firestore daily read quota cooldown active.'));
    return () => {};
  }

  const q = query(
    collection(db, GAME_INVITES_COLLECTION),
    where('participantUids', 'array-contains', myUid),
    limit(15)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const cutoffMs = Date.now() - 12 * 60 * 60 * 1000;
      const list = snapshot.docs
        .map((d) => d.data() as GameInvite)
        .filter((inv) => {
          const ts = timestampToMs(inv.updatedAt) || timestampToMs(inv.createdAt);
          return !ts || ts >= cutoffMs;
        });
      list.sort(
        (a, b) =>
          (timestampToMs(b.updatedAt) || timestampToMs(b.createdAt)) -
          (timestampToMs(a.updatedAt) || timestampToMs(a.createdAt))
      );
      onUpdate(list);
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
      }
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, GAME_INVITES_COLLECTION);
        } catch (wrapped) {
          onError?.(wrapped as Error);
        }
      } else {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}
