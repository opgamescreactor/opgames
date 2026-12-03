import { doc, getDoc } from 'firebase/firestore';
import {
  auth,
  db,
  formatFriendlyFirestoreError,
  isFirestorePermissionError,
  isFirestoreQuotaCooldownActive,
  isFirestoreQuotaError,
  markFirestoreQuotaCooldown,
  waitForAuthReady
} from './firebase';
import {
  ChessAuthRequiredError,
  createFirestoreChessRoom,
  sanitizeRoomCode,
  signInGoogleForChess
} from './chessRoomService';
import {
  ArcadeAuthRequiredError,
  createFirestoreArcadeRoom,
  sanitizeArcadeRoomCode,
  signInGoogleForArcade
} from './arcadeRoomService';
import {
  InviteGameKind,
  InviteGameType,
  isValidInviteTargetUid,
  sendGameInvite
} from './inviteService';
import {
  createChatMessageId,
  sendDirectMessage,
  sendGroupMessage
} from './chatService';
import {
  checkSameOriginServerSupported,
  checkServerArcadeRoomExists,
  checkServerChessRoomExists,
  createServerArcadeRoom,
  createServerChessRoom,
  isServerAuthError,
  sendServerDirectMessage,
  sendServerGameInvite,
  sendServerGroupGameInvites,
  sendServerGroupMessage
} from './serverRelay';
import type { ArcadeGameType } from '../utils/arcadeEngines';
import type { PieceColor } from '../utils/chessEngine';
import type { TeamMode, TeamSeat } from '../utils/teamModes';

export interface InviteSenderInfo {
  playerId: string;
  displayName: string;
  avatarId: string;
}

export interface InviteTargetInfo {
  uid: string;
  displayName: string;
  avatarId?: string | null;
}

export interface CoordinatedInviteResult {
  ok: boolean;
  roomCode: string;
  senderUid: string;
  createdNewRoom: boolean;
  inviteId?: string;
  transport?: 'firestore' | 'server';
  authRequired?: boolean;
  message: string;
}

function hasOpenSeatInList(seats: unknown): boolean {
  if (!Array.isArray(seats)) return false;
  return seats.some((s) => (s as TeamSeat | null)?.kind === 'open');
}

function isRoomJoinableForInvite(
  data: Record<string, unknown> | undefined,
  gameKind: InviteGameKind,
  gameType: InviteGameType
): boolean {
  if (!data) return false;
  if (data.status === 'finished') return false;

  if (gameKind === 'chess') {
    const whiteSeats = data.whiteSeats;
    const blackSeats = data.blackSeats;
    if (Array.isArray(whiteSeats) || Array.isArray(blackSeats)) {
      return hasOpenSeatInList(whiteSeats) || hasOpenSeatInList(blackSeats);
    }
    return !data.whiteAuthUid || !data.blackAuthUid;
  }

  if (data.gameType !== gameType) return false;
  const team1Seats = data.team1Seats;
  const team2Seats = data.team2Seats;
  if (Array.isArray(team1Seats) || Array.isArray(team2Seats)) {
    return hasOpenSeatInList(team1Seats) || hasOpenSeatInList(team2Seats);
  }
  return !data.p1AuthUid || !data.p2AuthUid;
}

export async function verifyLiveFirebaseInviteAuth(
  gameKind: InviteGameKind
): Promise<string> {
  await waitForAuthReady();
  const current = auth.currentUser;
  if (current?.uid) {
    try {
      await current.getIdToken();
      return current.uid;
    } catch {
      try {
        await current.getIdToken(true);
        return current.uid;
      } catch {
        // Fall through to sign-in prompt
      }
    }
  }
  if (gameKind === 'chess') {
    throw new ChessAuthRequiredError(
      'Sign in once to create a room and invite friends.'
    );
  }
  throw new ArcadeAuthRequiredError(
    'Sign in once to create a room and invite friends.'
  );
}

export async function refreshGoogleAuthForInvite(
  gameKind: InviteGameKind,
  forcePopup: boolean
): Promise<string> {
  if (gameKind === 'chess') {
    return signInGoogleForChess(forcePopup);
  }
  return signInGoogleForArcade(forcePopup);
}

/**
 * Unified 1-click invite pipeline shared across InviteModal, ChatBoxWidget,
 * ChessView, and MultiplayerArcadeView so clicking Invite works across both
 * Firestore and the built-in Express/WebSocket fallback relay if Firestore daily quota runs out.
 */
