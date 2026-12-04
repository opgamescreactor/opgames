import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  MessageCircle,
  UserPlus,
  Users,
  Send,
  X,
  Check,
  Copy,
  ArrowLeft,
  Search,
  Eye,
  EyeOff,
  Trash2,
  LogIn,
  Sparkles,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Pin,
  PinOff,
  Gamepad2,
  Play,
  Maximize2,
  Minimize2,
  Phone,
  Video,
  Plus,
  RefreshCw,
  LogOut,
  Settings2
} from 'lucide-react';
import { signInAnonymously } from 'firebase/auth';
import { auth, ensureAuthPersistence, backupFirebaseAuthSession, formatFriendlyFirestoreError } from '../services/firebase';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { useCall } from '../context/CallContext';
import { AVATAR_PRESETS, markRememberedLogin } from '../services/cloudSaveService';
import { ThemeConfig, THEMES } from '../services/themeStore';
import { ARCADE_GAMES, ArcadeGameType } from '../utils/arcadeEngines';
import { isValidInviteTargetUid } from '../services/inviteService';
import {
  refreshGoogleAuthForInvite,
  sendGameInviteWithRoom,
  sendGroupGameInvite
} from '../services/inviteCoordinator';
import {
  GroupCallDoc,
  GroupCallParticipantDoc,
  subscribeGroupCallParticipants,
  subscribeGroupCallRoom
} from '../services/callService';
import {
  ChatMessage,
  ChatProfile,
  GroupMemberSummary,
  GroupMessage,
  addFriendContact,
  addMembersToGroupChat,
  createChatMessageId,
  createGroupChat,
  deriveFriendCode,
  findChatProfileByCodeOrUid,
  formatChatTimestamp,
  getCanonicalThreadMeta,
  getDiscoverablePreference,
  isProfileOnlineNow,
  leaveGroupChat,
  openOrCreateDirectThread,
  removeFriendContact,
  removeMemberFromGroupChat,
  renameGroupChat,
  sendDirectMessage,
  sendGroupMessageWithResolution,
  setDiscoverablePreference,
  subscribeGroupMessages,
  subscribeThreadMessages,
  syncMyChatProfile
} from '../services/chatService';

interface ChatBoxWidgetProps {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  activeTheme?: ThemeConfig;
  onOnlineCountChange?: (count: number) => void;
  musicDock?: { side: 'right' | 'left'; topClearancePx: number };
  isPinnedOpen?: boolean;
  onTogglePinOpen?: () => void;
}

interface PartnerTarget {
  userId: string;
  displayName: string;
  friendCode: string;
  avatarId: string;
}

const GROUP_EMOJI_OPTIONS = ['🍉', '🎮', '♟️', '🔥', '🚀', '👾', '👑', '⚡'];

function getAvatarPreset(avatarId?: string | null) {
  return AVATAR_PRESETS.find((a) => a.id === avatarId) || AVATAR_PRESETS[0];
}

function formatFriendlyChatError(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const errMsg = typeof parsed?.error === 'string' ? parsed.error : '';
      if (errMsg.toLowerCase().includes('missing or insufficient permissions')) {
        return 'Cloud sync unavailable for this chat right now — please retry.';
      }
      if (errMsg) return errMsg;
    } catch {}
  }
  return trimmed;
}

