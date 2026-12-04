import { initializeApp } from 'firebase/app';
import {
  Auth,
  getAuth,
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  browserPopupRedirectResolver,
  setPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  signInAnonymously,
  signOut,
  onAuthStateChanged,
  User
} from 'firebase/auth';
import {
  enableNetwork,
  getFirestore,
  initializeFirestore,
  Firestore,
  doc,
  getDocFromServer,
  getDoc,
  setDoc,
  collection,
  getDocs,
  deleteDoc,
  onSnapshot
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App
const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

function createAuthInstance(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence
      ],
      popupRedirectResolver: browserPopupRedirectResolver
    });
  } catch {
    return getAuth(app);
  }
}

// CRITICAL: Initialize Auth before Firestore so auth-internal provider is ready immediately;
// must use firestoreDatabaseId specified in firebase-applet-config.json
export const auth = createAuthInstance();
export const db = createFirestoreInstance();
export const googleProvider = new GoogleAuthProvider();

const FB_AUTH_IDB_NAME = 'firebaseLocalStorageDb';
const FB_AUTH_IDB_STORE = 'firebaseLocalStorage';
const FB_AUTH_BACKUP_KEY = 'owen_fb_auth_backup_v1';

export async function waitForAuthReady(): Promise<User | null> {
  try {
    await auth.authStateReady();
  } catch {}
  return auth.currentUser;
}

export async function ensureAuthPersistence(): Promise<void> {
  await waitForAuthReady();
  if (auth.currentUser) return;
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
  } catch {
    try {
      await setPersistence(auth, browserLocalPersistence);
    } catch {}
  }
}

export async function backupFirebaseAuthSession(): Promise<void> {
  if (typeof window === 'undefined' || !window.localStorage || !window.indexedDB) return;
  try {
    if (!auth.currentUser) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const timer = window.setTimeout(done, 1500);
      try {
        const req = window.indexedDB.open(FB_AUTH_IDB_NAME);
        req.onerror = () => {
          window.clearTimeout(timer);
          done();
        };
        req.onsuccess = () => {
          const idb = req.result;
          try {
            if (!idb.objectStoreNames.contains(FB_AUTH_IDB_STORE)) {
              idb.close();
              window.clearTimeout(timer);
              done();
              return;
            }
            const tx = idb.transaction(FB_AUTH_IDB_STORE, 'readonly');
            const store = tx.objectStore(FB_AUTH_IDB_STORE);
            const allReq = store.getAll();
            allReq.onsuccess = () => {
              try {
                const rows = Array.isArray(allReq.result) ? allReq.result : [];
                const authRows = rows.filter(
                  (r: any) => r && typeof r.fbase_key === 'string' && r.fbase_key.startsWith('firebase:authUser:') && r.value
                );
                if (authRows.length > 0) {
                  localStorage.setItem(FB_AUTH_BACKUP_KEY, JSON.stringify(authRows));
                }
              } catch {}
            };
            tx.oncomplete = () => {
              try { idb.close(); } catch {}
              window.clearTimeout(timer);
              done();
            };
            tx.onerror = () => {
              try { idb.close(); } catch {}
              window.clearTimeout(timer);
              done();
            };
          } catch {
            try { idb.close(); } catch {}
            window.clearTimeout(timer);
            done();
          }
        };
      } catch {
        window.clearTimeout(timer);
        done();
      }
    });
  } catch {}
}

export async function restoreFirebaseAuthSessionIfNeeded(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.localStorage || !window.indexedDB) return false;
  try {
    if (auth.currentUser) return false;
    if (localStorage.getItem('owen_session_mode') === 'signed_out') return false;
    const rawBackup = localStorage.getItem(FB_AUTH_BACKUP_KEY);
    if (!rawBackup) return false;
    const parsed = JSON.parse(rawBackup);
    if (!Array.isArray(parsed) || parsed.length === 0) return false;

    const validRows = parsed.filter(
      (r: any) => r && typeof r.fbase_key === 'string' && r.fbase_key.startsWith('firebase:authUser:') && r.value
    );
    if (validRows.length === 0) return false;

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (val: boolean) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };
      const timer = window.setTimeout(() => done(false), 1800);
      try {
        const req = window.indexedDB.open(FB_AUTH_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          try {
            const dbInst = req.result;
            if (!dbInst.objectStoreNames.contains(FB_AUTH_IDB_STORE)) {
              dbInst.createObjectStore(FB_AUTH_IDB_STORE, { keyPath: 'fbase_key' });
            }
          } catch {}
        };
        req.onerror = () => {
          window.clearTimeout(timer);
          done(false);
        };
        req.onsuccess = () => {
          const idb = req.result;
          try {
            if (!idb.objectStoreNames.contains(FB_AUTH_IDB_STORE)) {
              idb.close();
              window.clearTimeout(timer);
              done(false);
              return;
            }
            const tx = idb.transaction(FB_AUTH_IDB_STORE, 'readwrite');
            const store = tx.objectStore(FB_AUTH_IDB_STORE);
            const existingReq = store.getAll();
            let restored = false;
            existingReq.onsuccess = () => {
              const existingRows = Array.isArray(existingReq.result) ? existingReq.result : [];
              const hasAuth = existingRows.some(
                (r: any) => r && typeof r.fbase_key === 'string' && r.fbase_key.startsWith('firebase:authUser:') && r.value
              );
              if (!hasAuth) {
                for (const row of validRows) {
                  try {
                    store.put(row);
                    restored = true;
                  } catch {}
                }
              }
            };
            tx.oncomplete = () => {
              try { idb.close(); } catch {}
              window.clearTimeout(timer);
              done(restored);
            };
            tx.onerror = () => {
              try { idb.close(); } catch {}
              window.clearTimeout(timer);
              done(false);
            };
          } catch {
            try { idb.close(); } catch {}
            window.clearTimeout(timer);
            done(false);
          }
        };
      } catch {
        window.clearTimeout(timer);
        done(false);
      }
    });
  } catch {
    return false;
  }
}