export async function sendGameInviteWithRoom(params: {
  gameKind: InviteGameKind;
  gameType: InviteGameType;
  gameTitle: string;
  sender: InviteSenderInfo;
  target: InviteTargetInfo;
  existingRoomCode?: string | null;
  preferServerTransport?: boolean;
  preferredChessSide?: 'w' | 'b' | 'random';
  preferredArcadeSeat?: 'p1' | 'p2' | 'random';
  chessTimeControlId?: string;
  teamMode?: TeamMode;
  alsoSendDirectChatNotice?: boolean;
}): Promise<CoordinatedInviteResult> {
  const targetUid = String(params.target.uid || '').trim();
  if (!isValidInviteTargetUid(targetUid)) {
    return {
      ok: false,
      roomCode: '',
      senderUid: '',
      createdNewRoom: false,
      authRequired: false,
      message: 'This player cannot receive direct invites right now (invalid or guest-only session).'
    };
  }

  const stage: { current: 'auth' | 'room' | 'invite' } = { current: 'auth' };
  let activeUid = '';
  let roomCode = '';
  let createdNewRoom = false;

  const trySendViaServerRelay = async (
    candidateCode: string,
    safePlayerId: string,
    safeName: string,
    reasonErr?: unknown
  ): Promise<CoordinatedInviteResult> => {
    const supported = await checkSameOriginServerSupported(false);
    if (!supported) {
      if (reasonErr) throw reasonErr;
      throw new Error('Daily cloud database quota reached — same-origin server relay is unavailable on this host.');
    }

    let serverCode = '';
    let reusedServerRoom = false;

    if (candidateCode.length >= 4) {
      if (params.gameKind === 'chess') {
        const probe = await checkServerChessRoomExists(candidateCode);
        if (probe.exists && probe.joinable !== false) {
          serverCode = candidateCode;
          reusedServerRoom = true;
        }
      } else {
        const probe = await checkServerArcadeRoomExists(candidateCode);
        if (
          probe.exists &&
          probe.joinable !== false &&
          (!probe.gameType || probe.gameType === params.gameType)
        ) {
          serverCode = candidateCode;
          reusedServerRoom = true;
        }
      }
    }

    stage.current = 'room';
    if (!serverCode) {
      if (params.gameKind === 'chess') {
        const created = await createServerChessRoom({
          playerId: safePlayerId,
          playerName: safeName,
          preferredColor: params.preferredChessSide || 'w',
          timeControlId: params.chessTimeControlId || 'none',
          teamMode: params.teamMode || '1v1'
        });
        serverCode = created.code;
        activeUid = created.uid || activeUid;
      } else {
        const created = await createServerArcadeRoom({
          gameType: params.gameType as ArcadeGameType,
          playerId: safePlayerId,
          playerName: safeName,
          preferredSeat: params.preferredArcadeSeat || 'p1',
          teamMode: params.teamMode || '1v1'
        });
        serverCode = created.code;
        activeUid = created.uid || activeUid;
      }
    }

    roomCode = serverCode;
    createdNewRoom = !reusedServerRoom;

    stage.current = 'invite';
    const serverInv = await sendServerGameInvite({
      fromName: params.sender.displayName.trim() || 'Player',
      fromAvatarId: params.sender.avatarId || 'melon_classic',
      toUid: targetUid,
      toName: params.target.displayName.trim() || 'Friend',
      gameKind: params.gameKind,
      gameType: params.gameType,
      gameTitle: params.gameTitle,
      roomCode: serverCode
    });

    if (params.alsoSendDirectChatNotice) {
      const noticeText = `🎮 Invited you to play ${params.gameTitle} (Room ${serverCode})! Tap Accept on your invite notification to join.`;
      void sendServerDirectMessage({
        peerUid: targetUid,
        peerName: params.target.displayName.trim() || 'Friend',
        peerAvatarId: params.target.avatarId || 'melon_classic',
        senderName: params.sender.displayName.trim() || 'Player',
        senderAvatarId: params.sender.avatarId || 'melon_classic',
        text: noticeText,
        clientMessageId: createChatMessageId()
      }).catch(() => {});
      if (!isFirestoreQuotaCooldownActive()) {
        void sendDirectMessage({
          myProfile: {
            userId: activeUid,
            displayName: params.sender.displayName.trim() || 'Player',
            avatarId: params.sender.avatarId || 'melon_classic'
          },
          targetProfile: {
            userId: targetUid,
            displayName: params.target.displayName.trim() || 'Friend',
            avatarId: params.target.avatarId || 'melon_classic'
          },
          text: noticeText,
          clientMessageId: createChatMessageId()
        }).catch(() => {});
      }
    }

    return {
      ok: true,
      roomCode: serverCode,
      senderUid: activeUid,
      createdNewRoom: !reusedServerRoom,
      inviteId: serverInv.inviteId,
      transport: 'server',
      message: `Invited ${params.target.displayName} to ${params.gameTitle} (Room ${serverCode}).`
    };
  };

  try {
    activeUid = await verifyLiveFirebaseInviteAuth(params.gameKind);
    if (targetUid === activeUid) {
      return {
        ok: false,
        roomCode: '',
        senderUid: activeUid,
        createdNewRoom: false,
        message: 'You cannot invite your own account.'
      };
    }

    const candidateCode =
      params.gameKind === 'chess'
        ? sanitizeRoomCode(params.existingRoomCode)
        : sanitizeArcadeRoomCode(params.existingRoomCode);
    const safeName = params.sender.displayName.trim().slice(0, 24) || 'Player';
    const safePlayerId = String(params.sender.playerId || activeUid).trim().slice(0, 64) || activeUid;

    if (params.preferServerTransport || isFirestoreQuotaCooldownActive()) {
      return await trySendViaServerRelay(candidateCode, safePlayerId, safeName);
    }

    try {
      stage.current = 'room';
      if (candidateCode.length >= 4) {
        try {
          const coll = params.gameKind === 'chess' ? 'chessRooms' : 'arcadeRooms';
          const snap = await getDoc(doc(db, coll, candidateCode));
          if (snap.exists() && isRoomJoinableForInvite(snap.data() as Record<string, unknown>, params.gameKind, params.gameType)) {
            roomCode = candidateCode;
          }
        } catch (probeErr) {
          if (isFirestoreQuotaError(probeErr)) {
            markFirestoreQuotaCooldown();
            throw probeErr;
          }
          // Fallback cleanly to allocating a fresh room below
        }
      }

      if (!roomCode) {
        if (params.gameKind === 'chess') {
          const created = await createFirestoreChessRoom({
            playerId: safePlayerId,
            playerName: safeName,
            preferredColor: params.preferredChessSide || 'w',
            timeControlId: params.chessTimeControlId || 'none',
            teamMode: params.teamMode || '1v1'
          });
          roomCode = created.code;
          activeUid = created.uid || activeUid;
        } else {
          const created = await createFirestoreArcadeRoom({
            gameType: params.gameType as ArcadeGameType,
            playerId: safePlayerId,
            playerName: safeName,
            preferredSeat: params.preferredArcadeSeat || 'p1',
            teamMode: params.teamMode || '1v1'
          });
          roomCode = created.code;
          activeUid = created.uid || activeUid;
        }
        createdNewRoom = true;
      }

      stage.current = 'invite';
      const inviteId = await sendGameInvite({
        fromUid: activeUid,
        fromName: params.sender.displayName.trim() || 'Player',
        fromAvatarId: params.sender.avatarId || 'melon_classic',
        toUid: targetUid,
        toName: params.target.displayName.trim() || 'Friend',
        gameKind: params.gameKind,
        gameType: params.gameType,
        gameTitle: params.gameTitle,
        roomCode
      });

      if (params.alsoSendDirectChatNotice && !isFirestoreQuotaCooldownActive()) {
        void sendDirectMessage({
          myProfile: {
            userId: activeUid,
            displayName: params.sender.displayName.trim() || 'Player',
            avatarId: params.sender.avatarId || 'melon_classic'
          },
          targetProfile: {
            userId: targetUid,
            displayName: params.target.displayName.trim() || 'Friend',
            avatarId: params.target.avatarId || 'melon_classic'
          },
          text: `🎮 Invited you to play ${params.gameTitle} (Room ${roomCode})! Tap Accept on your invite notification to join.`,
          clientMessageId: createChatMessageId()
        }).catch(() => {});
      }

      return {
        ok: true,
        roomCode,
        senderUid: activeUid,
        createdNewRoom,
        inviteId,
        transport: 'firestore',
        message: `Invited ${params.target.displayName} to ${params.gameTitle} (Room ${roomCode}).`
      };
    } catch (innerErr) {
      if (isFirestoreQuotaError(innerErr)) {
        markFirestoreQuotaCooldown();
      }
      const isAuthErr =
        innerErr instanceof ChessAuthRequiredError ||
        innerErr instanceof ArcadeAuthRequiredError ||
        isServerAuthError(innerErr);
      if (
        !isAuthErr &&
        (isFirestoreQuotaError(innerErr) ||
          isFirestoreQuotaCooldownActive() ||
          isFirestorePermissionError(innerErr) ||
          (await checkSameOriginServerSupported(false)))
      ) {
        return await trySendViaServerRelay(candidateCode, safePlayerId, safeName, innerErr);
      }
      throw innerErr;
    }
  } catch (err) {
    const authNeeded =
      !auth.currentUser?.uid ||
      err instanceof ChessAuthRequiredError ||
      err instanceof ArcadeAuthRequiredError ||
      isServerAuthError(err) ||
      (err instanceof Error && err.name.includes('AuthRequired'));

    const friendly =
      isFirestorePermissionError(err) && auth.currentUser?.uid
        ? 'Could not deliver invite directly via cloud rules — try again or share the room code.'
        : formatFriendlyFirestoreError(
            err,
            stage.current === 'auth'
              ? 'Sign in once to create a room and invite friends.'
              : stage.current === 'room'
              ? 'Could not create game room right now. Please retry.'
              : 'Could not send invite notification. Share room code directly or retry.'
          );

    return {
      ok: false,
      roomCode,
      senderUid: activeUid,
      createdNewRoom,
      authRequired: authNeeded,
      message:
        createdNewRoom && roomCode && stage.current === 'invite'
          ? `Room ${roomCode} is open, but invite could not be delivered to ${params.target.displayName}. ${friendly}`
          : friendly
    };
  }
}

