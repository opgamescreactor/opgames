/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, Suspense, lazy } from 'react';
import { Header, REQUEST_GAME_URL } from './components/Header';
import { HeroBanner } from './components/HeroBanner';
import { GameCard } from './components/GameCard';
import { StarfieldBackground } from './components/StarfieldBackground';
import { Sidebar, TabItem } from './components/Sidebar';
import { PasscodeGate, PASSCODE_STORAGE_KEY } from './components/PasscodeGate';
import { HomeDashboard } from './components/HomeDashboard';
import { FloatingMusicPlayer } from './components/FloatingMusicPlayer';
import { ChatBoxWidget } from './components/ChatBoxWidget';
import { NotificationToasts } from './components/NotificationToasts';
import { NotificationProvider } from './context/NotificationContext';
import { CallProvider } from './context/CallContext';
import { CallOverlay } from './components/CallOverlay';
import { InviteModal } from './components/InviteModal';
import { AdminPanelModal } from './components/AdminPanelModal';
import { useGamesStore } from './services/gamesStore';
import { useSiteSettingsStore } from './services/siteSettingsStore';
import { useThemeStore } from './services/themeStore';
import { useAuth } from './context/AuthContext';
import {
  DailyMissionDef,
  DailyMissionsState,
  applyMissionActivity,
  claimAllClearBonus,
  claimDailyMissionReward,
  extractMissionsFromSaves,
  persistMissionsState
} from './services/missionsService';
import { Game } from './types/game';
import { triggerPanic } from './data/cloakPresets';

const GamePlayer = lazy(() => import('./components/GamePlayer').then(m => ({ default: m.GamePlayer })));
const TabCloaker = lazy(() => import('./components/TabCloaker').then(m => ({ default: m.TabCloaker })));
const ThemeModal = lazy(() => import('./components/ThemeModal').then(m => ({ default: m.ThemeModal })));
const UserAccountModal = lazy(() => import('./components/UserAccountModal').then(m => ({ default: m.UserAccountModal })));
const WelcomeAnimation = lazy(() => import('./components/WelcomeAnimation').then(m => ({ default: m.WelcomeAnimation })));
const AppsView = lazy(() => import('./components/AppsView').then(m => ({ default: m.AppsView })));
const MusicView = lazy(() => import('./components/MusicView').then(m => ({ default: m.MusicView })));
const ChessView = lazy(() => import('./components/ChessView').then(m => ({ default: m.ChessView })));
const MultiplayerArcadeView = lazy(() => import('./components/MultiplayerArcadeView').then(m => ({ default: m.MultiplayerArcadeView })));
const LeaderboardView = lazy(() => import('./components/LeaderboardView').then(m => ({ default: m.LeaderboardView })));
import { GameAuthGate } from './components/GameAuthGate';
import { Heart, Gamepad2, ExternalLink, RotateCcw, Search, Sparkles, Flame, Globe, Bot, X, Shuffle, Lock, LogIn, ShieldAlert, LogOut } from 'lucide-react';

export function isOwenWatermelonOG(game: Game): boolean {
  if (!game) return false;
  const id = (game.id || '').toLowerCase();
  const title = (game.title || '').toLowerCase();
  const tags = Array.isArray(game.tags) ? game.tags.map(t => String(t).toLowerCase()) : [];
  const sec = (game.secondaryCategory || '').toLowerCase();

  if ((sec.includes('opgames44') || sec.includes('owen')) && sec.includes('og')) return true;
  if (tags.some(t => (t.includes('opgames44') || t.includes('owen')) && t.includes('og')) || tags.includes('og')) return true;

  if (id === 'soccer-2026' || id === 'soccer-real') return true;
  if (id.includes('stickman-climb') || title.includes('stickman climb')) return true;
  if (id.includes('people-playground') || id.includes('melon-playground') || title.includes('playground')) return true;
  if (id.includes('getting-over-it') || title.includes('getting over it')) return true;
  if (id === 'watermelon-merge' || title.includes('watermelon')) return true;
  if (id.includes('basket-random') || title.includes('basket random')) return true;
  if (id.startsWith('ovo') || title.startsWith('ovo')) return true;
  if (id.includes('duck-life') || title.includes('duck life') || title.includes('ducklife')) return true;
  if (id.includes('bloons') || id.includes('btd') || title.includes('bloons') || title.includes('balloon')) return true;
  if (id.includes('cut-the-rope') || title.includes('cut the rope')) return true;

  const ogList = [
    'retro-bowl', 'retro-bowl-college', '1v1-lol', 'slope', 'slope-2',
    'cookie-clicker', 'drift-hunters', 'subway-surfers', 'bitlife',
    'crossy-road', 'flappy-bird', 'flappy-melon', 'stickman-hook', 'stick-merge',
    'worlds-hardest-game', 'vex7', 'vex-4', 'smash-karts', 'drive-mad',
    'happywheels', 'happy-wheels', 'basket-bros', 'getaway-shootout',
    'rooftop-snipers', 'snow-rider-3d', 'tunnel-rush'
  ];
  return ogList.some(k => id === k || id.startsWith(k + '-') || id.endsWith('-' + k));
}

