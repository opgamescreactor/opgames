import {
  Timestamp,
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
  updateDoc,
  where
} from 'firebase/firestore';
import {
  auth,
  db,
  formatFriendlyFirestoreError,
  handleFirestoreError,
  isFirestoreQuotaCooldownActive,
  isFirestoreQuotaError,
  markFirestoreQuotaCooldown,
  OperationType
} from './firebase';

export const CALL_SESSIONS_COLLECTION = 'callSessions';
export const CALL_CANDIDATES_SUBCOLLECTION = 'candidates';
export const GROUP_CALLS_COLLECTION = 'groupCalls';
export const GROUP_CHATS_COLLECTION = 'groupChats';

export type CallMediaMode = 'audio' | 'video';
export type CallSessionStatus = 'ringing' | 'active' | 'ended' | 'declined' | 'missed';
export type CallCandidateType = 'offer-ice' | 'answer-ice' | 'ice';
export type GroupCallSignalKind = 'offer' | 'answer' | 'ice';

export interface CallSessionDoc {
  id: string;
  callerUid: string;
  callerName: string;
  callerAvatarId: string;
  calleeUid: string;
  calleeName: string;
  calleeAvatarId: string;
  participantUids: [string, string];
  mode: CallMediaMode;
  status: CallSessionStatus;
  contextLabel: string | null;
  sdpOffer: string;
  sdpAnswer: string | null;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
  endedAt?: Timestamp | null | unknown;
}

export interface CallCandidateDoc {
  id: string;
  fromUid: string;
  toUid: string;
  type: CallCandidateType;
  candidate: string;
  createdAt?: Timestamp | unknown;
}

export interface GroupCallDoc {
  id: string;
  groupId: string;
  groupName: string;
  starterUid: string;
  mode: CallMediaMode;
  status: 'active' | 'ended';
  memberUids: string[];
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
  endedAt?: Timestamp | null | unknown;
}

export interface GroupCallParticipantDoc {
  uid: string;
  groupId: string;
  displayName: string;
  avatarId: string;
  groupMemberUids: string[];
  muted: boolean;
  cameraOn: boolean;
  active: boolean;
  epoch: number;
  joinedAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface GroupCallSignalDoc {
  id: string;
  groupId: string;
  fromUid: string;
  toUid: string;
  participantUids: [string, string];
  kind: GroupCallSignalKind;
  epoch: number;
  payload: string;
  createdAt?: Timestamp | unknown;
}

export const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ]
};

function isPermissionDeniedError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  const msg = err instanceof Error ? err.message : String(err || '');
  return code === 'permission-denied' || msg.toLowerCase().includes('missing or insufficient permissions');
}

function clampString(val: unknown, fallback: string, maxLen: number): string {
  const str = typeof val === 'string' ? val.trim() : '';
  if (!str) return fallback;
  return str.slice(0, maxLen);
}

export function generateCallId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `call_${Date.now()}_${rand}`;
}

export function generateCandidateId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `ice_${Date.now()}_${rand}`;
}

export function generateGroupSignalId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `gsig_${Date.now()}_${rand}`;
}

export async function createCallSessionDoc(params: {
  callId: string;
  callerUid: string;
  callerName: string;
  callerAvatarId: string;
  calleeUid: string;
  calleeName: string;
  calleeAvatarId: string;
  mode: CallMediaMode;
  contextLabel?: string | null;
  sdpOffer: string;
}): Promise<void> {
  const currentUid = auth.currentUser?.uid;
  if (!currentUid || currentUid !== params.callerUid) {
    throw new Error('Sign in with Google to start a voice or video call.');
  }
  const path = `${CALL_SESSIONS_COLLECTION}/${params.callId}`;
  const cleanContext = params.contextLabel ? clampString(params.contextLabel, '', 80) : null;
  const payload: CallSessionDoc = {
    id: params.callId,
    callerUid: params.callerUid,
    callerName: clampString(params.callerName, 'Player', 64),
    callerAvatarId: clampString(params.callerAvatarId, 'melon_classic', 64),
    calleeUid: params.calleeUid,
    calleeName: clampString(params.calleeName, 'Player', 64),
    calleeAvatarId: clampString(params.calleeAvatarId, 'melon_classic', 64),
    participantUids: [params.callerUid, params.calleeUid],
    mode: params.mode,
    status: 'ringing',
    contextLabel: cleanContext || null,
    sdpOffer: params.sdpOffer.slice(0, 24000),
    sdpAnswer: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    endedAt: null
  };

  try {
    await setDoc(doc(db, CALL_SESSIONS_COLLECTION, params.callId), payload);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    throw err;
  }
}