export function clearFirebaseAuthBackup(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    localStorage.removeItem(FB_AUTH_BACKUP_KEY);
  } catch {}
}

// Error Handling Infrastructure conforming to FirestoreErrorInfo
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function extractFirestoreErrorDetails(err: unknown): {
  error: string;
  path: string;
  operationType: string;
} {
  if (!err) return { error: '', path: '', operationType: '' };
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: unknown;
        path?: unknown;
        operationType?: unknown;
      };
      return {
        error: typeof parsed?.error === 'string' ? parsed.error.trim() : raw.trim(),
        path: typeof parsed?.path === 'string' ? parsed.path.trim() : '',
        operationType: typeof parsed?.operationType === 'string' ? parsed.operationType.trim() : ''
      };
    } catch {
      // Keep original string if not JSON
    }
  }
  return { error: raw.trim(), path: '', operationType: '' };
}

export function extractRawErrorMessage(err: unknown): string {
  return extractFirestoreErrorDetails(err).error;
}

const SESSION_QUOTA_COOLDOWN_KEY = 'owen_fb_quota_until_v1';

let quotaCooldownUntilMs = (() => {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.sessionStorage.getItem(SESSION_QUOTA_COOLDOWN_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > Date.now() ? parsed : 0;
  } catch {
    return 0;
  }
})();

export function markFirestoreQuotaCooldown(durationMs = 5 * 60 * 1000): void {
  quotaCooldownUntilMs = Math.max(quotaCooldownUntilMs, Date.now() + durationMs);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(SESSION_QUOTA_COOLDOWN_KEY, String(quotaCooldownUntilMs));
    } catch {}
  }
}

export function isFirestoreQuotaCooldownActive(): boolean {
  if (Date.now() < quotaCooldownUntilMs) return true;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(SESSION_QUOTA_COOLDOWN_KEY);
      const parsed = raw ? Number(raw) : 0;
      if (Number.isFinite(parsed) && parsed > Date.now()) {
        quotaCooldownUntilMs = parsed;
        return true;
      }
    } catch {}
  }
  return false;
}

export function isFirestoreQuotaError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  if (code === 'resource-exhausted') return true;
  const lower = extractFirestoreErrorDetails(err).error.toLowerCase();
  return (
    lower.includes('resource-exhausted') ||
    lower.includes('quota limit exceeded') ||
    lower.includes('quota exceeded') ||
    lower.includes('free daily read units')
  );
}

export function isFirestorePermissionError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  if (code === 'permission-denied') return true;
  const lower = extractFirestoreErrorDetails(err).error.toLowerCase();
  return (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission denied')
  );
}

export function isIgnorableFirestoreError(err: unknown): boolean {
  const lower = extractRawErrorMessage(err).toLowerCase();
  if (!lower) return true;
  return (
    lower.includes('aborted') ||
    lower.includes('already-exists') ||
    lower.includes('cancelled') ||
    lower.includes('canceled') ||
    lower.includes('popup-closed-by-user') ||
    lower.includes('cancelled-popup-request')
  );
}