export function isTwoPlayerGame(g: Game): boolean {
  if (!g) return false;
  const titleLower = (g.title || '').toLowerCase();
  const descLower = (g.description || '').toLowerCase();
  const mainCatLower = (g.category || '').toLowerCase();
  const secCatLower = (g.secondaryCategory || '').toLowerCase();
  const controlsStr = JSON.stringify(g.controls || []).toLowerCase();

  const twoPlayerKeywords = [
    "2 player", "2-player", "two player", "multiplayer", "co-op", "pvp", "versus", "vs",
    "fireboy", "watergirl", "pong", "tank trouble", "rooftop snipers", "basket random", "soccer random",
    "boxing random", "volley random", "bad ice cream", "getaway shootout", "1v1", "wrestle jump",
    "stickman duel", "house of hazards", "a small world cup", "sawyer", "gun mayhem", "super smash", "basketball stars",
    "basket bros", "football legends", "smash remix", "tag", "connect 4", "chess", "checkers", "air hockey"
  ];

  return (
    mainCatLower.includes('2 player') ||
    mainCatLower.includes('multiplayer') ||
    secCatLower.includes('2 player') ||
    secCatLower.includes('multiplayer') ||
    twoPlayerKeywords.some(k => 
      titleLower.includes(k) || 
      descLower.includes(k) || 
      (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && t.toLowerCase().includes(k)))
    ) ||
    controlsStr.includes('player 2') ||
    controlsStr.includes('p2')
  );
}

export function isSawyerGame(g: Game): boolean {
  if (!g) return false;
  const mainCatLower = (g.category || '').toLowerCase();
  const secCatLower = (g.secondaryCategory || '').toLowerCase();
  const titleLower = (g.title || '').toLowerCase();
  return (
    mainCatLower.includes('sawyer') ||
    secCatLower.includes('sawyer') ||
    (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && t.toLowerCase().includes('sawyer'))) ||
    g.id.includes('sawyer') ||
    titleLower.includes('sawyer') ||
    titleLower.includes('a small world cup')
  );
}

export function isTrendingGame(g: Game): boolean {
  if (!g) return false;
  const plays = g.plays || 0;
  return (
    plays >= 50000 || 
    !!g.featured || 
    (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && t.toLowerCase().includes('trending')))
  );
}

const APP_CATEGORIES = [
  'All',
  'Trending',
  'StrongDog XP',
  '2 Player Games',
  'Sawyer For Sawyer',
  'opgames44 OG’s',
  'Favorites',
  'Potato Classics',
  'Sports',
  'Action',
  'Racing',
  'Cooking Sim',
  'Multiplayer',
  'Arcade',
  'Puzzle',
  'Horror',
  'Retro',
  'Casual'
];

type SpaceType = 'home' | 'games' | 'apps' | 'music' | 'chess' | 'rooms' | 'leaderboard' | 'tools' | 'saved';