export async function answerCallSessionDoc(callId: string, sdpAnswer: string): Promise<void> {
  const path = `${CALL_SESSIONS_COLLECTION}/${callId}`;
  try {
    await updateDoc(doc(db, CALL_SESSIONS_COLLECTION, callId), {
      status: 'active',
      sdpAnswer: sdpAnswer.slice(0, 24000),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw err;
  }
}

export async function updateCallSessionStatus(
  callId: string,
  status: 'ended' | 'declined' | 'missed'
): Promise<void> {
  try {
    await updateDoc(doc(db, CALL_SESSIONS_COLLECTION, callId), {
      status,
      endedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      console.warn('Could not update terminal call state cleanly:', err);
      return;
    }
    throw err;
  }
}

export async function addIceCandidateDoc(params: {
  callId: string;
  fromUid: string;
  toUid: string;
  type: CallCandidateType;
  candidateJson: string;
}): Promise<void> {
  const candidateId = generateCandidateId();
  const path = `${CALL_SESSIONS_COLLECTION}/${params.callId}/${CALL_CANDIDATES_SUBCOLLECTION}/${candidateId}`;
  try {
    await setDoc(
      doc(db, CALL_SESSIONS_COLLECTION, params.callId, CALL_CANDIDATES_SUBCOLLECTION, candidateId),
      {
        id: candidateId,
        fromUid: params.fromUid,
        toUid: params.toUid,
        type: params.type,
        candidate: params.candidateJson.slice(0, 4096),
        createdAt: serverTimestamp()
      }
    );
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    throw err;
  }
}

export function subscribeIncomingCalls(
  myUid: string,
  onUpdate: (sessions: CallSessionDoc[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = CALL_SESSIONS_COLLECTION;
  const q = query(
    collection(db, CALL_SESSIONS_COLLECTION),
    where('participantUids', 'array-contains', myUid),
    limit(10)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: CallSessionDoc[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as CallSessionDoc;
        if (data && data.id) items.push(data);
      });
      onUpdate(items);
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
          onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          return;
        }
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export function subscribeCallSession(
  callId: string,
  onUpdate: (session: CallSessionDoc | null) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `${CALL_SESSIONS_COLLECTION}/${callId}`;
  return onSnapshot(
    doc(db, CALL_SESSIONS_COLLECTION, callId),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data() as CallSessionDoc);
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.GET, path);
        } catch (wrapped) {
          onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          return;
        }
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export function subscribeCallCandidates(
  callId: string,
  myUid: string,
  onAdded: (candidate: CallCandidateDoc) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `${CALL_SESSIONS_COLLECTION}/${callId}/${CALL_CANDIDATES_SUBCOLLECTION}`;
  const q = query(
    collection(db, CALL_SESSIONS_COLLECTION, callId, CALL_CANDIDATES_SUBCOLLECTION),
    where('toUid', '==', myUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const data = change.doc.data() as CallCandidateDoc;
          if (data && data.candidate) onAdded(data);
        }
      });
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          return;
        }
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

// ======================= GROUP MESH VOICE & VIDEO CALLS =======================

async function resolveAuthoritativeGroupMembers(groupId: string, fallbackMemberUids: string[]): Promise<{
  groupName: string;
  memberUids: string[];
}> {
  const groupSnap = await getDoc(doc(db, GROUP_CHATS_COLLECTION, groupId));
  if (groupSnap.exists()) {
    const data = groupSnap.data() as { name?: string; memberUids?: string[] };
    return {
      groupName: clampString(data?.name, 'Group Call', 48),
      memberUids: Array.isArray(data?.memberUids) ? data.memberUids : fallbackMemberUids
    };
  }
  return {
    groupName: 'Group Call',
    memberUids: fallbackMemberUids
  };
}

export async function startOrJoinGroupCallRoom(params: {
  groupId: string;
  groupName: string;
  starterUid: string;
  mode: CallMediaMode;
  memberUids: string[];
}): Promise<{ groupName: string; memberUids: string[] }> {
  const myUid = auth.currentUser?.uid;
  if (!myUid || myUid !== params.starterUid) {
    throw new Error('Sign in with Firebase to start or join a group call.');
  }
  if (params.groupId.startsWith('grp_srv_') || isFirestoreQuotaCooldownActive()) {
    throw new Error('Group voice/video calls require cloud sync, which is currently in live relay mode.');
  }

  const resolved = await resolveAuthoritativeGroupMembers(params.groupId, params.memberUids);
  const cleanName = clampString(params.groupName || resolved.groupName, 'Group Call', 48);
  const callRef = doc(db, GROUP_CALLS_COLLECTION, params.groupId);
  const path = `${GROUP_CALLS_COLLECTION}/${params.groupId}`;

  try {
    const existing = await getDoc(callRef);
    if (!existing.exists()) {
      await setDoc(callRef, {
        id: params.groupId,
        groupId: params.groupId,
        groupName: cleanName,
        starterUid: myUid,
        mode: params.mode,
        status: 'active',
        memberUids: resolved.memberUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        endedAt: null
      });
    } else {
      const existingData = existing.data() as GroupCallDoc;
      await updateDoc(callRef, {
        groupName: cleanName,
        starterUid: existingData.status === 'active' ? existingData.starterUid : myUid,
        mode: existingData.status === 'active' && existingData.mode === 'video' ? 'video' : params.mode,
        status: 'active',
        memberUids: resolved.memberUids,
        endedAt: null,
        updatedAt: serverTimestamp()
      });
    }
    return { groupName: cleanName, memberUids: resolved.memberUids };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}

export async function upsertGroupCallParticipant(params: {
  groupId: string;
  uid: string;
  displayName: string;
  avatarId: string;
  groupMemberUids: string[];
  muted: boolean;
  cameraOn: boolean;
  active: boolean;
  epoch: number;
}): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== params.uid) return;
  const partRef = doc(db, GROUP_CALLS_COLLECTION, params.groupId, 'participants', params.uid);
  const path = `${GROUP_CALLS_COLLECTION}/${params.groupId}/participants/${params.uid}`;

  const payload = {
    uid: params.uid,
    groupId: params.groupId,
    displayName: clampString(params.displayName, 'Player', 64),
    avatarId: clampString(params.avatarId, 'melon_classic', 64),
    groupMemberUids: params.groupMemberUids,
    muted: params.muted,
    cameraOn: params.cameraOn,
    active: params.active,
    epoch: Math.max(1, Math.floor(params.epoch)),
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    await setDoc(partRef, payload, { merge: false });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}

export async function updateGroupCallParticipantMedia(params: {
  groupId: string;
  uid: string;
  groupMemberUids: string[];
  muted: boolean;
  cameraOn: boolean;
  active?: boolean;
}): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== params.uid) return;
  const partRef = doc(db, GROUP_CALLS_COLLECTION, params.groupId, 'participants', params.uid);
  try {
    await updateDoc(partRef, {
      groupMemberUids: params.groupMemberUids,
      muted: params.muted,
      cameraOn: params.cameraOn,
      ...(typeof params.active === 'boolean' ? { active: params.active } : {}),
      updatedAt: serverTimestamp()
    });
  } catch {
    // Non-fatal if participant doc hasn't been written yet
  }
}

export async function leaveGroupCallParticipant(groupId: string, uid: string): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  const partRef = doc(db, GROUP_CALLS_COLLECTION, groupId, 'participants', uid);
  try {
    await deleteDoc(partRef);
  } catch {
    try {
      await updateDoc(partRef, {
        active: false,
        updatedAt: serverTimestamp()
      });
    } catch {}
  }
}