export function formatFriendlyFirestoreError(
  err: unknown,
  fallback = 'Syncing with room — please try again.'
): string {
  if (isFirestoreQuotaError(err)) {
    markFirestoreQuotaCooldown();
    return 'Daily cloud database quota reached — using live server rooms and local saves automatically.';
  }
  const { error: raw, path } = extractFirestoreErrorDetails(err);
  const lower = raw.toLowerCase();
  const pathLower = path.toLowerCase();
  if (!lower) return fallback;
  const hasSignedInUser = Boolean(auth.currentUser?.uid);
  if (lower.includes('auth/unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Domain "${host}" needs to be added to Firebase Console -> Authentication -> Settings -> Authorized domains.`;
  }
  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission denied')
  ) {
    if (pathLower.includes('gameinvites')) {
      return hasSignedInUser
        ? 'Could not deliver direct invite right now — copy the room link or share your room code instead.'
        : 'Sign in with Google once to send direct invites, or share your room code.';
    }
    if (pathLower.includes('chessrooms') || pathLower.includes('arcaderooms')) {
      return hasSignedInUser
        ? 'Could not create or access that game room — please retry or share a fresh room code.'
        : 'Sign in with Google once to create or join online game rooms.';
    }
    if (pathLower.includes('parties') || pathLower.includes('partyinvites')) {
      return hasSignedInUser
        ? 'Could not update party or send party invite right now — please retry.'
        : 'Sign in with Google once to update your party or send party invites.';
    }
    if (pathLower.includes('chatthreads') || pathLower.includes('chatmessages') || pathLower.includes('groupchats')) {
      return hasSignedInUser
        ? 'Could not sync chat message right now — please retry.'
        : 'Sign in with Google once to send chat messages.';
    }
    return hasSignedInUser
      ? 'Could not complete action right now — please retry or share your room code.'
      : 'Sign in with Google once to use online features.';
  }
  if (lower.includes('offline') || lower.includes('network') || lower.includes('unavailable')) {
    return 'Reconnecting to server — please check your connection.';
  }
  if (lower.includes('not-found') || lower.includes('does not exist') || lower.includes('was closed')) {
    return 'Room or party is no longer active.';
  }
  if (lower.includes('not your turn')) {
    return 'Waiting for the active teammate or opponent to move.';
  }
  if (lower.includes('aborted') || lower.includes('failed-precondition')) {
    return 'Game state updated — synced to latest move.';
  }
  if (raw.startsWith('{') || raw.includes('authInfo')) {
    return fallback;
  }
  return raw;
}

export function isFirestoreNetworkOrOfflineError(err: unknown): boolean {
  if (!err) return false;
  const code = String((err as { code?: string } | null)?.code || '').toLowerCase();
  if (code === 'unavailable' || code === 'deadline-exceeded') return true;
  const lower = extractFirestoreErrorDetails(err).error.toLowerCase();
  return (
    lower.includes('client is offline') ||
    lower.includes('failed to get document because the client is offline') ||
    lower.includes('unavailable') ||
    lower.includes('could not reach cloud firestore backend') ||
    lower.includes('network-request-failed')
  );
}

let inflightNetworkEnable: Promise<void> | null = null;

export async function ensureFirestoreNetwork(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (inflightNetworkEnable) {
    return inflightNetworkEnable;
  }
  inflightNetworkEnable = enableNetwork(db)
    .catch(() => {})
    .finally(() => {
      inflightNetworkEnable = null;
    });
  return inflightNetworkEnable;
}

export async function withFirestoreNetworkRecovery<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (
      !isFirestoreQuotaError(err) &&
      !isFirestorePermissionError(err) &&
      isFirestoreNetworkOrOfflineError(err) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      await ensureFirestoreNetwork();
      await new Promise(resolve => setTimeout(resolve, 300));
      return await fn();
    }
    throw err;
  }
}

const SESSION_CONN_FLAG = 'owen_fb_conn_checked_v1';

// Connection check using getDocFromServer per SDK guidelines
export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (isFirestoreQuotaCooldownActive()) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    try {
      sessionStorage.setItem(SESSION_CONN_FLAG, '1');
    } catch {}
    return true;
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      markFirestoreQuotaCooldown();
      return false;
    }
    if (isFirestoreNetworkOrOfflineError(error)) {
      try {
        await ensureFirestoreNetwork();
        await getDocFromServer(doc(db, 'test', 'connection'));
        try {
          sessionStorage.setItem(SESSION_CONN_FLAG, '1');
        } catch {}
        return true;
      } catch (retryError) {
        if (isFirestoreQuotaError(retryError)) {
          markFirestoreQuotaCooldown();
          return false;
        }
        const message = retryError instanceof Error ? retryError.message : String(retryError || '');
        if (message.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        } else if (isFirestoreNetworkOrOfflineError(retryError)) {
          console.warn('Firestore client is temporarily offline or network restricted.');
        } else {
          try {
            sessionStorage.setItem(SESSION_CONN_FLAG, '1');
          } catch {}
          return true;
        }
        return false;
      }
    }
    try {
      sessionStorage.setItem(SESSION_CONN_FLAG, '1');
    } catch {}
    return true;
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}
