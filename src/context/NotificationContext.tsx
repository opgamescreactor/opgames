import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  auth,
  ensureFirestoreNetwork,
  isFirestoreQuotaError,
  markFirestoreQuotaCooldown
} from '../services/firebase';
import { useAuth } from './AuthContext';
import {
  ChatProfile,
  ChatThread,
  GroupChat,
  UserContact,
  deriveFriendCode,
  fetchDiscoverableProfilesCached,
  getCachedDirectoryProfiles,
  getDiscoverablePreference,
  isProfileOnlineNow,
  subscribeMyChatThreads,
  subscribeMyContacts,
  subscribeMyGroupChats,
  timestampToMs
} from '../services/chatService';
import {
  GameInvite,
  respondToGameInvite,
  subscribeMyGameInvites
} from '../services/inviteService';
import {
  canUseSameOriginServer,
  checkSameOriginServerSupported,
  respondServerGameInvite,
  sendServerHeartbeat,
  subscribeServerInvitesWs
} from '../services/serverRelay';
import { watchChessRoomSummary } from '../services/chessRoomService';
import { watchArcadeRoomSummary } from '../services/arcadeRoomService';
import type { PieceColor } from '../utils/chessEngine';
import type { ArcadeGameType, ArcadePlayer } from '../utils/arcadeEngines';
import { getArcadeGameMeta } from '../utils/arcadeEngines';

export type AppSpaceType = 'home' | 'games' | 'apps' | 'music' | 'chess' | 'rooms' | 'leaderboard' | 'tools' | 'saved';

export interface ChatPeerTarget {
  userId: string;
  displayName: string;
  friendCode: string;
  avatarId: string;
}

export interface TrackedChessRoom {
  code: string;
  mySide: PieceColor;
}

export interface TrackedArcadeRoom {
  code: string;
  mySide: ArcadePlayer;
  gameType: ArcadeGameType;
  gameTitle: string;
}

export type AppToastKind = 'chat' | 'turn' | 'invite' | 'info';

export interface AppToast {
  id: string;
  kind: AppToastKind;
  title: string;
  body: string;
  avatarId?: string;
  emoji?: string;
  createdAt: number;
  chatTarget?: ChatPeerTarget;
  groupId?: string;
  targetSpace?: 'chess' | 'rooms';
  roomCode?: string;
  invite?: GameInvite;
  onAcceptCustom?: () => void;
  onDeclineCustom?: () => void;
  acceptLabel?: string;
}

interface NotificationContextValue {
  toasts: AppToast[];
  dismissToast: (id: string) => void;
  contacts: UserContact[];
  directoryProfiles: ChatProfile[];
  refreshDirectoryProfiles: (force?: boolean) => Promise<ChatProfile[]>;
  directThreads: ChatThread[];
  groupChats: GroupChat[];
  upsertGroupChat: (group: GroupChat) => void;
  allInvites: GameInvite[];
  incomingInvites: GameInvite[];
  outgoingInvites: GameInvite[];
  lastAcceptedInvite: GameInvite | null;
  pendingChessJoinCode: string | null;
  pendingChessPreferredTeam: PieceColor | null;
  clearPendingChessJoinCode: () => void;
  pendingArcadeJoinCode: string | null;
  pendingArcadePreferredTeam: ArcadePlayer | null;
  clearPendingArcadeJoinCode: () => void;
  pendingChatTarget: ChatPeerTarget | null;
  clearPendingChatTarget: () => void;
  pendingGroupId: string | null;
  openGroupChat: (groupId: string) => void;
  clearPendingGroupId: () => void;
  setChatOpenState: (open: boolean, activePartnerUid: string | null, activeGroupId?: string | null) => void;
  trackedChessRoom: TrackedChessRoom | null;
  setTrackedChessRoom: (room: TrackedChessRoom | null) => void;
  trackedArcadeRoom: TrackedArcadeRoom | null;
  setTrackedArcadeRoom: (room: TrackedArcadeRoom | null) => void;
  openChatWithPeer: (peer: ChatPeerTarget) => void;
  openGameRoom: (
    space: 'chess' | 'rooms',
    code?: string,
    preferredTeam?: PieceColor | ArcadePlayer
  ) => void;
  navigateSpace: (space: AppSpaceType) => void;
  acceptGameInvite: (invite: GameInvite) => Promise<void>;
  declineGameInvite: (invite: GameInvite) => Promise<void>;
  pushTurnToast: (params: { space: 'chess' | 'rooms'; title: string; body: string; roomCode?: string }) => void;
  pushCustomToast: (toast: Omit<AppToast, 'id' | 'createdAt'>, ttlMs?: number) => void;
}

