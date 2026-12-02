import { doc, getDoc } from 'firebase/firestore';
import {
  auth,
  db,
  formatFriendlyFirestoreError,
  isFirestorePermissionError,
  waitForAuthReady
} from './firebase';
import {
  ChessAuthRequiredError,
  createFirestoreChessRoom,
  ensureChessFirebaseUid,
  sanitizeRoomCode,
  signInGoogleForChess
} from './chessRoomService';
import {
  ArcadeAuthRequiredError,
  createFirestoreArcadeRoom,
  ensureArcadeFirebaseUid,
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
        // Fall through to unified auth check
      }
    }
  }
  if (gameKind === 'chess') {
    return ensureChessFirebaseUid();
  }
  return ensureArcadeFirebaseUid();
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
 * ChessView, and MultiplayerArcadeView so clicking Invite never fails silently
 * or reuses a finished/full/stale room.
 */
export async function sendGameInviteWithRoom(params: {
  gameKind: InviteGameKind;
  gameType: InviteGameType;
  gameTitle: string;
  sender: InviteSenderInfo;
  target: InviteTargetInfo;
  existingRoomCode?: string | null;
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

  let stage: 'auth' | 'room' | 'invite' = 'auth';
  let activeUid = '';
  let roomCode = '';
  let createdNewRoom = false;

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

    stage = 'room';
    const candidateCode =
      params.gameKind === 'chess'
        ? sanitizeRoomCode(params.existingRoomCode)
        : sanitizeArcadeRoomCode(params.existingRoomCode);

    if (candidateCode.length >= 4) {
      try {
        const coll = params.gameKind === 'chess' ? 'chessRooms' : 'arcadeRooms';
        const snap = await getDoc(doc(db, coll, candidateCode));
        if (snap.exists() && isRoomJoinableForInvite(snap.data() as Record<string, unknown>, params.gameKind, params.gameType)) {
          roomCode = candidateCode;
        }
      } catch {
        // Fallback cleanly to allocating a fresh room below
      }
    }

    const safeName = params.sender.displayName.trim().slice(0, 24) || 'Player';
    const safePlayerId = String(params.sender.playerId || activeUid).trim().slice(0, 64) || activeUid;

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

    stage = 'invite';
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

    if (params.alsoSendDirectChatNotice) {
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
      message: `Invited ${params.target.displayName} to ${params.gameTitle} (Room ${roomCode}).`
    };
  } catch (err) {
    const authNeeded =
      err instanceof ChessAuthRequiredError ||
      err instanceof ArcadeAuthRequiredError ||
      isFirestorePermissionError(err) ||
      (err instanceof Error && err.name.includes('AuthRequired'));

    const friendly = formatFriendlyFirestoreError(
      err,
      stage === 'auth'
        ? 'Sign in with Google once to create a room and invite friends.'
        : stage === 'room'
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
        createdNewRoom && roomCode && stage === 'invite'
          ? `Room ${roomCode} is open, but invite could not be delivered to ${params.target.displayName}. ${friendly}`
          : friendly
    };
  }
}

export async function sendGroupGameInvite(params: {
  groupId: string;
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
      myProfile: {
        userId: activeUid,
        displayName: params.sender.displayName.trim() || 'Player',
        avatarId: params.sender.avatarId || 'melon_classic'
      },
      memberUids: params.memberUids,
      text: `🎮 Started ${params.gameTitle} (${resolvedTeamMode.toUpperCase()}) · Room ${roomCode} — tap Join Room to play!`,
      inviteGameKind: params.gameKind,
      inviteGameType: params.gameType,
      inviteGameTitle: params.gameTitle,
      inviteRoomCode: roomCode
    });

    // Also push individual gameInvite toasts to up to 3 active members (non-blocking per target)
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
        })
      )
    );

    return {
      ok: true,
      roomCode,
      senderUid: activeUid,
      createdNewRoom: true,
      message: `Shared ${params.gameTitle} (Room ${roomCode}) with group!`
    };
  } catch (err) {
    const authNeeded =
      err instanceof ChessAuthRequiredError ||
      err instanceof ArcadeAuthRequiredError ||
      isFirestorePermissionError(err) ||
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