export default function App() {
  const {
    games,
    favorites,
    selectedGame,
    setSelectedGame,
    toggleFavorite,
    updateGame,
    recordPlay
  } = useGamesStore();

  const { siteSettings } = useSiteSettingsStore();
  const { 
    themeId, 
    activeTheme, 
    setTheme, 
    customTheme, 
    updateCustomTheme, 
    resetCustomTheme 
  } = useThemeStore();
  const { user, profile, saves, isSignedIn, isAuthReady, isBanned, banRecord, logout } = useAuth();
  const activeMissionUid = user?.uid || profile?.userId || 'guest';
  const [missionsState, setMissionsState] = useState<DailyMissionsState>(() =>
    extractMissionsFromSaves(saves, activeMissionUid)
  );

  useEffect(() => {
    setMissionsState(extractMissionsFromSaves(saves, activeMissionUid));
  }, [saves, activeMissionUid]);

  const recordMissionProgress = useCallback(
    (activity: { kind: 'game' | 'chess' | 'rooms'; game?: Game }) => {
      setMissionsState((prev) => {
        const { nextState, updated } = applyMissionActivity(prev, activity);
        if (updated) {
          void persistMissionsState(activeMissionUid, nextState);
        }
        return nextState;
      });
    },
    [activeMissionUid]
  );

  const handleClaimMission = useCallback(
    (missionId: string) => {
      setMissionsState((prev) => {
        const { nextState, claimed } = claimDailyMissionReward(prev, missionId);
        if (claimed) {
          void persistMissionsState(activeMissionUid, nextState);
        }
        return nextState;
      });
    },
    [activeMissionUid]
  );

  const handleClaimAllClearBonus = useCallback(() => {
    setMissionsState((prev) => {
      const { nextState, claimed } = claimAllClearBonus(prev);
      if (claimed) {
        void persistMissionsState(activeMissionUid, nextState);
      }
      return nextState;
    });
  }, [activeMissionUid]);

  // Root background and theme variables setup
  useEffect(() => {
    try {
      const root = document.documentElement;
      root.style.setProperty('--theme-bg-primary', activeTheme.bgPrimary);
      root.style.setProperty('--theme-bg-secondary', activeTheme.bgSecondary);
      root.style.setProperty('--theme-bg-card', activeTheme.bgCard);
      root.style.setProperty('--theme-bg-header', activeTheme.bgHeader);
      root.style.setProperty('--theme-border', activeTheme.border);
      root.style.setProperty('--theme-border-active', activeTheme.borderActive);
      root.style.setProperty('--theme-accent', activeTheme.accent);
      root.style.setProperty('--theme-accent-hover', activeTheme.accentHover);
      root.style.setProperty('--theme-accent-badge', activeTheme.accentBadge);
      root.style.setProperty('--theme-accent-glow', activeTheme.accentGlow);
      document.body.style.backgroundColor = activeTheme.bgPrimary;
      root.style.backgroundColor = activeTheme.bgPrimary;
    } catch {}
  }, [activeTheme]);

  // Browser Tabs Management
  const [tabs, setTabs] = useState<TabItem[]>([
    { id: 'tab_home', title: 'Home', spaceType: 'home', icon: '🏠' },
    { id: 'tab_games', title: 'Games', spaceType: 'games', icon: '🎮' },
    { id: 'tab_chess', title: 'Chess', spaceType: 'chess', icon: '♟️' },
    { id: 'tab_rooms', title: 'Minigames', spaceType: 'rooms', icon: '🕹️' },
    { id: 'tab_apps', title: 'Apps', spaceType: 'apps', icon: '📱' },
    { id: 'tab_music', title: 'Music', spaceType: 'music', icon: '🎵' }
  ]);
  const [activeTabId, setActiveTabId] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('chessRoom')) return 'tab_chess';
      if (params.get('arcadeRoom')) return 'tab_rooms';
    } catch {}
    return 'tab_home';
  });
  const [splitTabId, setSplitTabId] = useState<string | null>(null);

  // Active space corresponds to active tab's spaceType
  const currentTab = tabs.find(t => t.id === activeTabId) || tabs[0];
  const activeSpace = currentTab?.spaceType || 'home';

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [visibleCount, setVisibleCount] = useState(48);
  const [isThemeModalOpen, setIsThemeModalOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [isCloakerOpen, setIsCloakerOpen] = useState(false);
  const [isChatPinnedOpen, setIsChatPinnedOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('owen_chat_keep_open') === 'true';
    } catch {
      return false;
    }
  });
  const [isChatOpen, setIsChatOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('owen_chat_keep_open') === 'true';
    } catch {
      return false;
    }
  });
  const [musicDock, setMusicDock] = useState<{ side: 'right' | 'left'; topClearancePx: number }>({
    side: 'right',
    topClearancePx: 84
  });
  const [onlineChatCount, setOnlineChatCount] = useState(0);
  const [showWelcomeAnimation, setShowWelcomeAnimation] = useState(false);
  const [pendingAuthGame, setPendingAuthGame] = useState<Game | null>(null);
  const [isGameAuthModalOpen, setIsGameAuthModalOpen] = useState(false);

  const toggleChatPinnedOpen = () => {
    setIsChatPinnedOpen(prev => {
      const next = !prev;
      try {
        localStorage.setItem('owen_chat_keep_open', String(next));
      } catch {}
      return next;
    });
  };

  // Secret Essay / Job Interview Cover Gate (unlock via Details -> Gmail = owenpan2244)
  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => {
    try {
      if (localStorage.getItem('owen_site_explicitly_locked') === 'true') {
        return false;
      }
      return (
        sessionStorage.getItem(PASSCODE_STORAGE_KEY) === 'unlocked' ||
        localStorage.getItem(PASSCODE_STORAGE_KEY) === 'unlocked'
      );
    } catch {
      return false;
    }
  });

  const handleUnlockSite = () => {
    try {
      localStorage.removeItem('owen_site_explicitly_locked');
      sessionStorage.setItem(PASSCODE_STORAGE_KEY, 'unlocked');
    } catch {}
    setIsUnlocked(true);
    setShowWelcomeAnimation(true);
  };

  const handleLockSite = () => {
    try {
      localStorage.setItem('owen_site_explicitly_locked', 'true');
      localStorage.removeItem(PASSCODE_STORAGE_KEY);
      localStorage.removeItem('owen_watermelon_v3_unlocked');
      sessionStorage.removeItem(PASSCODE_STORAGE_KEY);
    } catch {}
    setIsUnlocked(false);
    setShowWelcomeAnimation(false);
  };

  // Sidebar collapse & mobile drawer
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('owen_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebarCollapse = () => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('owen_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  };

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Keyboard shortcut listener: Cmd/Ctrl + K focuses omnibar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const searchInput = document.querySelector('header input[type="text"]') as HTMLInputElement;
        if (searchInput) {
          searchInput.focus();
          searchInput.select();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Global Panic Key Listener (Esc)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isUnlocked) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = (activeEl?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || activeEl?.isContentEditable) {
        return;
      }
      if (isAdminModalOpen) {
        setIsAdminModalOpen(false);
        return;
      }
      if (isInviteModalOpen) {
        setIsInviteModalOpen(false);
        return;
      }
      if (isChatOpen && !isChatPinnedOpen) {
        setIsChatOpen(false);
        return;
      }
      if (!selectedGame && !isThemeModalOpen && !isAccountModalOpen && !isCloakerOpen && !isInviteModalOpen && !isAdminModalOpen) {
        triggerPanic();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isUnlocked, selectedGame, isThemeModalOpen, isAccountModalOpen, isCloakerOpen, isInviteModalOpen, isAdminModalOpen, isChatOpen, isChatPinnedOpen]);

  // Tab Switching & Mutation
  const handleSelectSpace = (space: SpaceType) => {
    // If a tab already matches this space, activate it
    const existing = tabs.find(t => t.spaceType === space);
    if (existing) {
      setActiveTabId(existing.id);
    } else {
      const spaceEmojiMap: Record<SpaceType, string> = {
        home: '🏠',
        games: '🎮',
        apps: '📱',
        music: '🎵',
        chess: '♟️',
        rooms: '🕹️',
        leaderboard: '🏆',
        tools: '🛠️',
        saved: '💾'
      };
      const spaceNameMap: Record<SpaceType, string> = {
        home: 'Home',
        games: 'Games',
        apps: 'Apps',
        music: 'Music',
        chess: 'Chess',
        rooms: 'Minigames',
        leaderboard: 'Leaderboard',
        tools: 'Tab Cloaker',
        saved: 'Cloud Saves'
      };
      const newTabItem: TabItem = {
        id: 'tab_' + Date.now(),
        title: spaceNameMap[space] || space,
        spaceType: space,
        icon: spaceEmojiMap[space] || '📄'
      };
      setTabs(prev => [...prev, newTabItem]);
      setActiveTabId(newTabItem.id);
    }

    if (space !== 'games') {
      setSelectedGame(null);
    }

    if (isSignedIn && (space === 'chess' || space === 'rooms')) {
      recordMissionProgress({ kind: space });
    }
  };

  const handleSelectTab = (tabId: string) => {
    setActiveTabId(tabId);
    const tab = tabs.find(t => t.id === tabId);
    if (tab && tab.spaceType !== 'games') {
      setSelectedGame(null);
    }
  };

  const handleCloseTab = (tabId: string) => {
    if (tabs.length <= 1) return;
    const remaining = tabs.filter(t => t.id !== tabId);
    setTabs(remaining);
    if (splitTabId === tabId) setSplitTabId(null);
    if (activeTabId === tabId) {
      setActiveTabId(remaining[0].id);
    }
  };

  const handleNewTab = () => {
    const newTabItem: TabItem = {
      id: 'tab_' + Date.now(),
      title: 'New Tab',
      spaceType: 'home',
      icon: '🍉'
    };
    setTabs(prev => [...prev, newTabItem]);
    setActiveTabId(newTabItem.id);
    setSelectedGame(null);
  };

  const handleToggleSplit = (targetId?: string) => {
    if (!splitTabId) {
      // Find an alternate tab to split with
      const other = tabs.find(t => t.id !== (targetId || activeTabId));
      if (other) {
        setSplitTabId(other.id);
      }
    } else {
      setSplitTabId(null);
    }
  };

  const handleOmnibarSubmit = (query: string) => {
    const clean = query.trim();
    if (!clean) return;

    setSearchTerm(clean);
    handleSelectSpace('games');
  };

  useEffect(() => {
    if (isSignedIn && pendingAuthGame) {
      const gameToLaunch = pendingAuthGame;
      setPendingAuthGame(null);
      setIsGameAuthModalOpen(false);
      setSelectedGame(gameToLaunch);
      recordPlay(gameToLaunch.id);
      recordMissionProgress({ kind: 'game', game: gameToLaunch });
      handleSelectSpace('games');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [isSignedIn, pendingAuthGame, recordMissionProgress]);

  useEffect(() => {
    if (isAuthReady && !isSignedIn) {
      setSelectedGame(null);
    }
  }, [isAuthReady, isSignedIn, setSelectedGame]);

  const handleSelectGame = (game: Game) => {
    if (!isSignedIn) {
      setPendingAuthGame(game);
      setIsGameAuthModalOpen(true);
      return;
    }
    setSelectedGame(game);
    recordPlay(game.id);
    recordMissionProgress({ kind: 'game', game });
    handleSelectSpace('games');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLaunchMissionTarget = (mission: DailyMissionDef) => {
    if (mission.targetSpace === 'chess' || mission.targetSpace === 'rooms') {
      handleSelectSpace(mission.targetSpace);
      return;
    }
    if (mission.targetCategory) {
      setSelectedCategory(mission.targetCategory);
    }
    setSearchTerm('');
    handleSelectSpace('games');
  };

  // Filtered games
  const filteredGames = useMemo(() => {
    const list = games.filter(g => {
      if (!g) return false;
      const title = (g.title || '').toLowerCase();
      const desc = (g.description || '').toLowerCase();
      const cleanSearch = (searchTerm || '').toLowerCase();

      const matchesSearch = 
        title.includes(cleanSearch) ||
        desc.includes(cleanSearch) ||
        (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && t.toLowerCase().includes(cleanSearch)));

      if (!matchesSearch) return false;

      if (selectedCategory === 'All') return true;
      if (selectedCategory === 'Favorites') return favorites.includes(g.id);

      const catLower = (selectedCategory || '').toLowerCase();
      const secCatLower = (g.secondaryCategory || '').toLowerCase();
      const mainCatLower = (g.category || '').toLowerCase();

      if (catLower === 'trending') return isTrendingGame(g);
      if (catLower.includes('2 player') || catLower === '2 player games') return isTwoPlayerGame(g);
      if (catLower.includes('sawyer')) return isSawyerGame(g);
      if ((catLower.includes('opgames44') || catLower.includes('owen')) && catLower.includes('og')) return isOwenWatermelonOG(g);
      if (catLower === 'strongdog xp') {
        return (
          mainCatLower === 'strongdog xp' ||
          secCatLower === 'strongdog xp' ||
          (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && t.toLowerCase().includes('strongdog')))
        );
      }
      if (catLower === 'potato classics') {
        return (
          secCatLower === 'potato classics' ||
          (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && (t.toLowerCase().includes('potato') || t.toLowerCase().includes('tripplethepotatoes')))) ||
          (typeof g.id === 'string' && g.id.startsWith('potatoes-'))
        );
      }

      if (catLower === 'cooking sim') {
        return (
          secCatLower === 'cooking sim' ||
          (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && (t.toLowerCase().includes('cooking') || t.toLowerCase().includes('papa louie'))))
        );
      }

      return (
        mainCatLower === catLower ||
        secCatLower === catLower ||
        (Array.isArray(g.tags) && g.tags.some(t => typeof t === 'string' && t.toLowerCase() === catLower))
      );
    });

    if (selectedCategory === 'Trending') {
      return [...list].sort((a, b) => (b.plays || 0) - (a.plays || 0));
    }
    return list;
  }, [games, searchTerm, selectedCategory, favorites]);

  const featuredGamesList = useMemo(() => games.filter(g => g.featured).slice(0, 8), [games]);
  const trendingGamesList = useMemo(() => games.filter(isTrendingGame).slice(0, 8), [games]);

  // If site is locked, display the realistic Essay / Job Interview cover without arcade background
  if (!isUnlocked) {
    return <PasscodeGate onUnlock={handleUnlockSite} />;
  }

  // Enforce active Firestore moderation ban live across all features
  if (isBanned) {
    return (
      <div
        className="min-h-screen w-full flex items-center justify-center p-6 text-slate-100"
        style={{ backgroundColor: activeTheme.bgPrimary }}
      >
        <div
          className="w-full max-w-md rounded-3xl border p-8 text-center flex flex-col items-center gap-4 shadow-2xl"
          style={{
            backgroundColor: activeTheme.bgCard,
            borderColor: 'rgba(244, 63, 94, 0.45)'
          }}
        >
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-400">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-black text-white">Account Suspended</h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            This account has been banned from accessing opgames44 games, multiplayer rooms, chat, and voice calls.
          </p>
          {banRecord?.reason && (
            <div className="w-full p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              <span className="font-bold block mb-0.5 text-rose-300">Reason</span>
              <span>{banRecord.reason}</span>
            </div>
          )}
          {user?.uid && (
            <p className="text-[11px] font-mono text-slate-500 break-all">
              Account ID: {user.uid}
            </p>
          )}
          <div className="flex items-center gap-3 mt-2">
            <button
              type="button"
              onClick={handleLockSite}
              className="px-4 py-2.5 rounded-xl border text-xs font-bold text-slate-300 hover:text-white hover:bg-white/5 cursor-pointer"
              style={{ borderColor: activeTheme.border }}
            >
              Return to Essay View
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Render a specific space view
  const renderSpaceContent = (space: SpaceType) => {
    if (space === 'home') {
      return (
        <HomeDashboard
          onNavigateTab={handleSelectSpace}
          onSelectGame={handleSelectGame}
          featuredGames={featuredGamesList}
          trendingGames={trendingGamesList}
          onSearchSubmit={(q) => {
            setSearchTerm(q);
            handleSelectSpace('games');
          }}
          onOpenThemeModal={() => setIsThemeModalOpen(true)}
          activeTheme={activeTheme}
          missionsState={missionsState}
          onClaimMission={handleClaimMission}
          onClaimAllClearBonus={handleClaimAllClearBonus}
          onLaunchMissionTarget={handleLaunchMissionTarget}
        />
      );
    }



    if (space === 'apps') {
      return (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">Loading Apps...</div>}>
          <AppsView activeTheme={activeTheme} />
        </Suspense>
      );
    }

    if (space === 'music') {
      return (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">Loading Music Studio...</div>}>
          <MusicView activeTheme={activeTheme} />
        </Suspense>
      );
    }

    if (space === 'chess') {
      if (!isSignedIn) {
        return (
          <GameAuthGate
            activeTheme={activeTheme}
            spaceLabel="Chess Studio"
            description="Sign in with Google to play Chess against AI bots, local players, or online friends."
          />
        );
      }
      return (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">Loading Chess Studio...</div>}>
          <ChessView activeTheme={activeTheme} />
        </Suspense>
      );
    }

    if (space === 'rooms') {
      if (!isSignedIn) {
        return (
          <GameAuthGate
            activeTheme={activeTheme}
            spaceLabel="72 Minigames Arcade"
            description="Sign in with Google to play all 72 minigames against bots or challenge online friends."
          />
        );
      }
      return (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">Loading Multiplayer Rooms...</div>}>
          <MultiplayerArcadeView activeTheme={activeTheme} />
        </Suspense>
      );
    }

    if (space === 'leaderboard') {
      if (!isSignedIn) {
        return (
          <GameAuthGate
            activeTheme={activeTheme}
            spaceLabel="PvP ELO Leaderboards"
            description="Sign in with Google to view live player rankings, ELO standings, and match history."
          />
        );
      }
      return (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">Loading Leaderboards...</div>}>
          <LeaderboardView activeTheme={activeTheme} />
        </Suspense>
      );
    }



    if (space === 'tools') {
      return (
        <div 
          className="flex-1 p-6 md:p-10 max-w-4xl mx-auto w-full"
          style={{ backgroundColor: activeTheme.bgPrimary }}
        >
          <div 
            className="p-6 md:p-8 rounded-3xl border shadow-2xl flex flex-col gap-6"
            style={{ backgroundColor: activeTheme.bgCard, borderColor: activeTheme.border }}
          >
            <div>
              <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                <span>Tab Cloaker & School Cloak Tools</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Disguise this browser tab to look like Google Classroom, Canvas, or Google Drive.
              </p>
            </div>
            <Suspense fallback={<div className="text-xs text-slate-400">Loading Cloaker...</div>}>
              <TabCloaker />
            </Suspense>
          </div>
        </div>
      );
    }

    if (space === 'saved') {
      return (
        <div 
          className="flex-1 p-6 md:p-10 max-w-4xl mx-auto w-full"
          style={{ backgroundColor: activeTheme.bgPrimary }}
        >
          <div 
            className="p-6 md:p-8 rounded-3xl border shadow-2xl flex flex-col gap-6"
            style={{ backgroundColor: activeTheme.bgCard, borderColor: activeTheme.border }}
          >
            <div>
              <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                <span>Universal Cross-Device Cloud Saves</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Your game saves automatically sync across school Chromebooks, iPads, and home PCs.
              </p>
            </div>
            <div 
              className="p-4 rounded-2xl border flex items-center justify-between"
              style={{
                backgroundColor: activeTheme.accentBadge,
                borderColor: activeTheme.borderActive
              }}
            >
              <div>
                <span className="text-sm font-bold text-white">Save Engine Status: Online</span>
                <p className="text-xs text-slate-400">Captures LocalStorage, SessionStorage, EmulatorJS RAM states, and IndexedDB snapshots.</p>
              </div>
              <button
                onClick={() => handleSelectSpace('games')}
                className="px-4 py-2 rounded-xl text-black font-extrabold text-xs cursor-pointer shadow-md"
                style={{ backgroundColor: activeTheme.accent }}
              >
                Go to Games
              </button>
            </div>
          </div>
        </div>
      );
    }

    // Default to Games catalog
    return (
      <div 
        className="flex-1 flex flex-col min-h-screen text-slate-100 p-4 md:p-6 lg:p-8"
        style={{ backgroundColor: activeTheme.bgPrimary }}
      >
        {selectedGame && isSignedIn ? (
          <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">Loading Game Player...</div>}>
            <GamePlayer
              game={selectedGame}
              onBack={() => setSelectedGame(null)}
              onToggleFavorite={toggleFavorite}
              isFavorite={favorites.includes(selectedGame.id)}
              onUpdateGame={updateGame}
              allGames={games}
              onSelectGame={handleSelectGame}
              activeTheme={activeTheme}
              onOpenMusicSpace={() => handleSelectSpace('music')}
            />
          </Suspense>
        ) : selectedGame && !isSignedIn ? (
          <GameAuthGate
            activeTheme={activeTheme}
            pendingGameTitle={selectedGame.title}
          />
        ) : (
          <div className="max-w-7xl mx-auto w-full flex flex-col gap-8">
            {!isSignedIn && (
              <div
                className="p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg"
                style={{
                  backgroundColor: activeTheme.bgCard,
                  borderColor: activeTheme.borderActive
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center border shrink-0"
                    style={{
                      backgroundColor: activeTheme.accentBadge,
                      borderColor: activeTheme.borderActive,
                      color: activeTheme.accent
                    }}
                  >
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-extrabold text-white">
                      {isAuthReady ? 'Sign in required to play games' : 'Checking your sign-in session...'}
                    </h2>
                    <p className="text-xs text-slate-400">
                      {isAuthReady
                        ? 'Sign in with Google before launching games. You will stay signed in automatically across updates.'
                        : 'Restoring your saved Google account automatically.'}
                    </p>
                  </div>
                </div>
                {isAuthReady && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingAuthGame(null);
                      setIsGameAuthModalOpen(true);
                    }}
                    className="px-4 py-2.5 rounded-xl font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition-transform hover:scale-105 shrink-0"
                    style={{
                      backgroundColor: activeTheme.accent,
                      color: activeTheme.accentText || '#000000'
                    }}
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Sign in with Google</span>
                  </button>
                )}
              </div>
            )}

            {/* Header Title & Search */}
            <div className="flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="flex flex-col gap-1 w-full md:w-auto">
                <h1 className="text-2xl md:text-3xl font-extrabold text-white flex items-center gap-2">
                  <Gamepad2 className="w-7 h-7" style={{ color: activeTheme.accent }} />
                  <span>Unblocked Games Catalog</span>
                  <span 
                    className="text-xs font-mono px-2.5 py-1 rounded-full border ml-2"
                    style={{
                      backgroundColor: activeTheme.accentBadge,
                      borderColor: activeTheme.borderActive,
                      color: activeTheme.accent
                    }}
                  >
                    {filteredGames.length} Available
                  </span>
                </h1>
                <p className="text-xs text-slate-400">
                  Click any game card to launch with 1-Click Quick Save, full screen, and mirror fallbacks.
                </p>
              </div>

              {/* Game Search Bar & Random Game Button */}
              <div className="flex items-center gap-2 w-full md:w-auto">
                <button
                  onClick={() => {
                    if (!games || games.length === 0) return;
                    const pick = games[Math.floor(Math.random() * games.length)];
                    handleSelectGame(pick);
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition-all cursor-pointer border shadow-md hover:scale-105 active:scale-95 shrink-0"
                  style={{
                    backgroundColor: activeTheme.bgCard,
                    borderColor: activeTheme.accent,
                    color: activeTheme.accent
                  }}
                  title="Pick and play a random game"
                >
                  <Shuffle className="w-4 h-4" />
                  <span className="hidden sm:inline">Random Game</span>
                </button>

                <div className="relative w-full md:w-80">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Filter games by title or tag..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-2xl border text-xs text-white placeholder-slate-500 focus:outline-none shadow-md"
                    style={{
                      backgroundColor: activeTheme.bgCard,
                      borderColor: activeTheme.border
                    }}
                  />
                  {searchTerm && (
                    <button
                      onClick={() => setSearchTerm('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Category Pills Carousel */}
            <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
              {APP_CATEGORIES.map(cat => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all cursor-pointer ${
                    selectedCategory === cat
                      ? 'text-black shadow-lg font-extrabold'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                  style={{
                    backgroundColor: selectedCategory === cat ? activeTheme.accent : activeTheme.bgCard,
                    borderColor: selectedCategory === cat ? activeTheme.accent : activeTheme.border
                  }}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Games Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 md:gap-5">
              {filteredGames.slice(0, visibleCount).map((game, index) => (
                <GameCard
                  key={game.id}
                  game={game}
                  onPlay={handleSelectGame}
                  onToggleFavorite={toggleFavorite}
                  isFavorite={favorites.includes(game.id)}
                  activeTheme={activeTheme}
                  priority={index < 24}
                  requiresAuth={!isSignedIn}
                />
              ))}
            </div>

            {/* Load More Button */}
            {visibleCount < filteredGames.length && (
              <div className="flex justify-center py-6">
                <button
                  onClick={() => setVisibleCount(c => c + 48)}
                  className="px-6 py-2.5 rounded-2xl border text-xs font-bold text-white transition-all cursor-pointer shadow-lg hover:scale-105"
                  style={{
                    backgroundColor: activeTheme.bgCard,
                    borderColor: activeTheme.border
                  }}
                >
                  Load More Games ({filteredGames.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const splitTab = tabs.find(t => t.id === splitTabId);

  return (
    <CallProvider>
      <NotificationProvider
        activeSpace={activeSpace}
        onNavigateSpace={handleSelectSpace}
        onOpenChat={() => setIsChatOpen(true)}
      >
        <div 
          className="h-screen w-screen text-slate-100 flex overflow-hidden font-sans select-none"
          style={{ backgroundColor: activeTheme.bgPrimary }}
        >
      {/* Background Starfield */}
      <StarfieldBackground
        speedMultiplier={siteSettings.starSpeed}
        densityMultiplier={siteSettings.starDensity}
        shootingStarsEnabled={siteSettings.shootingStarsEnabled}
        starColors={activeTheme.starColors}
      />

      {/* Welcome Animation on First Unlock */}
      {showWelcomeAnimation && (
        <Suspense fallback={null}>
          <WelcomeAnimation
            activeTheme={activeTheme}
            onComplete={() => setShowWelcomeAnimation(false)}
          />
        </Suspense>
      )}

      {/* opgames44 Left Sidebar */}
      <Sidebar
        activeSpace={activeSpace}
        onSelectSpace={handleSelectSpace}
        tabs={tabs}
        activeTabId={activeTabId}
        onSelectTab={handleSelectTab}
        onCloseTab={handleCloseTab}
        onNewTab={handleNewTab}
        splitTabId={splitTabId}
        onToggleSplitTab={handleToggleSplit}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapse}
        onOpenAccountModal={() => setIsAccountModalOpen(true)}
        onOpenThemeModal={() => setIsThemeModalOpen(true)}
        onOpenInviteModal={() => setIsInviteModalOpen(true)}
        onOpenAdminModal={() => setIsAdminModalOpen(true)}
        onLockSite={handleLockSite}
        activeTheme={activeTheme}
        totalGames={games.length}
      />

      {/* Main Browser Viewport */}
      <div 
        className="flex-1 flex flex-col h-screen overflow-hidden backdrop-blur-md"
        style={{ backgroundColor: activeTheme.bgPrimary }}
      >
        {/* Top Omnibar Header */}
        <Header
          onBack={() => {
            if (selectedGame) setSelectedGame(null);
            else handleSelectSpace('home');
          }}
          onForward={() => {}}
          onReload={() => window.location.reload()}
          onHome={() => {
            setSelectedGame(null);
            handleSelectSpace('home');
          }}
          onOpenMusic={() => handleSelectSpace('music')}
          omnibarValue={searchTerm}
          onOmnibarSubmit={handleOmnibarSubmit}
          onToggleSplit={() => handleToggleSplit()}
          isSplitActive={Boolean(splitTabId)}
          onOpenCloakerModal={() => setIsCloakerOpen(true)}
          onOpenAccountModal={() => setIsAccountModalOpen(true)}
          onOpenThemeModal={() => setIsThemeModalOpen(true)}
          onOpenInviteModal={() => setIsInviteModalOpen(true)}
          onOpenAdminModal={() => setIsAdminModalOpen(true)}
          onLockSite={handleLockSite}
          onToggleChatBox={() => setIsChatOpen(prev => !prev)}
          isChatOpen={isChatOpen}
          onlineChatCount={onlineChatCount}
          onToggleMobileSidebar={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
          activeTheme={activeTheme}
          siteSettings={siteSettings}
        />

        {/* Content Area with Split Screen Support */}
        <main className="flex-1 overflow-y-auto relative flex">
          {/* Primary Active Tab View */}
          <div className={`flex-1 flex flex-col ${splitTabId ? 'w-1/2 border-r' : 'w-full'}`} style={{ borderColor: activeTheme.border }}>
            {renderSpaceContent(activeSpace)}
          </div>

          {/* Secondary Split Screen Tab View */}
          {splitTabId && splitTab && (
            <div 
              className="w-1/2 flex flex-col relative border-l"
              style={{ backgroundColor: activeTheme.bgSecondary, borderColor: activeTheme.border }}
            >
              <div 
                className="h-8 px-3 flex items-center justify-between border-b text-xs text-slate-300"
                style={{ backgroundColor: activeTheme.bgHeader, borderColor: activeTheme.border }}
              >
                <span className="font-bold flex items-center gap-1.5">
                  <span>{splitTab.icon || '📄'}</span>
                  <span>{splitTab.title}</span>
                </span>
                <button
                  onClick={() => setSplitTabId(null)}
                  className="p-1 hover:text-white text-slate-500"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">
                {renderSpaceContent(splitTab.spaceType)}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Account & Profile Modal */}
      {isAccountModalOpen && (
        <Suspense fallback={null}>
          <UserAccountModal
            isOpen={isAccountModalOpen}
            onClose={() => setIsAccountModalOpen(false)}
            allGames={games}
            onSelectGame={handleSelectGame}
            theme={activeTheme}
          />
        </Suspense>
      )}

      {/* Theme Studio Modal */}
      {isThemeModalOpen && (
        <Suspense fallback={null}>
          <ThemeModal
            isOpen={isThemeModalOpen}
            onClose={() => setIsThemeModalOpen(false)}
            activeThemeId={themeId}
            onSelectTheme={setTheme}
            customTheme={customTheme}
            onUpdateCustomTheme={updateCustomTheme}
            onResetCustomTheme={resetCustomTheme}
          />
        </Suspense>
      )}

      {/* Tab Cloaker Dialog Modal */}
      {isCloakerOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#080f1d] border border-white/10 p-6 rounded-3xl shadow-2xl relative">
            <button
              onClick={() => setIsCloakerOpen(false)}
              className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-bold text-white mb-2">School Tab Cloaker</h2>
            <p className="text-xs text-slate-400 mb-6">Change tab title and favicon to look like school software.</p>
            <Suspense fallback={<div className="text-xs text-slate-400">Loading Cloaker...</div>}>
              <TabCloaker />
            </Suspense>
          </div>
        </div>
      )}

      {/* Persistent Background Floating Music Player (Available across all games and tabs) */}
      <FloatingMusicPlayer
        activeTheme={activeTheme}
        activeSpace={activeSpace}
        isGameActive={Boolean(selectedGame)}
        onOpenMusicSpace={() => handleSelectSpace('music')}
        onDockChange={setMusicDock}
      />

      {/* Persistent Firebase Friends & Chatbox (Docked cleanly above Background Music widget) */}
      <ChatBoxWidget
        isOpen={isChatOpen}
        onToggle={() => setIsChatOpen(prev => !prev)}
        onClose={() => setIsChatOpen(false)}
        activeTheme={activeTheme}
        onOnlineCountChange={setOnlineChatCount}
        musicDock={musicDock}
        isPinnedOpen={isChatPinnedOpen}
        onTogglePinOpen={toggleChatPinnedOpen}
      />

      {/* Global Real-Time Notifications (Texts, Turns, & Game Invites) */}
      <NotificationToasts activeTheme={activeTheme} />

      {/* Global Peer-to-Peer WebRTC Voice & Video Call Overlay */}
      <CallOverlay activeTheme={activeTheme} />

      {/* Global Game Invites Modal */}
      <InviteModal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        activeTheme={activeTheme}
        onOpenAccountModal={() => setIsAccountModalOpen(true)}
      />

      {/* Admin Moderation Console Modal */}
      {isAdminModalOpen && (
        <AdminPanelModal
          isOpen={isAdminModalOpen}
          onClose={() => setIsAdminModalOpen(false)}
          activeTheme={activeTheme}
        />
      )}

      {/* Sign-In Required Modal when trying to play a game while signed out */}
      {!isSignedIn && isGameAuthModalOpen && (
        <GameAuthGate
          isModal
          onCloseModal={() => {
            setIsGameAuthModalOpen(false);
            setPendingAuthGame(null);
          }}
          pendingGameTitle={pendingAuthGame?.title}
          activeTheme={activeTheme}
        />
      )}
        </div>
      </NotificationProvider>
    </CallProvider>
  );
}
