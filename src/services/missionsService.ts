import { Game } from '../types/game';
import { auth } from './firebase';
import { GameSave, saveGameSlotWithStatus } from './cloudSaveService';

export const MISSION_GAME_ID = 'opgames44';
export const MISSION_SLOT_ID = 'daily_missions';
export const MISSION_SAVE_DOC_ID = `${MISSION_GAME_ID}_${MISSION_SLOT_ID}`;
const LOCAL_MISSIONS_PREFIX = 'opgames44_daily_missions_v1_';

export type MissionTrackType =
  | 'any_games'
  | 'action_arcade'
  | 'sports_racing'
  | 'puzzle_strategy'
  | 'multiplayer_social'
  | 'chess_rooms';

export interface MissionBadge {
  id: string;
  name: string;
  emoji: string;
  description: string;
}

export interface DailyMissionDef {
  id: string;
  title: string;
  description: string;
  trackType: MissionTrackType;
  target: number;
  rewardCoins: number;
  badgeId: string;
  targetCategory?: string;
  targetSpace?: 'games' | 'chess' | 'rooms';
}

export interface MissionProgressState {
  count: number;
  recordedIds: string[];
}

export interface DailyMissionsState {
  dateKey: string;
  coins: number;
  badges: string[];
  streakDays: number;
  lastAllClearDate: string | null;
  progress: Record<string, MissionProgressState>;
  claimedMissionIds: string[];
  bonusClaimed: boolean;
  updatedAt: string;
}

export const ALL_MISSION_BADGES: MissionBadge[] = [
  {
    id: 'action_ace',
    name: 'Action Ace',
    emoji: '⚡',
    description: 'Completed an Action or Arcade daily mission.'
  },
  {
    id: 'speed_demon',
    name: 'Track Star',
    emoji: '🏎️',
    description: 'Completed a Sports or Racing daily mission.'
  },
  {
    id: 'puzzle_mind',
    name: 'Puzzle Tactician',
    emoji: '🧩',
    description: 'Completed a Puzzle, Retro, or Casual daily mission.'
  },
  {
    id: 'arena_rival',
    name: 'Arena Rival',
    emoji: '⚔️',
    description: 'Completed a Chess, Minigames, or 2-Player mission.'
  },
  {
    id: 'daily_explorer',
    name: 'Daily Explorer',
    emoji: '🧭',
    description: 'Launched multiple unique games in a single day.'
  },
  {
    id: 'grand_strategist',
    name: 'Board Strategist',
    emoji: '♟️',
    description: 'Stepped into Chess Studio or Multiplayer Minigames.'
  },
  {
    id: 'streak_keeper',
    name: 'Mission Finisher',
    emoji: '🏆',
    description: 'Claimed all 4 daily missions in a single day.'
  }
];

const MISSION_POOL: DailyMissionDef[] = [
  {
    id: 'action_arcade_2',
    title: 'Action & Arcade Run',
    description: 'Play 2 different Action or Arcade games today.',
    trackType: 'action_arcade',
    target: 2,
    rewardCoins: 60,
    badgeId: 'action_ace',
    targetCategory: 'Action',
    targetSpace: 'games'
  },
  {
    id: 'sports_racing_2',
    title: 'Track & Stadium',
    description: 'Play 2 different Sports or Racing games today.',
    trackType: 'sports_racing',
    target: 2,
    rewardCoins: 60,
    badgeId: 'speed_demon',
    targetCategory: 'Sports',
    targetSpace: 'games'
  },
  {
    id: 'puzzle_retro_2',
    title: 'Mind & Classics',
    description: 'Play 2 different Puzzle, Retro, or Casual games today.',
    trackType: 'puzzle_strategy',
    target: 2,
    rewardCoins: 55,
    badgeId: 'puzzle_mind',
    targetCategory: 'Puzzle',
    targetSpace: 'games'
  },
  {
    id: 'multiplayer_social_1',
    title: 'Multiplayer Warmup',
    description: 'Launch a 2-Player, Multiplayer, Chess, or Minigame match.',
    trackType: 'multiplayer_social',
    target: 1,
    rewardCoins: 65,
    badgeId: 'arena_rival',
    targetCategory: '2 Player Games',
    targetSpace: 'games'
  },
  {
    id: 'chess_or_rooms_1',
    title: 'Tabletop & Minigames',
    description: 'Open Chess Studio or the 72 Minigames Arcade.',
    trackType: 'chess_rooms',
    target: 1,
    rewardCoins: 55,
    badgeId: 'grand_strategist',
    targetSpace: 'rooms'
  },
  {
    id: 'any_games_3',
    title: 'Catalog Explorer',
    description: 'Try 3 different games from any category today.',
    trackType: 'any_games',
    target: 3,
    rewardCoins: 75,
    badgeId: 'daily_explorer',
    targetCategory: 'Trending',
    targetSpace: 'games'
  }
];