export const ChatBoxWidget: React.FC<ChatBoxWidgetProps> = ({
  isOpen,
  onToggle,
  onClose,
  activeTheme = THEMES.original,
  onOnlineCountChange,
  musicDock = { side: 'right', topClearancePx: 84 },
  isPinnedOpen = false,
  onTogglePinOpen
}) => {
  const [isBarHidden, setIsBarHidden] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsBarHidden(false);
    } else {
      setIsFullscreen(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !isFullscreen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = (activeEl?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || activeEl?.isContentEditable) {
        return;
      }
      e.stopPropagation();
      e.stopImmediatePropagation();
      setIsFullscreen(false);
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [isOpen, isFullscreen]);

  const { user, profile, isAuthReady, loginGoogle, authError, clearAuthError } = useAuth();
  const isFirebaseConnected = Boolean(user?.uid && auth.currentUser && auth.currentUser.uid === user.uid);

  const myUid = isFirebaseConnected ? user!.uid : '';
  const myDisplayName = profile?.displayName || user?.displayName || (myUid ? `Player_${myUid.slice(0, 5)}` : 'Player');
  const myAvatarId = profile?.avatarId || 'melon_classic';
  const myFriendCode = myUid ? deriveFriendCode(myUid) : '';
  const myAvatar = getAvatarPreset(myAvatarId);

  const {
    contacts,
    directoryProfiles: directory,
    refreshDirectoryProfiles,
    directThreads: threads,
    groupChats,
    upsertGroupChat,
    incomingInvites,
    pendingChatTarget,
    clearPendingChatTarget,
    pendingGroupId,
    clearPendingGroupId,
    setChatOpenState,
    openGameRoom,
    acceptGameInvite,
    declineGameInvite
  } = useNotifications();
  const { startCall, startGroupCall, joinGroupCall, callPhase, activeGroupCall } = useCall();

  const [activeTab, setActiveTab] = useState<'chats' | 'groups' | 'people'>('chats');
  const [discoverable, setDiscoverable] = useState<boolean>(() => getDiscoverablePreference());
  const [activePartner, setActivePartner] = useState<PartnerTarget | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [optimisticMessages, setOptimisticMessages] = useState<ChatMessage[]>([]);
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([]);
  const [optimisticGroupMessages, setOptimisticGroupMessages] = useState<GroupMessage[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [messageInput, setMessageInput] = useState('');
  const [isAddingUid, setIsAddingUid] = useState<string | null>(null);
  const [isSigningInGuest, setIsSigningInGuest] = useState(false);
  const [isRefreshingDir, setIsRefreshingDir] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatNotice, setChatNotice] = useState<string | null>(null);

  // Direct Invite Picker state
  const [showInvitePicker, setShowInvitePicker] = useState(false);
  const [inviteSearch, setInviteSearch] = useState('');
  const [invitingGameKey, setInvitingGameKey] = useState<string | null>(null);
  const [failedInviteOption, setFailedInviteOption] = useState<{
    scope: 'direct' | 'group';
    gameKind: 'chess' | 'arcade';
    gameType: 'chess' | ArcadeGameType;
    gameTitle: string;
  } | null>(null);
  const [forceChatPopupRetry, setForceChatPopupRetry] = useState(false);
  const [isRefreshingChatAuth, setIsRefreshingChatAuth] = useState(false);
  const [failedInviteRoomCode, setFailedInviteRoomCode] = useState<{
    code: string;
    gameKind: 'chess' | 'arcade';
  } | null>(null);
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);

  // Group Creation & Management state
  const [showCreateGroupPanel, setShowCreateGroupPanel] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState('');
  const [groupEmojiDraft, setGroupEmojiDraft] = useState('🍉');
  const [selectedGroupMemberUids, setSelectedGroupMemberUids] = useState<string[]>([]);
  const [groupMemberSearch, setGroupMemberSearch] = useState('');
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);

  const [showGroupRoster, setShowGroupRoster] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameEmojiDraft, setRenameEmojiDraft] = useState('🍉');
  const [isUpdatingGroup, setIsUpdatingGroup] = useState(false);

  const [groupCallRoomStatus, setGroupCallRoomStatus] = useState<GroupCallDoc | null>(null);
  const [groupCallRoomParts, setGroupCallRoomParts] = useState<GroupCallParticipantDoc[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const wasActiveGroupPresentRef = useRef<string | null>(null);

  const activeGroup = useMemo(
    () => (activeGroupId ? groupChats.find((g) => g.id === activeGroupId) || null : null),
    [groupChats, activeGroupId]
  );

  // Clear activeGroupId only if the user previously saw it loaded and then it was deleted / user left
  useEffect(() => {
    if (!activeGroupId) {
      wasActiveGroupPresentRef.current = null;
      return;
    }
    const exists = groupChats.some((g) => g.id === activeGroupId);
    if (exists) {
      wasActiveGroupPresentRef.current = activeGroupId;
    } else if (wasActiveGroupPresentRef.current === activeGroupId) {
      setActiveGroupId(null);
      setShowGroupRoster(false);
      wasActiveGroupPresentRef.current = null;
    }
  }, [activeGroupId, groupChats]);

  // Sync open / active partner / active group state to NotificationContext
  useEffect(() => {
    setChatOpenState(isOpen, activePartner?.userId || null, activeGroupId || null);
  }, [isOpen, activePartner?.userId, activeGroupId, setChatOpenState]);

  // Refresh directory profiles whenever ChatBoxWidget is open across Friends, Groups & Add People
  useEffect(() => {
    if (!isOpen || !isFirebaseConnected) return;
    void refreshDirectoryProfiles(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshDirectoryProfiles(false);
      }
    }, 25_000);
    return () => window.clearInterval(interval);
  }, [isOpen, isFirebaseConnected, activeTab, showCreateGroupPanel, refreshDirectoryProfiles]);

  // Report live online peer count up to parent / header badge
  const otherProfiles = useMemo(() => {
    return directory.filter((p) => p.userId !== myUid);
  }, [directory, myUid]);

  const onlinePeersCount = useMemo(() => {
    return otherProfiles.filter((p) => isProfileOnlineNow(p)).length;
  }, [otherProfiles]);

  useEffect(() => {
    if (!isFirebaseConnected || !myUid) {
      onOnlineCountChange?.(0);
    } else {
      onOnlineCountChange?.(onlinePeersCount);
    }
  }, [isFirebaseConnected, myUid, onlinePeersCount, onOnlineCountChange]);

  // Subscribe to active 1v1 thread messages
  const activeThreadId = useMemo(() => {
    if (!myUid || !activePartner?.userId) return '';
    return getCanonicalThreadMeta(myUid, activePartner.userId).threadId;
  }, [myUid, activePartner?.userId]);

  useEffect(() => {
    if (!isFirebaseConnected || !myUid || !activeThreadId) {
      setMessages([]);
      return;
    }

    const unsubMsgs = subscribeThreadMessages(
      activeThreadId,
      myUid,
      (msgs) => {
        setMessages(msgs);
        const confirmedIds = new Set(msgs.map((m) => m.id));
        setOptimisticMessages((prev) => prev.filter((m) => !confirmedIds.has(m.id)));
      },
      (err) => {
        setChatError(err.message);
      },
      activePartner?.userId
    );

    return () => unsubMsgs();
  }, [isFirebaseConnected, myUid, activeThreadId, activePartner?.userId]);

  // Subscribe to active group messages & live group call banner
  useEffect(() => {
    if (!isFirebaseConnected || !myUid || !activeGroupId) {
      setGroupMessages([]);
      setGroupCallRoomStatus(null);
      setGroupCallRoomParts([]);
      return;
    }

    const unsubGroupMsgs = subscribeGroupMessages(
      activeGroupId,
      myUid,
      (msgs) => {
        setGroupMessages(msgs);
        const confirmedIds = new Set(msgs.map((m) => m.id));
        setOptimisticGroupMessages((prev) => prev.filter((m) => !confirmedIds.has(m.id)));
      },
      (err) => setChatError(err.message)
    );

    const unsubRoom = subscribeGroupCallRoom(activeGroupId, (room) => {
      setGroupCallRoomStatus(room);
    });

    const unsubParts = subscribeGroupCallParticipants(activeGroupId, myUid, (parts) => {
      setGroupCallRoomParts(parts);
    });

    return () => {
      unsubGroupMsgs();
      unsubRoom();
      unsubParts();
    };
  }, [isFirebaseConnected, myUid, activeGroupId]);

  const displayedMessages = useMemo(() => {
    if (!activeThreadId) return messages;
    const confirmedIds = new Set(messages.map((m) => m.id));
    const pending = optimisticMessages.filter(
      (m) => m.threadId === activeThreadId && !confirmedIds.has(m.id)
    );
    return pending.length > 0 ? [...messages, ...pending] : messages;
  }, [messages, optimisticMessages, activeThreadId]);

  const displayedGroupMessages = useMemo(() => {
    if (!activeGroupId) return groupMessages;
    const confirmedIds = new Set(groupMessages.map((m) => m.id));
    const pending = optimisticGroupMessages.filter(
      (m) => m.groupId === activeGroupId && !confirmedIds.has(m.id)
    );
    return pending.length > 0 ? [...groupMessages, ...pending] : groupMessages;
  }, [groupMessages, optimisticGroupMessages, activeGroupId]);

  // Scroll to bottom when messages arrive
  useEffect(() => {
    if ((activePartner || activeGroup) && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [displayedMessages.length, displayedGroupMessages.length, activePartner?.userId, activeGroup?.id]);

  const directoryByUid = useMemo(() => {
    const map = new Map<string, ChatProfile>();
    for (const p of directory) {
      map.set(p.userId, p);
    }
    return map;
  }, [directory]);

  const contactUidSet = useMemo(() => {
    return new Set(contacts.map((c) => c.contactUid));
  }, [contacts]);

  // Unified selectable players pool for Create Group / Add Member to Group
  const selectablePeopleForGroup = useMemo<GroupMemberSummary[]>(() => {
    const map = new Map<string, GroupMemberSummary>();
    for (const c of contacts) {
      if (!c.contactUid || c.contactUid === myUid || !isValidInviteTargetUid(c.contactUid)) continue;
      const live = directoryByUid.get(c.contactUid);
      map.set(c.contactUid, {
        uid: c.contactUid,
        displayName: live?.displayName || c.nickname || c.displayName || 'Friend',
        avatarId: live?.avatarId || c.avatarId || 'melon_classic',
        friendCode: c.friendCode || deriveFriendCode(c.contactUid)
      });
    }
    for (const p of otherProfiles) {
      if (!p.userId || p.userId === myUid || !isValidInviteTargetUid(p.userId)) continue;
      if (!map.has(p.userId)) {
        map.set(p.userId, {
          uid: p.userId,
          displayName: p.displayName || 'Player',
          avatarId: p.avatarId || 'melon_classic',
          friendCode: p.friendCode || deriveFriendCode(p.userId)
        });
      }
    }
    const q = groupMemberSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((m) => {
        if (!q) return true;
        return (
          m.displayName.toLowerCase().includes(q) ||
          (m.friendCode || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aOnline = directoryByUid.get(a.uid) ? isProfileOnlineNow(directoryByUid.get(a.uid)!) : false;
        const bOnline = directoryByUid.get(b.uid) ? isProfileOnlineNow(directoryByUid.get(b.uid)!) : false;
        if (aOnline !== bOnline) return aOnline ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
      });
  }, [contacts, otherProfiles, directoryByUid, myUid, groupMemberSearch]);

  const filteredDirectory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = otherProfiles;
    if (!q) return list;
    return list.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        p.friendCode.toLowerCase().includes(q) ||
        p.userId.toLowerCase().includes(q)
    );
  }, [otherProfiles, searchQuery]);

  const onlineDirectory = useMemo(
    () => filteredDirectory.filter((p) => isProfileOnlineNow(p)),
    [filteredDirectory]
  );

  const recentDirectory = useMemo(
    () => filteredDirectory.filter((p) => !isProfileOnlineNow(p)),
    [filteredDirectory]
  );

  const handleCopyFriendCode = async () => {
    if (!myFriendCode) return;
    try {
      await navigator.clipboard.writeText(myFriendCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {}
  };

  const handleToggleDiscoverable = async () => {
    if (!isFirebaseConnected || !myUid) return;
    const next = !discoverable;
    setDiscoverable(next);
    setDiscoverablePreference(next);
    try {
      await syncMyChatProfile({
        uid: myUid,
        displayName: myDisplayName,
        avatarId: myAvatarId,
        isOnline: true,
        discoverable: next,
        force: true
      });
      setChatNotice(next ? 'You are now visible in Add People.' : 'Hidden from public directory.');
      window.setTimeout(() => setChatNotice(null), 2500);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not update visibility.');
    }
  };

  const handleManualDirectoryRefresh = async () => {
    if (isRefreshingDir) return;
    setIsRefreshingDir(true);
    try {
      await refreshDirectoryProfiles(true);
    } finally {
      setIsRefreshingDir(false);
    }
  };

  const handleOpenChatWithTarget = async (target: PartnerTarget) => {
    if (!isFirebaseConnected || !myUid) return;
    setChatError(null);
    setShowInvitePicker(false);
    setActiveGroupId(null);
    setShowGroupRoster(false);
    setActivePartner(target);
    setActiveTab('chats');

    try {
      await syncMyChatProfile({
        uid: myUid,
        displayName: myDisplayName,
        avatarId: myAvatarId,
        isOnline: true
      });
      await openOrCreateDirectThread({
        myProfile: {
          userId: myUid,
          displayName: myDisplayName,
          avatarId: myAvatarId
        },
        targetProfile: target
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not open conversation.');
    }
  };

  const handleOpenGroupConversation = (groupId: string) => {
    setChatError(null);
    setActivePartner(null);
    setShowInvitePicker(false);
    setShowCreateGroupPanel(false);
    setShowGroupRoster(false);
    setActiveGroupId(groupId);
    setActiveTab('groups');
    const targetGroup = groupChats.find((g) => g.id === groupId);
    if (targetGroup) {
      setRenameDraft(targetGroup.name);
      setRenameEmojiDraft(targetGroup.avatarEmoji || '🍉');
    }
  };

  // Auto-open direct chat thread when triggered from a notification toast
  useEffect(() => {
    if (!pendingChatTarget || !isFirebaseConnected || !myUid) return;
    const target = pendingChatTarget;
    clearPendingChatTarget();
    void handleOpenChatWithTarget(target);
  }, [pendingChatTarget, isFirebaseConnected, myUid]);

  // Auto-open group chat when triggered from a group notification toast
  useEffect(() => {
    if (!pendingGroupId || !isFirebaseConnected || !myUid) return;
    const gid = pendingGroupId;
    clearPendingGroupId();
    handleOpenGroupConversation(gid);
  }, [pendingGroupId, isFirebaseConnected, myUid]);

  const handleAddFriend = async (target: PartnerTarget, openChatAfter: boolean = false) => {
    if (!isFirebaseConnected || !myUid) return;
    setChatError(null);
    setIsAddingUid(target.userId);
    try {
      await addFriendContact(myUid, target);
      setChatNotice(`Added ${target.displayName} to Friends!`);
      window.setTimeout(() => setChatNotice(null), 2500);
      if (openChatAfter) {
        await handleOpenChatWithTarget(target);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not add friend.');
    } finally {
      setIsAddingUid(null);
    }
  };

  const handleLookupAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setChatError(null);
    try {
      const found = await findChatProfileByCodeOrUid(searchQuery.trim(), otherProfiles);
      if (!found) {
        setChatError('No logged-in Firebase user matched that Friend Code or User ID.');
        return;
      }
      if (found.userId === myUid) {
        setChatError('That is your own Friend Code!');
        return;
      }
      await handleAddFriend(found, true);
      setSearchQuery('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Lookup failed.');
    }
  };

  const handleRemoveFriend = async (contactUid: string) => {
    if (!myUid) return;
    setChatError(null);
    try {
      await removeFriendContact(myUid, contactUid);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not remove friend.');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myUid) return;
    const draft = messageInput.trim();
    if (!draft) return;

    if (activeGroup) {
      const targetGroup = activeGroup;
      const clientMessageId = createChatMessageId();
      setMessageInput('');
      setChatError(null);

      setOptimisticGroupMessages((prev) => [
        ...prev,
        {
          id: clientMessageId,
          groupId: targetGroup.id,
          senderUid: myUid,
          senderName: myDisplayName,
          senderAvatarId: myAvatarId,
          memberUids: targetGroup.memberUids,
          text: draft,
          inviteGameKind: null,
          inviteGameType: null,
          inviteGameTitle: null,
          inviteRoomCode: null,
          createdAt: Date.now()
        }
      ]);

      try {
        const res = await sendGroupMessageWithResolution({
          groupId: targetGroup.id,
          groupName: targetGroup.name,
          groupEmoji: targetGroup.avatarEmoji,
          members: targetGroup.members,
          myProfile: {
            userId: myUid,
            displayName: myDisplayName,
            avatarId: myAvatarId
          },
          memberUids: targetGroup.memberUids,
          text: draft,
          clientMessageId
        });
        if (res.createdGroup) {
          upsertGroupChat(res.createdGroup);
          setActiveGroupId(res.resolvedGroupId);
          setOptimisticGroupMessages((prev) =>
            prev.map((m) =>
              m.id === clientMessageId ? { ...m, groupId: res.resolvedGroupId } : m
            )
          );
        } else {
          upsertGroupChat({
            ...targetGroup,
            lastMessageText: draft.slice(0, 300),
            lastMessageSenderUid: myUid,
            lastMessageSenderName: myDisplayName,
            updatedAt: Date.now()
          });
        }
      } catch (err) {
        setOptimisticGroupMessages((prev) => prev.filter((m) => m.id !== clientMessageId));
        setMessageInput((curr) => curr || draft);
        setChatError(formatFriendlyFirestoreError(err, 'Failed to send group message.'));
      }
      return;
    }

    if (!activePartner) return;
    const partner = activePartner;
    const clientMessageId = createChatMessageId();
    const threadId = getCanonicalThreadMeta(myUid, partner.userId).threadId;

    setMessageInput('');
    setChatError(null);

    setOptimisticMessages((prev) => [
      ...prev,
      {
        id: clientMessageId,
        threadId,
        senderUid: myUid,
        senderName: myDisplayName,
        senderAvatarId: myAvatarId,
        participantUids: [myUid, partner.userId],
        text: draft,
        createdAt: Date.now()
      }
    ]);

    try {
      await sendDirectMessage({
        myProfile: {
          userId: myUid,
          displayName: myDisplayName,
          avatarId: myAvatarId
        },
        targetProfile: partner,
        text: draft,
        clientMessageId
      });
    } catch (err) {
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== clientMessageId));
      setMessageInput((curr) => curr || draft);
      setChatError(formatFriendlyFirestoreError(err, 'Failed to send message.'));
    }
  };

  const handleInvitePartnerToGame = async (gameOption: {
    gameKind: 'chess' | 'arcade';
    gameType: 'chess' | ArcadeGameType;
    gameTitle: string;
  }) => {
    const activeUid =
      auth.currentUser?.uid && isValidInviteTargetUid(auth.currentUser.uid)
        ? auth.currentUser.uid
        : myUid;
    if (!activePartner || !activeUid || invitingGameKey) return;
    setChatError(null);
    setFailedInviteOption(null);
    setFailedInviteRoomCode(null);
    setInvitingGameKey(gameOption.gameType);

    try {
      const result = await sendGameInviteWithRoom({
        gameKind: gameOption.gameKind,
        gameType: gameOption.gameType,
        gameTitle: gameOption.gameTitle,
        sender: {
          playerId: activeUid,
          displayName: myDisplayName,
          avatarId: myAvatarId
        },
        target: {
          uid: activePartner.userId,
          displayName: activePartner.displayName,
          avatarId: activePartner.avatarId
        },
        alsoSendDirectChatNotice: true
      });

      if (result.ok) {
        setForceChatPopupRetry(false);
        setFailedInviteOption(null);
        setFailedInviteRoomCode(null);
        setShowInvitePicker(false);
        setIsFullscreen(false);
        setChatNotice(result.message);
        window.setTimeout(() => setChatNotice(null), 2600);
        openGameRoom(gameOption.gameKind === 'chess' ? 'chess' : 'rooms', result.roomCode);
        if (!isPinnedOpen) {
          onClose();
        }
      } else {
        if (result.authRequired) {
          setFailedInviteOption({ scope: 'direct', ...gameOption });
        }
        if (result.roomCode) {
          setFailedInviteRoomCode({ code: result.roomCode, gameKind: gameOption.gameKind });
        }
        setChatError(result.message);
      }
    } finally {
      setInvitingGameKey(null);
    }
  };

  const handleInviteGroupToGame = async (gameOption: {
    gameKind: 'chess' | 'arcade';
    gameType: 'chess' | ArcadeGameType;
    gameTitle: string;
  }) => {
    const activeUid =
      auth.currentUser?.uid && isValidInviteTargetUid(auth.currentUser.uid)
        ? auth.currentUser.uid
        : myUid;
    if (!activeGroup || !activeUid || invitingGameKey) return;
    setChatError(null);
    setFailedInviteOption(null);
    setFailedInviteRoomCode(null);
    setInvitingGameKey(gameOption.gameType);

    try {
      const recipientTargets = activeGroup.members
        .filter((m) => m.uid !== activeUid)
        .map((m) => ({
          uid: m.uid,
          displayName: m.displayName,
          avatarId: m.avatarId
        }));

      const result = await sendGroupGameInvite({
        groupId: activeGroup.id,
        groupName: activeGroup.name,
        groupEmoji: activeGroup.avatarEmoji,
        members: activeGroup.members,
        memberUids: activeGroup.memberUids,
        recipientTargets,
        gameKind: gameOption.gameKind,
        gameType: gameOption.gameType,
        gameTitle: gameOption.gameTitle,
        sender: {
          playerId: activeUid,
          displayName: myDisplayName,
          avatarId: myAvatarId
        }
      });

      if (result.ok) {
        if (result.createdGroup) {
          upsertGroupChat(result.createdGroup);
          setActiveGroupId(result.resolvedGroupId || result.createdGroup.id);
        }
        setForceChatPopupRetry(false);
        setFailedInviteOption(null);
        setFailedInviteRoomCode(null);
        setShowInvitePicker(false);
        setIsFullscreen(false);
        setChatNotice(result.message);
        window.setTimeout(() => setChatNotice(null), 2800);
        openGameRoom(gameOption.gameKind === 'chess' ? 'chess' : 'rooms', result.roomCode);
        if (!isPinnedOpen) {
          onClose();
        }
      } else {
        if (result.authRequired) {
          setFailedInviteOption({ scope: 'group', ...gameOption });
        }
        if (result.roomCode) {
          setFailedInviteRoomCode({ code: result.roomCode, gameKind: gameOption.gameKind });
        }
        setChatError(result.message);
      }
    } finally {
      setInvitingGameKey(null);
    }
  };

  const handleRefreshAndRetryInvite = async () => {
    if (!failedInviteOption || isRefreshingChatAuth) return;
    const option = failedInviteOption;
    const shouldForcePopup =
      forceChatPopupRetry || !auth.currentUser || auth.currentUser.isAnonymous;
    setIsRefreshingChatAuth(true);
    setChatError(null);
    setFailedInviteOption(null);
    try {
      await refreshGoogleAuthForInvite(option.gameKind, shouldForcePopup);
      setForceChatPopupRetry(true);
      if (option.scope === 'group') {
        await handleInviteGroupToGame(option);
      } else {
        await handleInvitePartnerToGame(option);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in could not be completed.';
      if (!msg.includes('Authorized domains')) {
        setForceChatPopupRetry(true);
        setFailedInviteOption(option);
      } else {
        setForceChatPopupRetry(false);
      }
      setChatError(msg);
    } finally {
      setIsRefreshingChatAuth(false);
    }
  };

  const handleCreateGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!myUid || isCreatingGroup) return;
    setChatError(null);
    setIsCreatingGroup(true);
    try {
      const selectedSummaries = selectablePeopleForGroup.filter((p) =>
        selectedGroupMemberUids.includes(p.uid)
      );
      const created = await createGroupChat({
        creator: {
          uid: myUid,
          displayName: myDisplayName,
          avatarId: myAvatarId,
          friendCode: myFriendCode
        },
        name: groupNameDraft,
        avatarEmoji: groupEmojiDraft,
        invitedMembers: selectedSummaries
      });
      upsertGroupChat(created);
      setGroupNameDraft('');
      setSelectedGroupMemberUids([]);
      setGroupMemberSearch('');
      setShowCreateGroupPanel(false);
      setChatNotice(`Group "${created.name}" created!`);
      window.setTimeout(() => setChatNotice(null), 2600);
      setActivePartner(null);
      setActiveTab('groups');
      setActiveGroupId(created.id);
      setRenameDraft(created.name);
      setRenameEmojiDraft(created.avatarEmoji);
    } catch (err) {
      setChatError(formatFriendlyFirestoreError(err, 'Could not create group chat.'));
    } finally {
      setIsCreatingGroup(false);
    }
  };

  const handleSaveGroupMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || isUpdatingGroup) return;
    setIsUpdatingGroup(true);
    setChatError(null);
    try {
      await renameGroupChat(activeGroup.id, renameDraft, renameEmojiDraft);
      upsertGroupChat({
        ...activeGroup,
        name: renameDraft.trim() || activeGroup.name,
        avatarEmoji: renameEmojiDraft || activeGroup.avatarEmoji,
        updatedAt: Date.now()
      });
      setChatNotice('Group updated!');
      window.setTimeout(() => setChatNotice(null), 2000);
    } catch (err) {
      setChatError(formatFriendlyFirestoreError(err, 'Could not update group name.'));
    } finally {
      setIsUpdatingGroup(false);
    }
  };

  const handleAddMemberToActiveGroup = async (member: GroupMemberSummary) => {
    if (!activeGroup || isUpdatingGroup) return;
    setIsUpdatingGroup(true);
    setChatError(null);
    try {
      const nextMembers = await addMembersToGroupChat(activeGroup.id, [member], myDisplayName);
      upsertGroupChat({
        ...activeGroup,
        members: nextMembers,
        memberUids: nextMembers.map((m) => m.uid),
        updatedAt: Date.now()
      });
      setChatNotice(`Added ${member.displayName} to ${activeGroup.name}.`);
      window.setTimeout(() => setChatNotice(null), 2200);
    } catch (err) {
      setChatError(formatFriendlyFirestoreError(err, 'Could not add member to group.'));
    } finally {
      setIsUpdatingGroup(false);
    }
  };

  const handleRemoveGroupMember = async (targetUid: string) => {
    if (!activeGroup || isUpdatingGroup) return;
    setIsUpdatingGroup(true);
    try {
      await removeMemberFromGroupChat(activeGroup.id, targetUid);
    } catch (err) {
      setChatError(formatFriendlyFirestoreError(err, 'Could not remove member.'));
    } finally {
      setIsUpdatingGroup(false);
    }
  };

  const handleLeaveActiveGroup = async () => {
    if (!activeGroup || !myUid || isUpdatingGroup) return;
    setIsUpdatingGroup(true);
    const gid = activeGroup.id;
    try {
      await leaveGroupChat(gid, myUid);
      setActiveGroupId(null);
      setShowGroupRoster(false);
    } catch (err) {
      setChatError(formatFriendlyFirestoreError(err, 'Could not leave group.'));
    } finally {
      setIsUpdatingGroup(false);
    }
  };

  const handleGuestChatSignIn = async () => {
    setChatError(null);
    clearAuthError();
    setIsSigningInGuest(true);
    try {
      await ensureAuthPersistence();
      if (!auth.currentUser) {
        const cred = await signInAnonymously(auth);
        if (cred.user) {
          markRememberedLogin({
            uid: cred.user.uid,
            displayName: profile?.displayName || cred.user.displayName,
            email: null,
            photoURL: null,
            isAnonymous: true
          });
          void backupFirebaseAuthSession();
        }
      }
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/admin-restricted-operation' || code === 'auth/operation-not-allowed') {
        setChatError('Guest sign-in is disabled on Firebase — click Sign in with Google above to chat!');
      } else {
        setChatError(err?.message || 'Could not start Firebase guest session. Try Google Sign-In.');
      }
    } finally {
      setIsSigningInGuest(false);
    }
  };

  const accentColor = activeTheme?.accent || '#10b981';
  const borderColor = activeTheme?.border || 'rgba(255, 255, 255, 0.12)';
  const bgPrimary = activeTheme?.bgPrimary || '#070f1d';
  const bgCard = activeTheme?.bgCard || '#0d192e';
  const bgHeader = activeTheme?.bgHeader || '#0b1528';

  const activePartnerLiveProfile = activePartner ? directoryByUid.get(activePartner.userId) : undefined;
  const isActivePartnerOnline = activePartnerLiveProfile ? isProfileOnlineNow(activePartnerLiveProfile) : false;

  const sideClass = musicDock.side === 'left' ? 'left-4 sm:left-6' : 'right-4 sm:right-6';
  const bottomOffsetPx = Math.max(16, musicDock.topClearancePx);
  const friendlyError = formatFriendlyChatError(chatError || authError);

  if (!isOpen) {
    if (isBarHidden) {
      return null;
    }
    return (
      <div
        className={`fixed ${sideClass} z-40 transition-all duration-300 flex items-center gap-1.5`}
        style={{ bottom: `${bottomOffsetPx}px` }}
      >
        <button
          type="button"
          onClick={onToggle}
          className="flex items-center gap-2.5 px-3.5 py-2 rounded-2xl border shadow-2xl backdrop-blur-xl transition-all hover:scale-[1.03] active:scale-95 cursor-pointer"
          style={{
            backgroundColor: bgHeader,
            borderColor: accentColor,
            boxShadow: `0 10px 30px rgba(0, 0, 0, 0.5)`
          }}
          title="Expand Firebase Friends, Groups & Chatbox"
        >
          <div className="relative">
            <MessageCircle className="w-4 h-4" style={{ color: accentColor }} />
            {isFirebaseConnected && (
              <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-emerald-400 border border-[#0b1528]" />
            )}
          </div>
          <div className="flex flex-col items-start text-left">
            <span className="text-xs font-extrabold text-white leading-tight flex items-center gap-1.5">
              <span>Chatbox</span>
              {isPinnedOpen && <Pin className="w-2.5 h-2.5 text-emerald-300" />}
            </span>
            <span className="text-[10px] text-slate-400 leading-tight">
              {isFirebaseConnected
                ? `${onlinePeersCount} online · ${groupChats.length} groups · ${contacts.length} friends`
                : !isAuthReady
                ? 'Restoring session...'
                : 'Sign in to chat'}
            </span>
          </div>
          <ChevronUp className="w-3.5 h-3.5 text-slate-400 ml-1" />
        </button>
        <button
          type="button"
          onClick={() => setIsBarHidden(true)}
          className="p-1.5 rounded-xl border text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer backdrop-blur-xl"
          style={{ backgroundColor: bgHeader, borderColor }}
          title="Hide floating chatbox bar (reopen from top header)"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-[70] w-screen h-[100dvh] rounded-none border-0 shadow-2xl flex flex-col overflow-hidden backdrop-blur-xl animate-fadeIn transition-all duration-300'
          : `fixed ${sideClass} z-50 w-[calc(100vw-2rem)] sm:w-[400px] h-[500px] rounded-2xl border shadow-2xl flex flex-col overflow-hidden backdrop-blur-xl animate-fadeIn transition-all duration-300`
      }
      style={{
        bottom: isFullscreen ? undefined : `${bottomOffsetPx}px`,
        maxHeight: isFullscreen ? undefined : `calc(100vh - ${bottomOffsetPx + 16}px)`,
        backgroundColor: bgPrimary,
        borderColor: isFullscreen ? undefined : isPinnedOpen ? accentColor : borderColor
      }}
    >
      {/* Top Header */}
      <div
        className={`border-b flex items-center justify-between gap-2 shrink-0 ${
          isFullscreen ? 'px-4 sm:px-6 py-3' : 'px-3.5 py-2.5'
        }`}
        style={{ backgroundColor: bgHeader, borderColor }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-8 h-8 rounded-xl border flex items-center justify-center text-base shrink-0"
            style={{
              backgroundColor: activeTheme?.accentBadge || 'rgba(16, 185, 129, 0.15)',
              borderColor: accentColor
            }}
          >
            {myAvatar.icon}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-extrabold text-white truncate max-w-[130px]">
                {isFirebaseConnected ? myDisplayName : 'Firebase Chatbox'}
              </span>
              {isFirebaseConnected && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="Connected to Firebase" />
              )}
            </div>
            {isFirebaseConnected ? (
              <button
                type="button"
                onClick={handleCopyFriendCode}
                className="flex items-center gap-1 text-[10px] font-mono text-emerald-300 hover:text-emerald-200 cursor-pointer"
                title="Copy your Friend Code to share with friends"
              >
                <span>Code: {myFriendCode}</span>
                {copiedCode ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
              </button>
            ) : (
              <span className="text-[10px] text-slate-400">Cross-site Firebase Messenger</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isFirebaseConnected && (
            <button
              type="button"
              onClick={handleToggleDiscoverable}
              className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                discoverable
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-white/5 border-white/10 text-slate-400'
              }`}
              title={discoverable ? 'Visible in Add People directory (Click to hide)' : 'Hidden from directory (Click to make visible)'}
            >
              {discoverable ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              <span className="hidden sm:inline">{discoverable ? 'Visible' : 'Hidden'}</span>
            </button>
          )}
          {onTogglePinOpen && (
            <button
              type="button"
              onClick={onTogglePinOpen}
              className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                isPinnedOpen
                  ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
              }`}
              title={isPinnedOpen ? 'Keeping chatbox open across tabs & Esc (Click to unkeep)' : 'Keep chatbox open while browsing or gaming'}
            >
              {isPinnedOpen ? <Pin className="w-3 h-3" /> : <PinOff className="w-3 h-3" />}
              <span>{isPinnedOpen ? 'Kept' : 'Keep'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer flex items-center gap-1 text-[10px] font-bold ${
              isFullscreen
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-white/10'
            }`}
            title={isFullscreen ? 'Exit fullscreen chatbox (Esc)' : 'Expand chatbox to fullscreen'}
            aria-label={isFullscreen ? 'Exit fullscreen chatbox' : 'Expand chatbox to fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {isFullscreen && <span className="hidden sm:inline">Exit Full</span>}
          </button>
          <button
            type="button"
            onClick={() => {
              setIsFullscreen(false);
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="Minimize chatbox"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsFullscreen(false);
              setIsBarHidden(true);
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-white/10 transition-colors cursor-pointer"
            title="Hide chatbox (reopen anytime from header)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {friendlyError && (
        <div className="mx-3 mt-2.5 px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[11px] flex flex-col gap-2 shrink-0">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
            <span className="flex-1 break-words">{friendlyError}</span>
            <button
              type="button"
              onClick={() => {
                setChatError(null);
                setFailedInviteOption(null);
                setFailedInviteRoomCode(null);
                clearAuthError();
              }}
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          {(failedInviteRoomCode || failedInviteOption) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {failedInviteRoomCode && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      openGameRoom(
                        failedInviteRoomCode.gameKind === 'chess' ? 'chess' : 'rooms',
                        failedInviteRoomCode.code
                      );
                      setFailedInviteRoomCode(null);
                      setChatError(null);
                      if (!isPinnedOpen) onClose();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black font-extrabold text-[10px] flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" />
                    <span>Open Room {failedInviteRoomCode.code}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const link = `${window.location.origin}${window.location.pathname}?${
                        failedInviteRoomCode.gameKind === 'chess' ? 'chessRoom' : 'arcadeRoom'
                      }=${failedInviteRoomCode.code}`;
                      try {
                        navigator.clipboard?.writeText(link);
                      } catch {}
                      setCopiedInviteLink(true);
                      window.setTimeout(() => setCopiedInviteLink(false), 1800);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                  >
                    {copiedInviteLink ? <Check className="w-2.5 h-2.5 text-emerald-300" /> : <Copy className="w-2.5 h-2.5" />}
                    <span>{copiedInviteLink ? 'Copied!' : 'Copy Room Link'}</span>
                  </button>
                </>
              )}
              {failedInviteOption && (
                <button
                  type="button"
                  disabled={isRefreshingChatAuth || Boolean(invitingGameKey)}
                  onClick={() => void handleRefreshAndRetryInvite()}
                  className="px-2.5 py-1 rounded-lg bg-white text-slate-900 font-extrabold text-[10px] hover:bg-slate-100 cursor-pointer disabled:opacity-60"
                >
                  {isRefreshingChatAuth
                    ? 'Refreshing sign-in...'
                    : auth.currentUser && !auth.currentUser.isAnonymous
                    ? 'Refresh Sign-In & Retry'
                    : 'Sign in with Google'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {chatNotice && (
        <div className="mx-3 mt-2.5 px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-[11px] flex items-center gap-2 shrink-0">
          <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>{chatNotice}</span>
        </div>
      )}

      {/* Main Content */}
      {!isFirebaseConnected && !isAuthReady ? (
        <div className="flex-1 p-5 flex flex-col items-center justify-center text-center gap-3">
          <div
            className="w-12 h-12 rounded-2xl border flex items-center justify-center animate-pulse"
            style={{ backgroundColor: bgCard, borderColor: accentColor }}
          >
            <Users className="w-6 h-6" style={{ color: accentColor }} />
          </div>
          <p className="text-xs font-bold text-white">Restoring your session...</p>
          <p className="text-[11px] text-slate-400">Keeping you signed in automatically.</p>
        </div>
      ) : !isFirebaseConnected ? (
        <div className="flex-1 p-5 flex flex-col items-center justify-center text-center gap-4">
          <div
            className="w-14 h-14 rounded-2xl border flex items-center justify-center"
            style={{ backgroundColor: bgCard, borderColor: accentColor }}
          >
            <Users className="w-7 h-7" style={{ color: accentColor }} />
          </div>
          <div className="max-w-xs">
            <h3 className="text-sm font-extrabold text-white">Connect Firebase Chat</h3>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Sign in once to see other logged-in players across GitHub Pages and desktop/iPad, add friends, start group chats, and call in real time.
            </p>
          </div>
          <div className="w-full max-w-xs flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                setChatError(null);
                void loginGoogle().catch(() => {});
              }}
              className="w-full py-2.5 px-4 rounded-xl font-extrabold text-xs text-black flex items-center justify-center gap-2 cursor-pointer shadow-lg hover:brightness-110 transition-all"
              style={{ backgroundColor: accentColor }}
            >
              <LogIn className="w-4 h-4" />
              <span>Sign in with Google</span>
            </button>

            <button
              type="button"
              onClick={handleGuestChatSignIn}
              disabled={isSigningInGuest}
              className="w-full py-2 px-4 rounded-xl font-bold text-xs text-slate-200 border border-white/15 bg-white/5 hover:bg-white/10 flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
            >
              <span>{isSigningInGuest ? 'Connecting...' : 'Quick Guest Firebase Chat'}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Mode Tabs: Chats | Groups | Add People */}
          {!activePartner && !activeGroup && (
            <div className={`shrink-0 ${isFullscreen ? 'px-4 sm:px-6 pt-3 pb-1 max-w-4xl w-full mx-auto' : 'px-3 pt-2.5 pb-1'}`}>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/40 border border-white/10">
                <button
                  type="button"
                  onClick={() => setActiveTab('chats')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    activeTab === 'chats'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Chats ({contacts.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('groups')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    activeTab === 'groups'
                      ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Groups ({groupChats.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('people')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                    activeTab === 'people'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">People ({onlinePeersCount})</span>
                </button>
              </div>
            </div>
          )}

          {/* ===================== ACTIVE GROUP CONVERSATION VIEW ===================== */}
          {activeGroup ? (
            <div className="flex-1 flex flex-col min-h-0">
              {/* Group Top Bar */}
              <div
                className={`border-b shrink-0 ${isFullscreen ? 'px-4 sm:px-6 py-2.5' : 'px-3 py-2'}`}
                style={{ backgroundColor: bgCard, borderColor }}
              >
                <div className={`flex items-center justify-between gap-2 w-full ${isFullscreen ? 'max-w-4xl mx-auto' : ''}`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setShowInvitePicker(false);
                        setShowGroupRoster(false);
                        setActiveGroupId(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                      title="Back to groups"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <span className="text-lg shrink-0">{activeGroup.avatarEmoji || '🍉'}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{activeGroup.name}</div>
                      <div className="text-[10px] text-slate-400 tabular-nums">
                        {activeGroup.members.length} members · Group Chat
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={callPhase !== 'idle' && activeGroupCall?.groupId !== activeGroup.id}
                      onClick={() =>
                        void startGroupCall({
                          groupId: activeGroup.id,
                          groupName: activeGroup.name,
                          memberUids: activeGroup.memberUids,
                          mode: 'audio'
                        })
                      }
                      className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 cursor-pointer disabled:opacity-40"
                      title="Start or join Group Voice Call"
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={callPhase !== 'idle' && activeGroupCall?.groupId !== activeGroup.id}
                      onClick={() =>
                        void startGroupCall({
                          groupId: activeGroup.id,
                          groupName: activeGroup.name,
                          memberUids: activeGroup.memberUids,
                          mode: 'video'
                        })
                      }
                      className="p-1.5 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-300 cursor-pointer disabled:opacity-40"
                      title="Start or join Group Video Call"
                    >
                      <Video className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowGroupRoster(false);
                        setShowInvitePicker((v) => !v);
                      }}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                        showInvitePicker
                          ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                          : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/35 text-sky-300'
                      }`}
                      title="Invite entire group to Chess or a Minigame"
                    >
                      <Gamepad2 className="w-3 h-3" />
                      <span>Play</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowInvitePicker(false);
                        setRenameDraft(activeGroup.name);
                        setRenameEmojiDraft(activeGroup.avatarEmoji || '🍉');
                        setShowGroupRoster((v) => !v);
                      }}
                      className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                        showGroupRoster
                          ? 'bg-white/20 border-white/30 text-white'
                          : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      }`}
                      title="Group members & settings"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Active Group Call Live Join Banner */}
              {groupCallRoomStatus?.status === 'active' && activeGroupCall?.groupId !== activeGroup.id && (
                <div
                  className="px-3.5 py-2 border-b flex items-center justify-between gap-2 bg-emerald-500/15 shrink-0"
                  style={{ borderColor: 'rgba(16, 185, 129, 0.35)' }}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    <div className="text-[11px] font-bold text-emerald-200 truncate">
                      {groupCallRoomStatus.mode === 'video' ? 'Video Call Live' : 'Voice Call Live'} ·{' '}
                      {groupCallRoomParts.length} in call
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={callPhase !== 'idle'}
                    onClick={() =>
                      void joinGroupCall({
                        groupId: activeGroup.id,
                        groupName: activeGroup.name,
                        memberUids: activeGroup.memberUids,
                        mode: groupCallRoomStatus.mode
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-[11px] cursor-pointer shrink-0 disabled:opacity-45"
                  >
                    Join Call
                  </button>
                </div>
              )}

              {/* Group Roster & Settings Drawer */}
              {showGroupRoster && (
                <div
                  className="px-3 py-3 border-b flex flex-col gap-2.5 max-h-64 overflow-y-auto shrink-0"
                  style={{ backgroundColor: bgHeader, borderColor }}
                >
                  <form onSubmit={handleSaveGroupMeta} className="flex items-center gap-1.5">
                    <select
                      value={renameEmojiDraft}
                      onChange={(e) => setRenameEmojiDraft(e.target.value)}
                      className="px-2 py-1.5 rounded-lg border border-white/15 bg-black/40 text-xs text-white cursor-pointer"
                    >
                      {GROUP_EMOJI_OPTIONS.map((em) => (
                        <option key={em} value={em}>
                          {em}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      maxLength={48}
                      placeholder="Group name..."
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-white/15 bg-black/40 text-xs text-white focus:outline-none focus:border-emerald-400"
                    />
                    <button
                      type="submit"
                      disabled={isUpdatingGroup || !renameDraft.trim()}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold text-black cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: accentColor }}
                    >
                      Save
                    </button>
                  </form>

                  <div className="flex flex-col gap-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Members ({activeGroup.members.length}/12)
                    </span>
                    {activeGroup.members.map((m) => {
                      const live = directoryByUid.get(m.uid);
                      const online = live ? isProfileOnlineNow(live) : false;
                      const canKick = activeGroup.creatorUid === myUid && m.uid !== myUid;
                      return (
                        <div
                          key={m.uid}
                          className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-black/30 border border-white/5"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm">{getAvatarPreset(m.avatarId).icon}</span>
                            <span className="text-xs font-bold text-white truncate">
                              {live?.displayName || m.displayName}
                            </span>
                            {m.uid === activeGroup.creatorUid && (
                              <span className="text-[10px] text-amber-300 font-semibold">· Host</span>
                            )}
                            {online && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />}
                          </div>
                          {canKick && (
                            <button
                              type="button"
                              disabled={isUpdatingGroup}
                              onClick={() => void handleRemoveGroupMember(m.uid)}
                              className="text-[10px] text-rose-300 hover:text-rose-200 px-1.5 py-0.5 rounded hover:bg-rose-500/15 cursor-pointer"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick-Add Friends/Players not yet in group */}
                  {activeGroup.members.length < 12 && (
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Add to Group
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {selectablePeopleForGroup
                          .filter((p) => !activeGroup.memberUids.includes(p.uid))
                          .slice(0, 6)
                          .map((cand) => (
                            <button
                              key={cand.uid}
                              type="button"
                              disabled={isUpdatingGroup}
                              onClick={() => void handleAddMemberToActiveGroup(cand)}
                              className="px-2 py-1 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3 text-emerald-400" />
                              <span>{cand.displayName}</span>
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isUpdatingGroup}
                    onClick={() => void handleLeaveActiveGroup()}
                    className="self-start px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <LogOut className="w-3 h-3" />
                    <span>Leave Group</span>
                  </button>
                </div>
              )}

              {/* Group Game Challenge Picker */}
              {showInvitePicker && (
                <div
                  className="px-3 py-2.5 border-b flex flex-col gap-2 shrink-0"
                  style={{ backgroundColor: bgHeader, borderColor }}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-sky-300">
                    <span>Start Group Game ({ARCADE_GAMES.length + 1} Games)</span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowInvitePicker(false);
                        setInviteSearch('');
                      }}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="relative">
                    <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={inviteSearch}
                      onChange={(e) => setInviteSearch(e.target.value)}
                      placeholder={`Filter ${ARCADE_GAMES.length} minigames & chess...`}
                      className="w-full pl-7 pr-2.5 py-1 rounded-lg border border-white/10 bg-black/40 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <div className={`grid gap-1.5 overflow-y-auto pr-0.5 ${isFullscreen ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 max-h-64' : 'grid-cols-2 max-h-48'}`}>
                    {(!inviteSearch.trim() || 'chess'.includes(inviteSearch.trim().toLowerCase())) && (
                      <button
                        type="button"
                        disabled={Boolean(invitingGameKey)}
                        onClick={() =>
                          void handleInviteGroupToGame({
                            gameKind: 'chess',
                            gameType: 'chess',
                            gameTitle: 'Chess'
                          })
                        }
                        className="px-2 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white flex items-center gap-1.5 truncate cursor-pointer disabled:opacity-50"
                      >
                        <span>♟️</span>
                        <span className="truncate">{invitingGameKey === 'chess' ? 'Starting...' : 'Chess'}</span>
                      </button>
                    )}
                    {ARCADE_GAMES.filter((g) => {
                      const q = inviteSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        g.name.toLowerCase().includes(q) ||
                        (g.category || '').toLowerCase().includes(q)
                      );
                    }).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        disabled={Boolean(invitingGameKey)}
                        onClick={() =>
                          void handleInviteGroupToGame({
                            gameKind: 'arcade',
                            gameType: g.id,
                            gameTitle: g.name
                          })
                        }
                        className="px-2 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white flex items-center gap-1.5 truncate cursor-pointer disabled:opacity-50"
                      >
                        <span>{g.emoji}</span>
                        <span className="truncate">
                          {invitingGameKey === g.id ? 'Starting...' : g.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Group Messages Feed */}
              <div className={`flex-1 overflow-y-auto flex flex-col gap-2.5 ${isFullscreen ? 'p-4 sm:p-6 max-w-4xl w-full mx-auto' : 'p-3'}`}>
                {displayedGroupMessages.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-400 px-6">
                    <Users className="w-8 h-8 text-slate-600 mb-2" />
                    <p>Welcome to {activeGroup.name}! Send a message, start a call, or launch a multiplayer room.</p>
                  </div>
                ) : (
                  displayedGroupMessages.map((msg) => {
                    const isMine = msg.senderUid === myUid;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isFullscreen ? 'max-w-[70%]' : 'max-w-[85%]'} ${isMine ? 'self-end items-end' : 'self-start items-start'}`}
                      >
                        {!isMine && (
                          <span className="text-[10px] font-bold text-slate-400 mb-0.5 px-1 flex items-center gap-1">
                            <span>{getAvatarPreset(msg.senderAvatarId).icon}</span>
                            <span>{msg.senderName}</span>
                          </span>
                        )}
                        <div
                          className={`px-3 py-2 rounded-2xl leading-relaxed break-words select-text flex flex-col gap-2 ${
                            isFullscreen ? 'text-sm px-4 py-2.5' : 'text-xs'
                          } ${
                            isMine
                              ? 'text-black font-medium rounded-br-sm'
                              : 'bg-white/10 text-slate-100 border border-white/10 rounded-bl-sm'
                          }`}
                          style={isMine ? { backgroundColor: accentColor } : undefined}
                        >
                          <span>{msg.text}</span>
                          {msg.inviteRoomCode && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsFullscreen(false);
                                openGameRoom(
                                  msg.inviteGameKind === 'chess' ? 'chess' : 'rooms',
                                  msg.inviteRoomCode!
                                );
                                if (!isPinnedOpen) onClose();
                              }}
                              className={`px-2.5 py-1.5 rounded-xl font-extrabold text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-all ${
                                isMine
                                  ? 'bg-black/80 text-white hover:bg-black'
                                  : 'bg-emerald-500 text-black hover:bg-emerald-400'
                              }`}
                            >
                              <span className="truncate">
                                Join {msg.inviteGameTitle || 'Game'} · {msg.inviteRoomCode}
                              </span>
                              <Play className="w-3 h-3 fill-current shrink-0" />
                            </button>
                          )}
                        </div>
                        <span className="text-[9px] text-slate-500 mt-0.5 px-1">
                          {isMine ? 'You · ' : ''}{formatChatTimestamp(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Group Composer */}
              <form
                onSubmit={handleSendMessage}
                className={`border-t flex items-center gap-2 shrink-0 ${isFullscreen ? 'px-4 sm:px-6 py-3' : 'p-2.5'}`}
                style={{ backgroundColor: bgHeader, borderColor }}
              >
                <div className={`flex items-center gap-2 w-full ${isFullscreen ? 'max-w-4xl mx-auto' : ''}`}>
                  <input
                    type="text"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    maxLength={1000}
                    placeholder={`Message ${activeGroup.name}...`}
                    className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                  <button
                    type="submit"
                    disabled={!messageInput.trim()}
                    className="p-2 rounded-xl text-black font-bold flex items-center justify-center cursor-pointer disabled:opacity-40 transition-all"
                    style={{ backgroundColor: accentColor }}
                    title="Send message"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
              </form>
            </div>
          ) : activePartner ? (
            /* ===================== ACTIVE 1-ON-1 CHAT VIEW ===================== */
            <div className="flex-1 flex flex-col min-h-0">
              {/* Partner Bar */}
              <div
                className={`border-b shrink-0 ${isFullscreen ? 'px-4 sm:px-6 py-2.5' : 'px-3 py-2'}`}
                style={{ backgroundColor: bgCard, borderColor }}
              >
                <div className={`flex items-center justify-between gap-2 w-full ${isFullscreen ? 'max-w-4xl mx-auto' : ''}`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setShowInvitePicker(false);
                        setActivePartner(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                      title="Back to chats"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="relative text-base shrink-0">
                      <span>{getAvatarPreset(activePartnerLiveProfile?.avatarId || activePartner.avatarId).icon}</span>
                      {isActivePartnerOnline && (
                        <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#0d192e]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {activePartnerLiveProfile?.displayName || activePartner.displayName}
                      </div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                        <span>{isActivePartnerOnline ? 'Online now' : 'Firebase User'}</span>
                        <span>·</span>
                        <span className="font-mono">{activePartner.friendCode}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={callPhase !== 'idle'}
                      onClick={() =>
                        void startCall({
                          peerUid: activePartner.userId,
                          peerName: activePartnerLiveProfile?.displayName || activePartner.displayName,
                          peerAvatarId: activePartnerLiveProfile?.avatarId || activePartner.avatarId,
                          mode: 'audio',
                          contextLabel: 'Direct Voice Call'
                        })
                      }
                      className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 cursor-pointer disabled:opacity-40"
                      title={`Voice call ${activePartner.displayName}`}
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={callPhase !== 'idle'}
                      onClick={() =>
                        void startCall({
                          peerUid: activePartner.userId,
                          peerName: activePartnerLiveProfile?.displayName || activePartner.displayName,
                          peerAvatarId: activePartnerLiveProfile?.avatarId || activePartner.avatarId,
                          mode: 'video',
                          contextLabel: 'Direct Video Call'
                        })
                      }
                      className="p-1.5 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-300 cursor-pointer disabled:opacity-40"
                      title={`Video call ${activePartner.displayName}`}
                    >
                      <Video className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowInvitePicker((v) => !v)}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                        showInvitePicker
                          ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                          : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/35 text-sky-300'
                      }`}
                      title={`Invite ${activePartner.displayName} to play a 2-player game`}
                    >
                      <Gamepad2 className="w-3 h-3" />
                      <span>Play</span>
                    </button>
                    {!contactUidSet.has(activePartner.userId) && (
                      <button
                        type="button"
                        onClick={() => handleAddFriend(activePartner, false)}
                        disabled={isAddingUid === activePartner.userId}
                        className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <UserPlus className="w-3 h-3" />
                        <span className="hidden sm:inline">Add</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 1-Click Direct Game Challenge Picker */}
              {showInvitePicker && (
                <div
                  className="px-3 py-2.5 border-b flex flex-col gap-2 shrink-0"
                  style={{ backgroundColor: bgHeader, borderColor }}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-sky-300">
                    <span>Invite {activePartner.displayName} ({ARCADE_GAMES.length + 1} Games)</span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowInvitePicker(false);
                        setInviteSearch('');
                      }}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="relative">
                    <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={inviteSearch}
                      onChange={(e) => setInviteSearch(e.target.value)}
                      placeholder={`Filter ${ARCADE_GAMES.length} minigames & chess...`}
                      className="w-full pl-7 pr-2.5 py-1 rounded-lg border border-white/10 bg-black/40 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <div className={`grid gap-1.5 overflow-y-auto pr-0.5 ${isFullscreen ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 max-h-64' : 'grid-cols-2 max-h-48'}`}>
                    {(!inviteSearch.trim() || 'chess'.includes(inviteSearch.trim().toLowerCase())) && (
                      <button
                        type="button"
                        disabled={Boolean(invitingGameKey)}
                        onClick={() =>
                          void handleInvitePartnerToGame({
                            gameKind: 'chess',
                            gameType: 'chess',
                            gameTitle: 'Chess'
                          })
                        }
                        className="px-2 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white flex items-center gap-1.5 truncate cursor-pointer disabled:opacity-50"
                      >
                        <span>♟️</span>
                        <span className="truncate">{invitingGameKey === 'chess' ? 'Starting...' : 'Chess'}</span>
                      </button>
                    )}
                    {ARCADE_GAMES.filter((g) => {
                      const q = inviteSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        g.name.toLowerCase().includes(q) ||
                        (g.category || '').toLowerCase().includes(q)
                      );
                    }).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        disabled={Boolean(invitingGameKey)}
                        onClick={() =>
                          void handleInvitePartnerToGame({
                            gameKind: 'arcade',
                            gameType: g.id,
                            gameTitle: g.name
                          })
                        }
                        className="px-2 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] font-bold text-white flex items-center gap-1.5 truncate cursor-pointer disabled:opacity-50"
                      >
                        <span>{g.emoji}</span>
                        <span className="truncate">
                          {invitingGameKey === g.id ? 'Starting...' : g.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Messages Feed */}
              <div className={`flex-1 overflow-y-auto flex flex-col gap-2.5 ${isFullscreen ? 'p-4 sm:p-6 max-w-4xl w-full mx-auto' : 'p-3'}`}>
                {displayedMessages.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-400 px-6">
                    <MessageCircle className="w-8 h-8 text-slate-600 mb-2" />
                    <p>Say hi to {activePartner.displayName}! Messages sync live across Firebase.</p>
                  </div>
                ) : (
                  displayedMessages.map((msg) => {
                    const isMine = msg.senderUid === myUid;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isFullscreen ? 'max-w-[70%]' : 'max-w-[82%]'} ${isMine ? 'self-end items-end' : 'self-start items-start'}`}
                      >
                        <div
                          className={`px-3 py-2 rounded-2xl leading-relaxed break-words select-text ${
                            isFullscreen ? 'text-sm px-4 py-2.5' : 'text-xs'
                          } ${
                            isMine
                              ? 'text-black font-medium rounded-br-sm'
                              : 'bg-white/10 text-slate-100 border border-white/10 rounded-bl-sm'
                          }`}
                          style={isMine ? { backgroundColor: accentColor } : undefined}
                        >
                          {msg.text}
                        </div>
                        <span className="text-[9px] text-slate-500 mt-0.5 px-1">
                          {isMine ? 'You' : msg.senderName} · {formatChatTimestamp(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <form
                onSubmit={handleSendMessage}
                className={`border-t flex items-center gap-2 shrink-0 ${isFullscreen ? 'px-4 sm:px-6 py-3' : 'p-2.5'}`}
                style={{ backgroundColor: bgHeader, borderColor }}
              >
                <div className={`flex items-center gap-2 w-full ${isFullscreen ? 'max-w-4xl mx-auto' : ''}`}>
                  <input
                    type="text"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    maxLength={1000}
                    placeholder={`Message ${activePartner.displayName}...`}
                    className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                  <button
                    type="submit"
                    disabled={!messageInput.trim()}
                    className="p-2 rounded-xl text-black font-bold flex items-center justify-center cursor-pointer disabled:opacity-40 transition-all"
                    style={{ backgroundColor: accentColor }}
                    title="Send message"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
              </form>
            </div>
          ) : activeTab === 'groups' ? (
            /* ===================== GROUPS DIRECTORY & CREATE ===================== */
            <div className={`flex-1 overflow-y-auto flex flex-col gap-3 ${isFullscreen ? 'p-4 sm:p-6 max-w-4xl w-full mx-auto' : 'p-3'}`}>
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Your Group Chats ({groupChats.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowCreateGroupPanel((v) => !v)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold text-black flex items-center gap-1 cursor-pointer"
                  style={{ backgroundColor: accentColor }}
                >
                  {showCreateGroupPanel ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                  <span>{showCreateGroupPanel ? 'Close' : 'New Group'}</span>
                </button>
              </div>

              {/* Create Group Form Panel */}
              {showCreateGroupPanel && (
                <form
                  onSubmit={handleCreateGroupSubmit}
                  className="p-3 rounded-xl border flex flex-col gap-2.5"
                  style={{ backgroundColor: bgCard, borderColor: accentColor }}
                >
                  <div className="flex items-center gap-1.5">
                    <select
                      value={groupEmojiDraft}
                      onChange={(e) => setGroupEmojiDraft(e.target.value)}
                      className="px-2 py-1.5 rounded-lg border border-white/15 bg-black/40 text-xs text-white cursor-pointer"
                    >
                      {GROUP_EMOJI_OPTIONS.map((em) => (
                        <option key={em} value={em}>
                          {em}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={groupNameDraft}
                      onChange={(e) => setGroupNameDraft(e.target.value)}
                      maxLength={48}
                      placeholder="Group name (e.g. Squad Nights)"
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-white/15 bg-black/40 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Select Members ({selectedGroupMemberUids.length} selected)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleManualDirectoryRefresh()}
                      disabled={isRefreshingDir}
                      className="text-[10px] text-sky-300 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-2.5 h-2.5 ${isRefreshingDir ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  </div>

                  <input
                    type="text"
                    value={groupMemberSearch}
                    onChange={(e) => setGroupMemberSearch(e.target.value)}
                    placeholder="Filter friends or players..."
                    className="w-full px-2.5 py-1.5 rounded-lg border border-white/10 bg-black/40 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                  />

                  <div className="max-h-36 overflow-y-auto flex flex-col gap-1 pr-0.5">
                    {selectablePeopleForGroup.length === 0 ? (
                      <div className="py-3 text-center text-[11px] text-slate-400">
                        Add friends or wait for signed-in players to appear here.
                      </div>
                    ) : (
                      selectablePeopleForGroup.map((person) => {
                        const checked = selectedGroupMemberUids.includes(person.uid);
                        return (
                          <button
                            key={person.uid}
                            type="button"
                            onClick={() =>
                              setSelectedGroupMemberUids((prev) =>
                                prev.includes(person.uid)
                                  ? prev.filter((id) => id !== person.uid)
                                  : prev.length >= 11
                                  ? prev
                                  : [...prev, person.uid]
                              )
                            }
                            className={`px-2.5 py-1.5 rounded-lg border text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              checked
                                ? 'bg-emerald-500/20 border-emerald-400/50 text-white'
                                : 'bg-black/25 border-white/5 text-slate-300 hover:bg-white/5'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm">{getAvatarPreset(person.avatarId).icon}</span>
                              <span className="text-xs font-bold truncate">{person.displayName}</span>
                            </div>
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                checked ? 'bg-emerald-500 border-emerald-400 text-black' : 'border-white/25'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isCreatingGroup || !groupNameDraft.trim() || selectedGroupMemberUids.length === 0}
                    className="w-full py-2 rounded-xl font-extrabold text-xs text-black cursor-pointer disabled:opacity-45"
                    style={{ backgroundColor: accentColor }}
                  >
                    {isCreatingGroup ? 'Creating Group...' : 'Create Group Chat'}
                  </button>
                </form>
              )}

              {groupChats.length === 0 && !showCreateGroupPanel ? (
                <div
                  className="p-6 rounded-xl border border-dashed text-center flex flex-col items-center gap-2.5"
                  style={{ backgroundColor: bgCard, borderColor }}
                >
                  <Users className="w-8 h-8 text-slate-500" />
                  <div className="text-xs font-bold text-white">No group chats yet</div>
                  <p className="text-[11px] text-slate-400 max-w-xs">
                    Start a group chat to text together, launch group voice or video calls, and invite the whole squad to games.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowCreateGroupPanel(true)}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold text-black cursor-pointer"
                    style={{ backgroundColor: accentColor }}
                  >
                    Create First Group
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {groupChats.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleOpenGroupConversation(g.id)}
                      className="p-2.5 rounded-xl border flex items-center justify-between gap-2.5 text-left transition-colors hover:border-white/25 cursor-pointer"
                      style={{ backgroundColor: bgCard, borderColor }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className="w-9 h-9 rounded-xl border flex items-center justify-center text-lg shrink-0"
                          style={{ backgroundColor: activeTheme.accentBadge, borderColor }}
                        >
                          {g.avatarEmoji || '🍉'}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white truncate">{g.name}</span>
                            <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">
                              {g.members.length} members · {formatChatTimestamp(g.updatedAt)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 truncate mt-0.5">
                            {g.lastMessageText
                              ? `${g.lastMessageSenderUid === myUid ? 'You: ' : g.lastMessageSenderName ? `${g.lastMessageSenderName}: ` : ''}${g.lastMessageText}`
                              : 'Tap to open group chat'}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'chats' ? (
            /* ===================== FRIENDS & RECENT THREADS VIEW ===================== */
            <div className={`flex-1 overflow-y-auto flex flex-col gap-4 ${isFullscreen ? 'p-4 sm:p-6 max-w-4xl w-full mx-auto' : 'p-3'}`}>
              {/* Pending Game Invites */}
              {incomingInvites.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400 px-1 flex items-center gap-1.5">
                    <Gamepad2 className="w-3.5 h-3.5" />
                    <span>Game Invites ({incomingInvites.length})</span>
                  </span>
                  {incomingInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="p-2.5 rounded-xl border border-sky-400/40 bg-sky-500/10 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-base shrink-0">{getAvatarPreset(inv.fromAvatarId).icon}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">
                            {inv.fromName} → {inv.gameTitle}
                          </div>
                          <div className="text-[10px] text-sky-200/80 truncate">
                            Direct invite · No code needed
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setIsFullscreen(false);
                            void acceptGameInvite(inv);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-black font-extrabold text-[11px] flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-2.5 h-2.5 fill-current" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void declineGameInvite(inv)}
                          className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                          title="Decline invite"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Friends List */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Your Friends
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('people')}
                    className="text-[11px] font-bold text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <UserPlus className="w-3 h-3" />
                    <span>Find People</span>
                  </button>
                </div>

                {contacts.length === 0 ? (
                  <div
                    className="p-4 rounded-xl border border-dashed text-center flex flex-col items-center gap-2"
                    style={{ backgroundColor: bgCard, borderColor }}
                  >
                    <p className="text-xs text-slate-400">No friends added yet.</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('people')}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold text-black cursor-pointer"
                      style={{ backgroundColor: accentColor }}
                    >
                      Add Logged-In Firebase Players
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {contacts.map((c) => {
                      const live = directoryByUid.get(c.contactUid);
                      const online = live ? isProfileOnlineNow(live) : false;
                      const display = live?.displayName || c.nickname || c.displayName;
                      const avatarId = live?.avatarId || c.avatarId;
                      return (
                        <div
                          key={c.contactUid}
                          className="p-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors hover:border-white/25"
                          style={{ backgroundColor: bgCard, borderColor }}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenChatWithTarget({
                                userId: c.contactUid,
                                displayName: display,
                                friendCode: c.friendCode,
                                avatarId
                              })
                            }
                            className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="relative text-lg shrink-0">
                              <span>{getAvatarPreset(avatarId).icon}</span>
                              {online && (
                                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#0d192e]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-white truncate">{display}</div>
                              <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                                <span className={online ? 'text-emerald-400 font-semibold' : ''}>
                                  {online ? 'Online' : 'Offline'}
                                </span>
                                <span>·</span>
                                <span className="font-mono">{c.friendCode}</span>
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenChatWithTarget({
                                  userId: c.contactUid,
                                  displayName: display,
                                  friendCode: c.friendCode,
                                  avatarId
                                })
                              }
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-black cursor-pointer"
                              style={{ backgroundColor: accentColor }}
                            >
                              Chat
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveFriend(c.contactUid)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              title="Remove friend"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Recent Conversations */}
              {threads.length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                    Recent Messages
                  </span>
                  <div className="flex flex-col gap-1.5">
                    {threads.map((t) => {
                      const isMeA = t.userAUid === myUid;
                      const partnerUid = isMeA ? t.userBUid : t.userAUid;
                      const live = directoryByUid.get(partnerUid);
                      const partnerName = live?.displayName || (isMeA ? t.userBName : t.userAName);
                      const partnerAvatar = live?.avatarId || (isMeA ? t.userBAvatarId : t.userAAvatarId);
                      const online = live ? isProfileOnlineNow(live) : false;
                      return (
                        <button
                          key={t.threadId}
                          type="button"
                          onClick={() =>
                            handleOpenChatWithTarget({
                              userId: partnerUid,
                              displayName: partnerName,
                              friendCode: live?.friendCode || deriveFriendCode(partnerUid),
                              avatarId: partnerAvatar
                            })
                          }
                          className="p-2.5 rounded-xl border flex items-center justify-between gap-2.5 text-left transition-colors hover:border-white/25 cursor-pointer"
                          style={{ backgroundColor: bgCard, borderColor }}
                        >
                          <div className="relative text-lg shrink-0">
                            <span>{getAvatarPreset(partnerAvatar).icon}</span>
                            {online && (
                              <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#0d192e]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-white truncate">{partnerName}</span>
                              <span className="text-[10px] text-slate-500 shrink-0">
                                {formatChatTimestamp(t.updatedAt)}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 truncate mt-0.5">
                              {t.lastMessageText
                                ? `${t.lastMessageSenderUid === myUid ? 'You: ' : ''}${t.lastMessageText}`
                                : 'Tap to send first message'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* ===================== ADD PEOPLE (ON-DEMAND DIRECTORY & CODE LOOKUP) ===================== */
            <div className={`flex-1 overflow-y-auto flex flex-col gap-3 ${isFullscreen ? 'p-4 sm:p-6 max-w-4xl w-full mx-auto' : 'p-3'}`}>
              <form onSubmit={handleLookupAndAdd} className="flex items-center gap-1.5 shrink-0">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name or Friend Code (WM-...)..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-extrabold text-xs cursor-pointer shrink-0"
                >
                  Add
                </button>
                <button
                  type="button"
                  disabled={isRefreshingDir}
                  onClick={() => void handleManualDirectoryRefresh()}
                  className="p-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer shrink-0 disabled:opacity-50"
                  title="Refresh online players"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingDir ? 'animate-spin' : ''}`} />
                </button>
              </form>

              {filteredDirectory.length === 0 ? (
                <div
                  className="p-6 rounded-xl border border-dashed text-center flex flex-col items-center gap-2"
                  style={{ backgroundColor: bgCard, borderColor }}
                >
                  <Users className="w-7 h-7 text-slate-500" />
                  <p className="text-xs font-semibold text-slate-300">No other players found yet</p>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Share your Friend Code (<span className="font-mono text-emerald-300">{myFriendCode}</span>) or tap Refresh.
                  </p>
                </div>
              ) : (
                <>
                  {onlineDirectory.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 px-1 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span>Logged In Now ({onlineDirectory.length})</span>
                      </span>
                      {onlineDirectory.map((person) => {
                        const isFriend = contactUidSet.has(person.userId);
                        return (
                          <div
                            key={person.userId}
                            className="p-2.5 rounded-xl border flex items-center justify-between gap-2"
                            style={{ backgroundColor: bgCard, borderColor }}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="relative text-lg shrink-0">
                                <span>{getAvatarPreset(person.avatarId).icon}</span>
                                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#0d192e]" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate">{person.displayName}</div>
                                <div className="text-[10px] font-mono text-slate-400">{person.friendCode}</div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {isFriend ? (
                                <span className="px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold">
                                  Friend
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleAddFriend(person, false)}
                                  disabled={isAddingUid === person.userId}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <UserPlus className="w-3 h-3" />
                                  <span>Add</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenChatWithTarget(person)}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-black cursor-pointer"
                                style={{ backgroundColor: accentColor }}
                              >
                                Chat
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {recentDirectory.length > 0 && (
                    <div className="flex flex-col gap-1.5 mt-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                        Recently Active Firebase Players ({recentDirectory.length})
                      </span>
                      {recentDirectory.map((person) => {
                        const isFriend = contactUidSet.has(person.userId);
                        return (
                          <div
                            key={person.userId}
                            className="p-2.5 rounded-xl border flex items-center justify-between gap-2 opacity-90"
                            style={{ backgroundColor: bgCard, borderColor }}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="text-lg shrink-0">{getAvatarPreset(person.avatarId).icon}</span>
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate">{person.displayName}</div>
                                <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                                  <span className="font-mono">{person.friendCode}</span>
                                  <span>·</span>
                                  <span>{formatChatTimestamp(person.lastSeenAt)}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {isFriend ? (
                                <span className="px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold">
                                  Friend
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleAddFriend(person, false)}
                                  disabled={isAddingUid === person.userId}
                                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <UserPlus className="w-3 h-3" />
                                  <span>Add</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenChatWithTarget(person)}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-black cursor-pointer"
                                style={{ backgroundColor: accentColor }}
                              >
                                Chat
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