export async function sendGroupGameInvite(params: {
  groupId: string;
  groupName?: string;
  groupEmoji?: string;
  memberUids: string[];
  recipientTargets: InviteTargetInfo[];
  gameKind: InviteGameKind;
  gameType: InviteGameType;
  gameTitle: string;
  sender: InviteSenderInfo;
  teamMode?: TeamMode;
}): Promise<CoordinatedInviteResult> {
  let activeUid = '';
  let roomCode = '';
  try {
    activeUid = await verifyLiveFirebaseInviteAuth(params.gameKind);
    const validRecipients = params.recipientTargets.filter(
      (r) => isValidInviteTargetUid(r.uid) && r.uid !== activeUid
    );

    const resolvedTeamMode: TeamMode =
      params.teamMode || (validRecipients.length >= 2 ? '2v2' : '1v1');
    const safeName = params.sender.displayName.trim().slice(0, 24) || 'Player';
    const safePlayerId =
      String(params.sender.playerId || activeUid).trim().slice(0, 64) || activeUid;
    const challengeMsgId = createChatMessageId();
    const challengeText = `🎮 Started ${params.gameTitle} (${resolvedTeamMode.toUpperCase()}) · Room `;

    const sendGroupViaServerRelay = async (reasonErr?: unknown): Promise<CoordinatedInviteResult> => {
      const supported = await checkSameOriginServerSupported(false);
      if (!supported) {
        if (reasonErr) throw reasonErr;
        throw new Error('Daily cloud database quota reached — same-origin server relay is unavailable on this host.');
      }

      if (params.gameKind === 'chess') {
        const created = await createServerChessRoom({
          playerId: safePlayerId,
          playerName: safeName,
          preferredColor: 'w',
          timeControlId: 'none',
          teamMode: resolvedTeamMode
        });
        roomCode = created.code;
        activeUid = created.uid || activeUid;
      } else {
        const created = await createServerArcadeRoom({
          gameType: params.gameType as ArcadeGameType,
          playerId: safePlayerId,
          playerName: safeName,
          preferredSeat: 'p1',
          teamMode: resolvedTeamMode
        });
        roomCode = created.code;
        activeUid = created.uid || activeUid;
      }

      const cardText = `${challengeText}${roomCode} — tap Join Room to play!`;
      const memberSummaries = [
        {
          uid: activeUid,
          displayName: params.sender.displayName.trim() || 'Player',
          avatarId: params.sender.avatarId || 'melon_classic',
          friendCode: null
        },
        ...validRecipients.map((r) => ({
          uid: r.uid,
          displayName: r.displayName.trim() || 'Friend',
          avatarId: r.avatarId || 'melon_classic',
          friendCode: null
        }))
      ];

      await sendServerGroupMessage({
        groupId: params.groupId,
        senderName: params.sender.displayName.trim() || 'Player',
        senderAvatarId: params.sender.avatarId || 'melon_classic',
        memberUids: params.memberUids,
        members: memberSummaries,
        groupName: params.groupName,
        groupEmoji: params.groupEmoji,
        text: cardText,
        inviteGameKind: params.gameKind,
        inviteGameType: params.gameType,
        inviteGameTitle: params.gameTitle,
        inviteRoomCode: roomCode,
        clientMessageId: challengeMsgId
      }).catch(() => {});

      if (validRecipients.length > 0) {
        await sendServerGroupGameInvites({
          fromName: params.sender.displayName.trim() || 'Player',
          fromAvatarId: params.sender.avatarId || 'melon_classic',
          targets: validRecipients.slice(0, 10).map((rec) => ({
            uid: rec.uid,
            displayName: rec.displayName || 'Friend'
          })),
          gameKind: params.gameKind,
          gameType: params.gameType,
          gameTitle: params.gameTitle,
          roomCode
        });
      }

      return {
        ok: true,
        roomCode,
        senderUid: activeUid,
        createdNewRoom: true,
        transport: 'server',
        message: `Shared ${params.gameTitle} (Room ${roomCode}) with group!`
      };
    };

    if (params.groupId.startsWith('grp_srv_') || isFirestoreQuotaCooldownActive()) {
      return await sendGroupViaServerRelay();
    }

    try {
      if (params.gameKind === 'chess') {
        const created = await createFirestoreChessRoom({
          playerId: safePlayerId,
          playerName: safeName,
          preferredColor: 'w' as PieceColor,
          timeControlId: 'none',
          teamMode: resolvedTeamMode
        });
        roomCode = created.code;
        activeUid = created.uid || activeUid;
      } else {
        const created = await createFirestoreArcadeRoom({
          gameType: params.gameType as ArcadeGameType,
          playerId: safePlayerId,
          playerName: safeName,
          preferredSeat: 'p1',
          teamMode: resolvedTeamMode
        });
        roomCode = created.code;
        activeUid = created.uid || activeUid;
      }

      // Post embedded room card message directly in the group chat (all members see it)
      await sendGroupMessage({
        groupId: params.groupId,
        groupName: params.groupName,
        groupEmoji: params.groupEmoji,
        myProfile: {
          userId: activeUid,
          displayName: params.sender.displayName.trim() || 'Player',
          avatarId: params.sender.avatarId || 'melon_classic'
        },
        memberUids: params.memberUids,
        text: `${challengeText}${roomCode} — tap Join Room to play!`,
        inviteGameKind: params.gameKind,
        inviteGameType: params.gameType,
        inviteGameTitle: params.gameTitle,
        inviteRoomCode: roomCode,
        clientMessageId: challengeMsgId
      });

      // Also push individual gameInvite toasts (server relay handles any peer missing a Firestore profile)
      await Promise.allSettled(
        validRecipients.slice(0, 3).map((rec) =>
          sendGameInvite({
            fromUid: activeUid,
            fromName: params.sender.displayName.trim() || 'Player',
            fromAvatarId: params.sender.avatarId || 'melon_classic',
            toUid: rec.uid,
            toName: rec.displayName || 'Friend',
            gameKind: params.gameKind,
            gameType: params.gameType,
            gameTitle: params.gameTitle,
            roomCode
          }).catch(async () => {
            if (await checkSameOriginServerSupported(false)) {
              await sendServerGameInvite({
                fromName: params.sender.displayName.trim() || 'Player',
                fromAvatarId: params.sender.avatarId || 'melon_classic',
                toUid: rec.uid,
                toName: rec.displayName || 'Friend',
                gameKind: params.gameKind,
                gameType: params.gameType,
                gameTitle: params.gameTitle,
                roomCode
              });
            }
          })
        )
      );

      return {
        ok: true,
        roomCode,
        senderUid: activeUid,
        createdNewRoom: true,
        transport: 'firestore',
        message: `Shared ${params.gameTitle} (Room ${roomCode}) with group!`
      };
    } catch (innerErr) {
      if (isFirestoreQuotaError(innerErr)) {
        markFirestoreQuotaCooldown();
      }
      const isAuthErr =
        innerErr instanceof ChessAuthRequiredError ||
        innerErr instanceof ArcadeAuthRequiredError ||
        isServerAuthError(innerErr);
      if (
        !isAuthErr &&
        (isFirestoreQuotaError(innerErr) ||
          isFirestoreQuotaCooldownActive() ||
          isFirestorePermissionError(innerErr) ||
          (await checkSameOriginServerSupported(false)))
      ) {
        return await sendGroupViaServerRelay(innerErr);
      }
      throw innerErr;
    }
  } catch (err) {
    const authNeeded =
      !auth.currentUser?.uid ||
      err instanceof ChessAuthRequiredError ||
      err instanceof ArcadeAuthRequiredError ||
      isServerAuthError(err) ||
      (err instanceof Error && err.name.includes('AuthRequired'));
    return {
      ok: false,
      roomCode,
      senderUid: activeUid,
      createdNewRoom: Boolean(roomCode),
      authRequired: authNeeded,
      message: formatFriendlyFirestoreError(err, 'Could not start group game room. Please try again.')
    };
  }
}