const NotificationContext = createContext<NotificationContextValue | undefined>(undefined);

interface NotificationProviderProps {
  children: React.ReactNode;
  activeSpace: AppSpaceType;
  onNavigateSpace: (space: AppSpaceType) => void;
  onOpenChat: () => void;
}

export const NotificationProvider: React.FC<NotificationProviderProps> = ({
  children,
  activeSpace,
  onNavigateSpace,
  onOpenChat
}) => {
  const { user, profile } = useAuth();
  const isFirebaseReady = Boolean(user?.uid && auth.currentUser?.uid === user.uid);
  const myUid = isFirebaseReady ? user!.uid : '';
  const myDisplayName =
    profile?.displayName || user?.displayName || (myUid ? `Player_${myUid.slice(0, 5)}` : 'Player');
  const myAvatarId = profile?.avatarId || 'melon_classic';

  const [toasts, setToasts] = useState<AppToast[]>([]);
  const [contacts, setContacts] = useState<UserContact[]>([]);
  const [firestoreDirectory, setFirestoreDirectory] = useState<ChatProfile[]>([]);
  const [serverDirectory, setServerDirectory] = useState<ChatProfile[]>([]);
  const [firestoreThreads, setFirestoreThreads] = useState<ChatThread[]>([]);
  const [serverThreads, setServerThreads] = useState<ChatThread[]>([]);
  const [firestoreGroups, setFirestoreGroups] = useState<GroupChat[]>([]);
  const [serverGroups, setServerGroups] = useState<GroupChat[]>([]);
  const [firestoreInvites, setFirestoreInvites] = useState<GameInvite[]>([]);
  const [serverInvites, setServerInvites] = useState<GameInvite[]>([]);

  const [pendingChessJoinCode, setPendingChessJoinCode] = useState<string | null>(null);
  const [pendingChessPreferredTeam, setPendingChessPreferredTeam] = useState<PieceColor | null>(null);
  const [pendingArcadeJoinCode, setPendingArcadeJoinCode] = useState<string | null>(null);
  const [pendingArcadePreferredTeam, setPendingArcadePreferredTeam] = useState<ArcadePlayer | null>(null);
  const [pendingChatTarget, setPendingChatTarget] = useState<ChatPeerTarget | null>(null);
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const [lastAcceptedInvite, setLastAcceptedInvite] = useState<GameInvite | null>(null);

  const [trackedChessRoom, setTrackedChessRoomState] = useState<TrackedChessRoom | null>(null);
  const [trackedArcadeRoom, setTrackedArcadeRoomState] = useState<TrackedArcadeRoom | null>(null);

  const chatOpenRef = useRef<{ isOpen: boolean; partnerUid: string | null; groupId: string | null }>({
    isOpen: false,
    partnerUid: null,
    groupId: null
  });
  const activeSpaceRef = useRef<AppSpaceType>(activeSpace);
  activeSpaceRef.current = activeSpace;
  const contactsRef = useRef<UserContact[]>(contacts);
  contactsRef.current = contacts;
  const firestoreDirectoryRef = useRef<ChatProfile[]>(firestoreDirectory);
  firestoreDirectoryRef.current = firestoreDirectory;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastChimeMsRef = useRef<number>(0);

  const threadVersionMapRef = useRef<Map<string, number>>(new Map());
  const threadsInitializedRef = useRef(false);

  const groupVersionMapRef = useRef<Map<string, number>>(new Map());
  const groupsInitializedRef = useRef(false);

  const seenInviteIdsRef = useRef<Set<string>>(new Set());
  const outgoingStatusRef = useRef<Map<string, string>>(new Map());
  const invitesInitializedRef = useRef(false);

  const chessWatchStateRef = useRef<{ code: string; turn: PieceColor; moveCount: number; opponentJoined: boolean } | null>(null);
  const arcadeWatchStateRef = useRef<{ code: string; turn: ArcadePlayer; moveCount: number; opponentJoined: boolean } | null>(null);

  const playNotificationChime = useCallback((kind: AppToastKind) => {
    const nowMs = Date.now();
    if (nowMs - lastChimeMsRef.current < 900) return;
    lastChimeMsRef.current = nowMs;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const playTone = (freq: number, dur: number, offset: number, vol = 0.08) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(vol, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur);
      };
      if (kind === 'invite') {
        playTone(587.33, 0.09, 0, 0.09);
        playTone(880, 0.14, 0.08, 0.1);
      } else if (kind === 'turn') {
        playTone(523.25, 0.08, 0, 0.08);
        playTone(659.25, 0.12, 0.07, 0.09);
      } else {
        playTone(660, 0.07, 0, 0.07);
        playTone(784, 0.09, 0.06, 0.07);
      }
    } catch {}
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<AppToast, 'id' | 'createdAt'>, ttlMs = 8000) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const full: AppToast = {
        ...toast,
        id,
        createdAt: Date.now()
      };
      setToasts(prev => {
        // Replace older toast of same room/invite/sender/group to keep tray clean
        const filtered = prev.filter(item => {
          if (toast.invite && item.invite?.id === toast.invite.id) return false;
          if (toast.chatTarget && item.chatTarget?.userId === toast.chatTarget.userId) return false;
          if (toast.groupId && item.groupId === toast.groupId) return false;
          if (toast.roomCode && item.roomCode === toast.roomCode && item.kind === toast.kind) return false;
          return true;
        });
        return [full, ...filtered].slice(0, 4);
      });
      playNotificationChime(toast.kind);
      if (ttlMs > 0) {
        window.setTimeout(() => {
          setToasts(prev => prev.filter(t => t.id !== id));
        }, ttlMs);
      }
    },
    [playNotificationChime]
  );

  const directoryProfiles = useMemo<ChatProfile[]>(() => {
    const byUid = new Map<string, ChatProfile>();
    for (const p of firestoreDirectory) {
      if (p?.userId) byUid.set(p.userId, p);
    }
    for (const sp of serverDirectory) {
      if (!sp?.userId) continue;
      const existing = byUid.get(sp.userId);
      if (!existing) {
        byUid.set(sp.userId, sp);
      } else {
        byUid.set(sp.userId, {
          ...existing,
          displayName: sp.displayName || existing.displayName,
          avatarId: sp.avatarId || existing.avatarId,
          discoverable: existing.discoverable || sp.discoverable,
          isOnline: Boolean(sp.isOnline || isProfileOnlineNow(existing)),
          lastSeenAt:
            Math.max(timestampToMs(sp.lastSeenAt), timestampToMs(existing.lastSeenAt)) ||
            sp.lastSeenAt ||
            existing.lastSeenAt,
          updatedAt:
            Math.max(timestampToMs(sp.updatedAt), timestampToMs(existing.updatedAt)) ||
            sp.updatedAt ||
            existing.updatedAt
        });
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
    return list;
  }, [firestoreDirectory, serverDirectory]);

  const invites = useMemo<GameInvite[]>(() => {
    const byId = new Map<string, GameInvite>();
    for (const inv of firestoreInvites) {
      if (inv?.id) byId.set(inv.id, inv);
    }
    for (const inv of serverInvites) {
      if (!inv?.id) continue;
      const prev = byId.get(inv.id);
      if (!prev) {
        byId.set(inv.id, inv);
      } else {
        const prevTs = timestampToMs(prev.updatedAt) || timestampToMs(prev.createdAt);
        const nextTs = timestampToMs(inv.updatedAt) || timestampToMs(inv.createdAt);
        if (nextTs >= prevTs) {
          byId.set(inv.id, inv);
        }
      }
    }
    const list = Array.from(byId.values());
    list.sort(
      (a, b) =>
        (timestampToMs(b.updatedAt) || timestampToMs(b.createdAt)) -
        (timestampToMs(a.updatedAt) || timestampToMs(a.createdAt))
    );
    return list;
  }, [firestoreInvites, serverInvites]);

  const directThreads = useMemo<ChatThread[]>(() => {
    const byId = new Map<string, ChatThread>();
    for (const t of firestoreThreads) {
      if (t?.threadId) byId.set(t.threadId, t);
    }
    for (const st of serverThreads) {
      if (!st?.threadId) continue;
      const prev = byId.get(st.threadId);
      if (!prev) {
        byId.set(st.threadId, st);
      } else {
        const prevMs = timestampToMs(prev.updatedAt) || timestampToMs(prev.createdAt);
        const nextMs = timestampToMs(st.updatedAt) || timestampToMs(st.createdAt);
        if (nextMs >= prevMs) {
          byId.set(st.threadId, {
            ...prev,
            ...st
          });
        }
      }
    }
    const list = Array.from(byId.values());
    list.sort(
      (a, b) =>
        (timestampToMs(b.updatedAt) || timestampToMs(b.createdAt)) -
        (timestampToMs(a.updatedAt) || timestampToMs(a.createdAt))
    );
    return list;
  }, [firestoreThreads, serverThreads]);

  const groupChats = useMemo<GroupChat[]>(() => {
    const byId = new Map<string, GroupChat>();
    for (const g of firestoreGroups) {
      if (g?.id) byId.set(g.id, g);
    }
    for (const sg of serverGroups) {
      if (!sg?.id) continue;
      const prev = byId.get(sg.id);
      if (!prev) {
        byId.set(sg.id, sg);
      } else {
        const prevMs = timestampToMs(prev.updatedAt) || timestampToMs(prev.createdAt);
        const nextMs = timestampToMs(sg.updatedAt) || timestampToMs(sg.createdAt);
        if (nextMs >= prevMs) {
          byId.set(sg.id, {
            ...prev,
            ...sg,
            members: sg.members?.length ? sg.members : prev.members,
            memberUids: sg.memberUids?.length ? sg.memberUids : prev.memberUids
          });
        }
      }
    }
    const list = Array.from(byId.values());
    list.sort(
      (a, b) =>
        (timestampToMs(b.updatedAt) || timestampToMs(b.createdAt)) -
        (timestampToMs(a.updatedAt) || timestampToMs(a.createdAt))
    );
    return list;
  }, [firestoreGroups, serverGroups]);

  const upsertGroupChat = useCallback((group: GroupChat) => {
    if (!group?.id) return;
    setServerGroups(prev => {
      const rest = prev.filter(g => g.id !== group.id);
      return [group, ...rest];
    });
  }, []);

  const refreshDirectoryProfiles = useCallback(
    async (force = false): Promise<ChatProfile[]> => {
      if (!isFirebaseReady || !myUid) {
        setFirestoreDirectory([]);
        setServerDirectory([]);
        return [];
      }
      const contactUids = contactsRef.current.map(c => c.contactUid);
      const [fsList, srvSnapshot] = await Promise.all([
        fetchDiscoverableProfilesCached(force, contactUids).catch(
          () => firestoreDirectoryRef.current
        ),
        canUseSameOriginServer()
          ? checkSameOriginServerSupported(false).then((ok) =>
              ok
                ? sendServerHeartbeat({
                    displayName: myDisplayName,
                    avatarId: myAvatarId,
                    discoverable: getDiscoverablePreference(),
                    isOnline: true
                  }).catch(() => null)
                : null
            )
          : Promise.resolve(null)
      ]);
      setFirestoreDirectory(fsList);
      if (srvSnapshot) {
        setServerDirectory(srvSnapshot.players);
        setServerInvites(srvSnapshot.invites);
        if (Array.isArray(srvSnapshot.groups)) setServerGroups(srvSnapshot.groups);
        if (Array.isArray(srvSnapshot.threads)) setServerThreads(srvSnapshot.threads);
      }
      return fsList;
    },
    [isFirebaseReady, myUid, myDisplayName, myAvatarId]
  );

  // Subscribe to contacts, shared chat threads, group chats, game invites, and fetch live directory on sign-in
  useEffect(() => {
    if (!isFirebaseReady || !myUid) {
      setContacts([]);
      setFirestoreDirectory([]);
      setServerDirectory([]);
      setFirestoreThreads([]);
      setServerThreads([]);
      setFirestoreGroups([]);
      setServerGroups([]);
      setFirestoreInvites([]);
      setServerInvites([]);
      threadsInitializedRef.current = false;
      threadVersionMapRef.current.clear();
      groupsInitializedRef.current = false;
      groupVersionMapRef.current.clear();
      invitesInitializedRef.current = false;
      seenInviteIdsRef.current.clear();
      outgoingStatusRef.current.clear();
      return;
    }

    let cancelled = false;
    const handleSubError = (err: unknown) => {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaCooldown();
      }
    };

    const cached = getCachedDirectoryProfiles();
    if (cached.length > 0) {
      setFirestoreDirectory(cached);
    }

    const loadLiveDirectory = (forceFetch: boolean) =>
      fetchDiscoverableProfilesCached(
        forceFetch,
        contactsRef.current.map(c => c.contactUid)
      )
        .then((list) => {
          if (!cancelled) setFirestoreDirectory(list);
        })
        .catch((err) => {
          handleSubError(err);
          // Retry once shortly after boot in case Firestore was still initializing
          if (!cancelled && forceFetch) {
            window.setTimeout(() => {
              if (!cancelled) {
                void ensureFirestoreNetwork().then(() =>
                  fetchDiscoverableProfilesCached(
                    true,
                    contactsRef.current.map(c => c.contactUid)
                  )
                    .then((list) => {
                      if (!cancelled) setFirestoreDirectory(list);
                    })
                    .catch(handleSubError)
                );
              }
            }, 2500);
          }
        });

    void loadLiveDirectory(true);

    const onFocus = () => {
      if (!cancelled) {
        void loadLiveDirectory(false);
      }
    };
    const onOnline = () => {
      if (!cancelled) {
        void ensureFirestoreNetwork().then(() => {
          if (!cancelled) void loadLiveDirectory(true);
        });
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);

    const unsubContacts = subscribeMyContacts(
      myUid,
      (list) => {
        setContacts(list);
        const dirUids = new Set(firestoreDirectoryRef.current.map(p => p.userId));
        if (list.some(c => c.contactUid && !dirUids.has(c.contactUid))) {
          void fetchDiscoverableProfilesCached(
            false,
            list.map(c => c.contactUid)
          )
            .then((updated) => {
              if (!cancelled) setFirestoreDirectory(updated);
            })
            .catch(() => {});
        }
      },
      handleSubError
    );

    const unsubThreads = subscribeMyChatThreads(
      myUid,
      (threadList: ChatThread[]) => {
        setFirestoreThreads(threadList);
      },
      handleSubError
    );

    const unsubGroups = subscribeMyGroupChats(
      myUid,
      (groupsList: GroupChat[]) => {
        setFirestoreGroups(groupsList);
      },
      handleSubError
    );

    const unsubInvites = subscribeMyGameInvites(
      myUid,
      (list: GameInvite[]) => {
        setFirestoreInvites(list);
      },
      handleSubError
    );

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      unsubContacts();
      unsubThreads();
      unsubGroups();
      unsubInvites();
    };
  }, [isFirebaseReady, myUid]);

  // Parallel server-relay WebSocket + heartbeat sync (zero Firestore reads) so invites, threads & groups work even if daily quota runs out
  useEffect(() => {
    if (!isFirebaseReady || !myUid || !canUseSameOriginServer()) {
      return;
    }

    let cancelled = false;
    const discoverable = getDiscoverablePreference();

    const unsubWs = subscribeServerInvitesWs({
      uid: myUid,
      displayName: myDisplayName,
      avatarId: myAvatarId,
      discoverable,
      onSync: (snap) => {
        if (cancelled) return;
        setServerDirectory(snap.players);
        setServerInvites(snap.invites);
        if (Array.isArray(snap.groups)) setServerGroups(snap.groups);
        if (Array.isArray(snap.threads)) setServerThreads(snap.threads);
      }
    });

    void checkSameOriginServerSupported(false).then((supported) => {
      if (!supported || cancelled) return;
      void sendServerHeartbeat({
        displayName: myDisplayName,
        avatarId: myAvatarId,
        discoverable,
        isOnline: true
      })
        .then((snap) => {
          if (cancelled) return;
          setServerDirectory(snap.players);
          setServerInvites(snap.invites);
          if (Array.isArray(snap.groups)) setServerGroups(snap.groups);
          if (Array.isArray(snap.threads)) setServerThreads(snap.threads);
        })
        .catch(() => {});
    });

    return () => {
      cancelled = true;
      unsubWs();
    };
  }, [isFirebaseReady, myUid, myDisplayName, myAvatarId]);

  // Surface unread direct message toasts uniformly across Firestore and server relay
  useEffect(() => {
    if (!isFirebaseReady || !myUid) return;

    if (!threadsInitializedRef.current) {
      if (directThreads.length === 0) return;
      threadsInitializedRef.current = true;
      for (const t of directThreads) {
        threadVersionMapRef.current.set(t.threadId, timestampToMs(t.updatedAt) || timestampToMs(t.createdAt));
      }
      return;
    }

    for (const t of directThreads) {
      const prevMs = threadVersionMapRef.current.get(t.threadId) || 0;
      const nextMs = timestampToMs(t.updatedAt) || timestampToMs(t.createdAt) || Date.now();
      if (nextMs <= prevMs) continue;
      threadVersionMapRef.current.set(t.threadId, nextMs);

      const senderUid = t.lastMessageSenderUid;
      if (!senderUid || senderUid === myUid || !t.lastMessageText) continue;

      const viewingSameChat =
        chatOpenRef.current.isOpen &&
        chatOpenRef.current.partnerUid === senderUid &&
        (typeof document === 'undefined' || document.visibilityState === 'visible');
      if (viewingSameChat) continue;

      const isMeA = t.userAUid === myUid;
      const senderName = isMeA ? t.userBName : t.userAName;
      const senderAvatar = isMeA ? t.userBAvatarId : t.userAAvatarId;

      pushToast(
        {
          kind: 'chat',
          title: `${senderName} texted you`,
          body: t.lastMessageText,
          avatarId: senderAvatar,
          chatTarget: {
            userId: senderUid,
            displayName: senderName,
            friendCode: deriveFriendCode(senderUid),
            avatarId: senderAvatar
          }
        },
        8000
      );
    }
  }, [directThreads, isFirebaseReady, myUid, pushToast]);

  // Surface unread group message toasts uniformly across Firestore and server relay
  useEffect(() => {
    if (!isFirebaseReady || !myUid) return;

    if (!groupsInitializedRef.current) {
      if (groupChats.length === 0) return;
      groupsInitializedRef.current = true;
      for (const g of groupChats) {
        groupVersionMapRef.current.set(g.id, timestampToMs(g.updatedAt) || timestampToMs(g.createdAt));
      }
      return;
    }

    for (const g of groupChats) {
      const prevMs = groupVersionMapRef.current.get(g.id) || 0;
      const nextMs = timestampToMs(g.updatedAt) || timestampToMs(g.createdAt) || Date.now();
      if (nextMs <= prevMs) continue;
      groupVersionMapRef.current.set(g.id, nextMs);

      const senderUid = g.lastMessageSenderUid;
      if (!senderUid || senderUid === myUid || !g.lastMessageText) continue;

      const viewingSameGroup =
        chatOpenRef.current.isOpen &&
        chatOpenRef.current.groupId === g.id &&
        (typeof document === 'undefined' || document.visibilityState === 'visible');
      if (viewingSameGroup) continue;

      pushToast(
        {
          kind: 'chat',
          title: `${g.name}: ${g.lastMessageSenderName || 'Member'}`,
          body: g.lastMessageText,
          emoji: g.avatarEmoji || '🍉',
          groupId: g.id
        },
        8000
      );
    }
  }, [groupChats, isFirebaseReady, myUid, pushToast]);

  // Surface invite arrival/acceptance toasts uniformly across Firestore and server relay
  useEffect(() => {
    if (!isFirebaseReady || !myUid) return;

    if (!invitesInitializedRef.current) {
      invitesInitializedRef.current = true;
      const now = Date.now();
      for (const inv of invites) {
        seenInviteIdsRef.current.add(inv.id);
        if (inv.fromUid === myUid) {
          outgoingStatusRef.current.set(inv.id, inv.status);
        }
        const ageMs = now - (timestampToMs(inv.createdAt) || now);
        if (inv.toUid === myUid && inv.status === 'pending' && ageMs < 120_000) {
          pushToast(
            {
              kind: 'invite',
              title: `${inv.fromName} invited you to play ${inv.gameTitle}!`,
              body: 'Tap Accept to jump right into the match — no code needed.',
              avatarId: inv.fromAvatarId,
              invite: inv
            },
            16000
          );
        }
      }
      return;
    }

    for (const inv of invites) {
      if (inv.toUid === myUid && inv.status === 'pending' && !seenInviteIdsRef.current.has(inv.id)) {
        seenInviteIdsRef.current.add(inv.id);
        pushToast(
          {
            kind: 'invite',
            title: `${inv.fromName} invited you to play ${inv.gameTitle}!`,
            body: 'Tap Accept to join immediately.',
            avatarId: inv.fromAvatarId,
            invite: inv
          },
          16000
        );
      } else if (inv.fromUid === myUid) {
        const prevStatus = outgoingStatusRef.current.get(inv.id);
        outgoingStatusRef.current.set(inv.id, inv.status);
        if (prevStatus === 'pending' && inv.status === 'accepted') {
          const targetSpace = inv.gameKind === 'chess' ? 'chess' : 'rooms';
          pushToast(
            {
              kind: 'turn',
              title: `${inv.toName} accepted your ${inv.gameTitle} invite!`,
              body: 'Your opponent is entering the room now.',
              targetSpace,
              roomCode: inv.roomCode
            },
            8000
          );
        }
      }
    }
  }, [invites, isFirebaseReady, myUid, pushToast]);

  // Background Chess Turn Watcher (fires when user browses outside Chess tab)
  useEffect(() => {
    if (!trackedChessRoom || !isFirebaseReady || activeSpace === 'chess') {
      chessWatchStateRef.current = null;
      return;
    }

    const unsub = watchChessRoomSummary(
      trackedChessRoom.code,
      trackedChessRoom.mySide,
      summary => {
        const prev = chessWatchStateRef.current;
        chessWatchStateRef.current = {
          code: summary.code,
          turn: summary.turn,
          moveCount: summary.moveCount,
          opponentJoined: summary.opponentJoined
        };
        if (!prev || prev.code !== summary.code) return;

        if (!prev.opponentJoined && summary.opponentJoined) {
          pushToast(
            {
              kind: 'turn',
              title: `${summary.opponentName || 'Opponent'} joined Chess!`,
              body: `Room ${summary.code} is ready.`,
              targetSpace: 'chess',
              roomCode: summary.code
            },
            9000
          );
          return;
        }

        const becameMyTurn =
          summary.status !== 'finished' &&
          summary.turn === trackedChessRoom.mySide &&
          (prev.turn !== trackedChessRoom.mySide || summary.moveCount > prev.moveCount);

        if (becameMyTurn) {
          pushToast(
            {
              kind: 'turn',
              title: "It's your turn in Chess!",
              body: `${summary.opponentName || 'Opponent'} just moved in room ${summary.code}.`,
              targetSpace: 'chess',
              roomCode: summary.code
            },
            9000
          );
        }
      }
    );

    return () => unsub();
  }, [trackedChessRoom, isFirebaseReady, activeSpace, pushToast]);

  // Background Arcade Turn Watcher (fires when user browses outside Rooms tab)
  useEffect(() => {
    if (!trackedArcadeRoom || !isFirebaseReady || activeSpace === 'rooms') {
      arcadeWatchStateRef.current = null;
      return;
    }

    const unsub = watchArcadeRoomSummary(
      trackedArcadeRoom.code,
      trackedArcadeRoom.mySide,
      summary => {
        const prev = arcadeWatchStateRef.current;
        arcadeWatchStateRef.current = {
          code: summary.code,
          turn: summary.turn,
          moveCount: summary.moveCount,
          opponentJoined: summary.opponentJoined
        };
        if (!prev || prev.code !== summary.code) return;

        const gameName = getArcadeGameMeta(summary.gameType).name || trackedArcadeRoom.gameTitle;

        if (!prev.opponentJoined && summary.opponentJoined) {
          pushToast(
            {
              kind: 'turn',
              title: `${summary.opponentName || 'Opponent'} joined ${gameName}!`,
              body: `Match ${summary.code} is live.`,
              targetSpace: 'rooms',
              roomCode: summary.code
            },
            9000
          );
          return;
        }

        const becameMyTurn =
          summary.status !== 'finished' &&
          summary.turn === trackedArcadeRoom.mySide &&
          (prev.turn !== trackedArcadeRoom.mySide || summary.moveCount > prev.moveCount);

        if (becameMyTurn) {
          pushToast(
            {
              kind: 'turn',
              title: `It's your turn in ${gameName}!`,
              body: `${summary.opponentName || 'Opponent'} made a move.`,
              targetSpace: 'rooms',
              roomCode: summary.code
            },
            9000
          );
        }
      }
    );

    return () => unsub();
  }, [trackedArcadeRoom, isFirebaseReady, activeSpace, pushToast]);

  const setChatOpenState = useCallback(
    (open: boolean, activePartnerUid: string | null, activeGroupId: string | null = null) => {
      chatOpenRef.current = { isOpen: open, partnerUid: activePartnerUid, groupId: activeGroupId };
    },
    []
  );

  const setTrackedChessRoom = useCallback((room: TrackedChessRoom | null) => {
    setTrackedChessRoomState(prev => {
      if (prev?.code === room?.code && prev?.mySide === room?.mySide) return prev;
      return room;
    });
  }, []);

  const setTrackedArcadeRoom = useCallback((room: TrackedArcadeRoom | null) => {
    setTrackedArcadeRoomState(prev => {
      if (
        prev?.code === room?.code &&
        prev?.mySide === room?.mySide &&
        prev?.gameType === room?.gameType
      ) {
        return prev;
      }
      return room;
    });
  }, []);

  const openChatWithPeer = useCallback(
    (peer: ChatPeerTarget) => {
      setPendingGroupId(null);
      setPendingChatTarget(peer);
      onOpenChat();
    },
    [onOpenChat]
  );

  const openGroupChat = useCallback(
    (groupId: string) => {
      setPendingChatTarget(null);
      setPendingGroupId(groupId);
      onOpenChat();
    },
    [onOpenChat]
  );

  const openGameRoom = useCallback(
    (
      space: 'chess' | 'rooms',
      code?: string,
      preferredTeam?: PieceColor | ArcadePlayer
    ) => {
      if (code) {
        if (space === 'chess') {
          setPendingChessPreferredTeam(
            preferredTeam === 'w' || preferredTeam === 'b' ? preferredTeam : null
          );
          setPendingChessJoinCode(code);
        } else {
          setPendingArcadePreferredTeam(
            preferredTeam === 'p1' || preferredTeam === 'p2' ? preferredTeam : null
          );
          setPendingArcadeJoinCode(code);
        }
      }
      onNavigateSpace(space);
    },
    [onNavigateSpace]
  );

  const acceptGameInvite = useCallback(
    async (invite: GameInvite) => {
      dismissToast(`toast_${invite.id}`);
      setToasts(prev => prev.filter(t => t.invite?.id !== invite.id));
      setLastAcceptedInvite(invite);
      if (invite.id.startsWith('srv_')) {
        setServerInvites(prev =>
          prev.map(i => (i.id === invite.id ? { ...i, status: 'accepted' } : i))
        );
        try {
          await respondServerGameInvite(invite.id, 'accepted');
        } catch {}
      } else {
        try {
          await respondToGameInvite(invite.id, 'accepted');
        } catch {}
      }
      if (invite.gameKind === 'chess') {
        setPendingChessJoinCode(invite.roomCode);
        onNavigateSpace('chess');
      } else {
        setPendingArcadeJoinCode(invite.roomCode);
        onNavigateSpace('rooms');
      }
    },
    [dismissToast, onNavigateSpace]
  );

  const declineGameInvite = useCallback(async (invite: GameInvite) => {
    setToasts(prev => prev.filter(t => t.invite?.id !== invite.id));
    if (invite.id.startsWith('srv_')) {
      setServerInvites(prev =>
        prev.map(i => (i.id === invite.id ? { ...i, status: 'declined' } : i))
      );
      try {
        await respondServerGameInvite(invite.id, 'declined');
      } catch {}
    } else {
      try {
        await respondToGameInvite(invite.id, 'declined');
      } catch {}
    }
  }, []);

  const pushTurnToast = useCallback(
    (params: { space: 'chess' | 'rooms'; title: string; body: string; roomCode?: string }) => {
      if (activeSpaceRef.current === params.space && typeof document !== 'undefined' && document.visibilityState === 'visible') {
        return;
      }
      pushToast(
        {
          kind: 'turn',
          title: params.title,
          body: params.body,
          targetSpace: params.space,
          roomCode: params.roomCode
        },
        8000
      );
    },
    [pushToast]
  );

  const incomingInvites = useMemo(
    () => invites.filter(inv => inv.toUid === myUid && inv.status === 'pending'),
    [invites, myUid]
  );

  const outgoingInvites = useMemo(
    () => invites.filter(inv => inv.fromUid === myUid && inv.status === 'pending'),
    [invites, myUid]
  );

  const value = useMemo<NotificationContextValue>(
    () => ({
      toasts,
      dismissToast,
      contacts,
      directoryProfiles,
      refreshDirectoryProfiles,
      directThreads,
      groupChats,
      upsertGroupChat,
      allInvites: invites,
      incomingInvites,
      outgoingInvites,
      lastAcceptedInvite,
      pendingChessJoinCode,
      pendingChessPreferredTeam,
      clearPendingChessJoinCode: () => {
        setPendingChessJoinCode(null);
        setPendingChessPreferredTeam(null);
      },
      pendingArcadeJoinCode,
      pendingArcadePreferredTeam,
      clearPendingArcadeJoinCode: () => {
        setPendingArcadeJoinCode(null);
        setPendingArcadePreferredTeam(null);
      },
      pendingChatTarget,
      clearPendingChatTarget: () => setPendingChatTarget(null),
      pendingGroupId,
      openGroupChat,
      clearPendingGroupId: () => setPendingGroupId(null),
      setChatOpenState,
      trackedChessRoom,
      setTrackedChessRoom,
      trackedArcadeRoom,
      setTrackedArcadeRoom,
      openChatWithPeer,
      openGameRoom,
      navigateSpace: onNavigateSpace,
      acceptGameInvite,
      declineGameInvite,
      pushTurnToast,
      pushCustomToast: pushToast
    }),
    [
      toasts,
      dismissToast,
      contacts,
      directoryProfiles,
      refreshDirectoryProfiles,
      directThreads,
      groupChats,
      upsertGroupChat,
      invites,
      incomingInvites,
      outgoingInvites,
      lastAcceptedInvite,
      pendingChessJoinCode,
      pendingChessPreferredTeam,
      pendingArcadeJoinCode,
      pendingArcadePreferredTeam,
      pendingChatTarget,
      pendingGroupId,
      openGroupChat,
      setChatOpenState,
      trackedChessRoom,
      setTrackedChessRoom,
      trackedArcadeRoom,
      setTrackedArcadeRoom,
      openChatWithPeer,
      openGameRoom,
      onNavigateSpace,
      acceptGameInvite,
      declineGameInvite,
      pushTurnToast,
      pushToast
    ]
  );

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
};

export function useNotifications(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('useNotifications must be used inside NotificationProvider');
  }
  return ctx;
}