export async function markGroupCallEndedIfEmpty(
  groupId: string,
  memberUids: string[],
  groupName: string
): Promise<void> {
  if (!auth.currentUser?.uid) return;
  try {
    const q = query(
      collection(db, GROUP_CALLS_COLLECTION, groupId, 'participants'),
      where('groupMemberUids', 'array-contains', auth.currentUser.uid),
      limit(12)
    );
    const snap = await getDocs(q);
    const stillActive = snap.docs.some((d) => Boolean((d.data() as GroupCallParticipantDoc)?.active));
    if (!stillActive) {
      await updateDoc(doc(db, GROUP_CALLS_COLLECTION, groupId), {
        groupName: clampString(groupName, 'Group Call', 48),
        status: 'ended',
        memberUids,
        endedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } catch {}
}

export async function sendGroupCallSignal(params: {
  groupId: string;
  fromUid: string;
  toUid: string;
  kind: GroupCallSignalKind;
  epoch: number;
  payload: string;
}): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== params.fromUid) return;
  const signalId = generateGroupSignalId();
  const sigRef = doc(db, GROUP_CALLS_COLLECTION, params.groupId, 'signals', signalId);
  const path = `${GROUP_CALLS_COLLECTION}/${params.groupId}/signals/${signalId}`;
  try {
    await setDoc(sigRef, {
      id: signalId,
      groupId: params.groupId,
      fromUid: params.fromUid,
      toUid: params.toUid,
      participantUids: [params.fromUid, params.toUid],
      kind: params.kind,
      epoch: Math.max(1, Math.floor(params.epoch)),
      payload: params.payload.slice(0, 24000),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    throw err;
  }
}

export async function deleteGroupCallSignal(groupId: string, signalId: string): Promise<void> {
  if (!auth.currentUser?.uid) return;
  try {
    await deleteDoc(doc(db, GROUP_CALLS_COLLECTION, groupId, 'signals', signalId));
  } catch {}
}

export function subscribeGroupCallRoom(
  groupId: string,
  onUpdate: (room: GroupCallDoc | null) => void,
  onError?: (err: Error) => void
): () => void {
  if (!auth.currentUser?.uid || !groupId || groupId.startsWith('grp_srv_') || isFirestoreQuotaCooldownActive()) {
    onUpdate(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, GROUP_CALLS_COLLECTION, groupId),
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as GroupCallDoc) : null);
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        return;
      }
      if (isPermissionDeniedError(err)) {
        onUpdate(null);
        return;
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export function subscribeGroupCallParticipants(
  groupId: string,
  myUid: string,
  onUpdate: (participants: GroupCallParticipantDoc[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (
    !auth.currentUser ||
    auth.currentUser.uid !== myUid ||
    !groupId ||
    groupId.startsWith('grp_srv_') ||
    isFirestoreQuotaCooldownActive()
  ) {
    onUpdate([]);
    return () => {};
  }
  const q = query(
    collection(db, GROUP_CALLS_COLLECTION, groupId, 'participants'),
    where('groupMemberUids', 'array-contains', myUid),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: GroupCallParticipantDoc[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as GroupCallParticipantDoc;
        if (d && d.uid && d.active) list.push(d);
      });
      onUpdate(list);
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        return;
      }
      if (isPermissionDeniedError(err)) {
        onUpdate([]);
        return;
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export function subscribeIncomingGroupSignals(
  groupId: string,
  myUid: string,
  onAdded: (signal: GroupCallSignalDoc) => void,
  onError?: (err: Error) => void
): () => void {
  if (
    !auth.currentUser ||
    auth.currentUser.uid !== myUid ||
    !groupId ||
    groupId.startsWith('grp_srv_') ||
    isFirestoreQuotaCooldownActive()
  ) {
    return () => {};
  }
  const q = query(
    collection(db, GROUP_CALLS_COLLECTION, groupId, 'signals'),
    where('toUid', '==', myUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const d = change.doc.data() as GroupCallSignalDoc;
          if (d && d.id && d.payload) onAdded(d);
        }
      });
    },
    (err) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
        return;
      }
      if (isPermissionDeniedError(err)) {
        return;
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}