export function getTodayDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getYesterdayDateKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return getTodayDateKey(d);
}

export function getTodaysMissions(dateKey = getTodayDateKey()): DailyMissionDef[] {
  // Deterministic daily rotation picking 4 missions while keeping variety
  let hash = 0;
  for (let i = 0; i < dateKey.length; i++) {
    hash = (hash * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  const indices = MISSION_POOL.map((_, idx) => idx);
  for (let i = indices.length - 1; i > 0; i--) {
    hash = (Math.imul(hash, 1664525) + 1013904223) >>> 0;
    const j = hash % (i + 1);
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  return indices.slice(0, 4).map((i) => MISSION_POOL[i]);
}

export function createEmptyMissionsState(prev?: Partial<DailyMissionsState>): DailyMissionsState {
  const today = getTodayDateKey();
  const yest = getYesterdayDateKey();
  const keepStreak =
    prev?.lastAllClearDate === today || prev?.lastAllClearDate === yest
      ? prev?.streakDays || 0
      : 0;

  return {
    dateKey: today,
    coins: typeof prev?.coins === 'number' && Number.isFinite(prev.coins) ? Math.max(0, prev.coins) : 0,
    badges: Array.isArray(prev?.badges) ? Array.from(new Set(prev.badges)) : [],
    streakDays: keepStreak,
    lastAllClearDate: prev?.lastAllClearDate || null,
    progress: {},
    claimedMissionIds: [],
    bonusClaimed: false,
    updatedAt: new Date().toISOString()
  };
}

export function normalizeStateForToday(raw: Partial<DailyMissionsState> | null | undefined): DailyMissionsState {
  const today = getTodayDateKey();
  if (!raw || raw.dateKey !== today) {
    return createEmptyMissionsState(raw || undefined);
  }
  return {
    dateKey: today,
    coins: typeof raw.coins === 'number' && Number.isFinite(raw.coins) ? Math.max(0, raw.coins) : 0,
    badges: Array.isArray(raw.badges) ? Array.from(new Set(raw.badges)) : [],
    streakDays: typeof raw.streakDays === 'number' && Number.isFinite(raw.streakDays) ? Math.max(0, raw.streakDays) : 0,
    lastAllClearDate: typeof raw.lastAllClearDate === 'string' ? raw.lastAllClearDate : null,
    progress: raw.progress && typeof raw.progress === 'object' ? raw.progress : {},
    claimedMissionIds: Array.isArray(raw.claimedMissionIds) ? raw.claimedMissionIds : [],
    bonusClaimed: Boolean(raw.bonusClaimed),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString()
  };
}

export function readLocalMissionsState(userId: string): DailyMissionsState {
  try {
    const raw = localStorage.getItem(`${LOCAL_MISSIONS_PREFIX}${userId}`);
    if (raw) {
      return normalizeStateForToday(JSON.parse(raw) as Partial<DailyMissionsState>);
    }
  } catch {}
  return createEmptyMissionsState();
}

export function writeLocalMissionsState(userId: string, state: DailyMissionsState): void {
  try {
    localStorage.setItem(`${LOCAL_MISSIONS_PREFIX}${userId}`, JSON.stringify(state));
  } catch {}
}

export function extractMissionsFromSaves(saves: GameSave[], userId: string): DailyMissionsState {
  const local = readLocalMissionsState(userId);
  const remoteSave = saves.find(
    (s) => s.id === MISSION_SAVE_DOC_ID || (s.gameId === MISSION_GAME_ID && s.slot === MISSION_SLOT_ID)
  );
  if (!remoteSave?.saveData) {
    return local;
  }
  try {
    const parsed = JSON.parse(remoteSave.saveData) as Partial<DailyMissionsState>;
    const normalizedRemote = normalizeStateForToday(parsed);
    const localTime = Date.parse(local.updatedAt || '0') || 0;
    const remoteTime = Date.parse(normalizedRemote.updatedAt || '0') || 0;
    if (
      normalizedRemote.coins > local.coins ||
      normalizedRemote.badges.length > local.badges.length ||
      remoteTime > localTime
    ) {
      writeLocalMissionsState(userId, normalizedRemote);
      return normalizedRemote;
    }
  } catch {}
  return local;
}

export async function persistMissionsState(
  userId: string,
  state: DailyMissionsState
): Promise<{ cloudSynced: boolean }> {
  const cleanState: DailyMissionsState = {
    ...state,
    dateKey: getTodayDateKey(),
    updatedAt: new Date().toISOString()
  };
  writeLocalMissionsState(userId, cleanState);

  if (!auth.currentUser || auth.currentUser.uid !== userId) {
    return { cloudSynced: false };
  }

  try {
    const res = await saveGameSlotWithStatus(userId, MISSION_GAME_ID, MISSION_SLOT_ID, {
      title: 'Daily Missions & Badges',
      saveData: JSON.stringify(cleanState),
      saveType: 'missions',
      score: cleanState.coins,
      level: `${cleanState.badges.length} badges`
    });
    return { cloudSynced: res.cloudSynced };
  } catch (err) {
    console.warn('Could not sync daily missions to cloud:', err);
    return { cloudSynced: false };
  }
}

function doesActivityMatchMission(
  mission: DailyMissionDef,
  activity: { kind: 'game' | 'chess' | 'rooms'; game?: Game }
): boolean {
  if (mission.trackType === 'any_games') {
    return activity.kind === 'game' || activity.kind === 'chess' || activity.kind === 'rooms';
  }
  if (mission.trackType === 'chess_rooms') {
    return activity.kind === 'chess' || activity.kind === 'rooms';
  }

  const g = activity.game;
  const cat = (g?.category || '').toLowerCase();
  const sec = (g?.secondaryCategory || '').toLowerCase();
  const title = (g?.title || '').toLowerCase();
  const tags = Array.isArray(g?.tags) ? g.tags.map((t) => String(t).toLowerCase()) : [];
  const allText = `${cat} ${sec} ${title} ${tags.join(' ')}`;

  if (mission.trackType === 'action_arcade') {
    return (
      cat.includes('action') ||
      cat.includes('arcade') ||
      sec.includes('action') ||
      sec.includes('arcade') ||
      tags.some((t) => t.includes('action') || t.includes('arcade') || t.includes('shooter') || t.includes('platform'))
    );
  }

  if (mission.trackType === 'sports_racing') {
    return (
      cat.includes('sport') ||
      cat.includes('rac') ||
      cat.includes('driv') ||
      sec.includes('sport') ||
      sec.includes('rac') ||
      tags.some((t) => t.includes('sport') || t.includes('rac') || t.includes('car') || t.includes('drift') || t.includes('soccer') || t.includes('basket'))
    );
  }

  if (mission.trackType === 'puzzle_strategy') {
    return (
      cat.includes('puzzle') ||
      cat.includes('retro') ||
      cat.includes('casual') ||
      cat.includes('strategy') ||
      cat.includes('cooking') ||
      sec.includes('puzzle') ||
      sec.includes('retro') ||
      sec.includes('casual') ||
      tags.some((t) => t.includes('puzzle') || t.includes('retro') || t.includes('casual') || t.includes('merge') || t.includes('idle'))
    );
  }

  if (mission.trackType === 'multiplayer_social') {
    if (activity.kind === 'chess' || activity.kind === 'rooms') return true;
    return (
      allText.includes('2 player') ||
      allText.includes('2-player') ||
      allText.includes('multiplayer') ||
      allText.includes('co-op') ||
      allText.includes('pvp') ||
      allText.includes('versus')
    );
  }

  return false;
}

export function applyMissionActivity(
  current: DailyMissionsState,
  activity: { kind: 'game' | 'chess' | 'rooms'; game?: Game }
): { nextState: DailyMissionsState; updated: boolean } {
  const base = normalizeStateForToday(current);
  const todays = getTodaysMissions(base.dateKey);
  const activityKey =
    activity.kind === 'game'
      ? `game:${activity.game?.id || 'unknown'}`
      : `space:${activity.kind}`;

  let changed = false;
  const nextProgress = { ...base.progress };

  for (const mission of todays) {
    if (!doesActivityMatchMission(mission, activity)) continue;
    const prevEntry = nextProgress[mission.id] || { count: 0, recordedIds: [] };
    if (prevEntry.count >= mission.target) continue;
    if (prevEntry.recordedIds.includes(activityKey)) continue;

    const updatedIds = [...prevEntry.recordedIds, activityKey];
    nextProgress[mission.id] = {
      count: Math.min(mission.target, updatedIds.length),
      recordedIds: updatedIds
    };
    changed = true;
  }

  if (!changed) {
    return { nextState: base, updated: false };
  }

  return {
    nextState: {
      ...base,
      progress: nextProgress,
      updatedAt: new Date().toISOString()
    },
    updated: true
  };
}

export function claimDailyMissionReward(
  current: DailyMissionsState,
  missionId: string
): { nextState: DailyMissionsState; claimed: boolean; coinsAwarded: number; badgeAwarded: MissionBadge | null } {
  const base = normalizeStateForToday(current);
  const todays = getTodaysMissions(base.dateKey);
  const mission = todays.find((m) => m.id === missionId);
  if (!mission) {
    return { nextState: base, claimed: false, coinsAwarded: 0, badgeAwarded: null };
  }
  if (base.claimedMissionIds.includes(missionId)) {
    return { nextState: base, claimed: false, coinsAwarded: 0, badgeAwarded: null };
  }

  const entry = base.progress[missionId];
  if (!entry || entry.count < mission.target) {
    return { nextState: base, claimed: false, coinsAwarded: 0, badgeAwarded: null };
  }

  const nextClaimed = [...base.claimedMissionIds, missionId];
  const nextBadges = base.badges.includes(mission.badgeId)
    ? [...base.badges]
    : [...base.badges, mission.badgeId];

  const badgeObj = ALL_MISSION_BADGES.find((b) => b.id === mission.badgeId) || null;

  return {
    nextState: {
      ...base,
      coins: base.coins + mission.rewardCoins,
      badges: nextBadges,
      claimedMissionIds: nextClaimed,
      updatedAt: new Date().toISOString()
    },
    claimed: true,
    coinsAwarded: mission.rewardCoins,
    badgeAwarded: badgeObj
  };
}

export function claimAllClearBonus(current: DailyMissionsState): {
  nextState: DailyMissionsState;
  claimed: boolean;
} {
  const base = normalizeStateForToday(current);
  const todays = getTodaysMissions(base.dateKey);
  if (base.bonusClaimed) {
    return { nextState: base, claimed: false };
  }
  const allClaimed = todays.every((m) => base.claimedMissionIds.includes(m.id));
  if (!allClaimed) {
    return { nextState: base, claimed: false };
  }

  const today = base.dateKey;
  const nextStreak = base.lastAllClearDate === today ? base.streakDays : base.streakDays + 1;
  const nextBadges = base.badges.includes('streak_keeper')
    ? [...base.badges]
    : [...base.badges, 'streak_keeper'];

  return {
    nextState: {
      ...base,
      coins: base.coins + 100,
      badges: nextBadges,
      streakDays: nextStreak,
      lastAllClearDate: today,
      bonusClaimed: true,
      updatedAt: new Date().toISOString()
    },
    claimed: true
  };
}
