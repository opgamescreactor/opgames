import React, { useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Coins,
  Flame,
  Gift,
  Play,
  Sparkles,
  Target
} from 'lucide-react';
import { ThemeConfig } from '../services/themeStore';
import {
  ALL_MISSION_BADGES,
  DailyMissionDef,
  DailyMissionsState,
  getTodaysMissions
} from '../services/missionsService';

interface DailyMissionsProps {
  missionsState: DailyMissionsState;
  onClaimMission: (missionId: string) => void;
  onClaimAllClearBonus: () => void;
  onLaunchMissionTarget: (mission: DailyMissionDef) => void;
  activeTheme?: ThemeConfig;
}

export const DailyMissions: React.FC<DailyMissionsProps> = ({
  missionsState,
  onClaimMission,
  onClaimAllClearBonus,
  onLaunchMissionTarget,
  activeTheme
}) => {
  const [viewMode, setViewMode] = useState<'missions' | 'badges'>('missions');

  const accent = activeTheme?.accent || '#10b981';
  const accentText = activeTheme?.accentText || '#000000';
  const cardBg = activeTheme?.bgCard || '#080f1d';
  const secondaryBg = activeTheme?.bgSecondary || 'rgba(15, 23, 42, 0.7)';
  const border = activeTheme?.border || 'rgba(255, 255, 255, 0.1)';
  const borderActive = activeTheme?.borderActive || accent;
  const accentBadge = activeTheme?.accentBadge || 'rgba(16, 185, 129, 0.15)';

  const todaysMissions = useMemo(
    () => getTodaysMissions(missionsState.dateKey),
    [missionsState.dateKey]
  );

  const claimedCount = todaysMissions.filter((m) =>
    missionsState.claimedMissionIds.includes(m.id)
  ).length;
  const allMissionsClaimed = claimedCount === todaysMissions.length;
  const readyToClaimCount = todaysMissions.filter((m) => {
    const count = missionsState.progress[m.id]?.count || 0;
    return count >= m.target && !missionsState.claimedMissionIds.includes(m.id);
  }).length;

  return (
    <section
      className="rounded-3xl border p-5 sm:p-6 shadow-xl flex flex-col gap-5"
      style={{
        backgroundColor: cardBg,
        borderColor: border
      }}
    >
      {/* Header Row: Title, Currency, Streak, Badges Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div
            className="w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0"
            style={{
              backgroundColor: accentBadge,
              borderColor: borderActive,
              color: accent
            }}
          >
            <Target className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-white">
                Daily Missions
              </h2>
              <span className="text-[11px] font-mono text-slate-400">
                {claimedCount}/{todaysMissions.length} claimed today
              </span>
              {readyToClaimCount > 0 && (
                <span
                  className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-md border"
                  style={{
                    backgroundColor: accentBadge,
                    borderColor: borderActive,
                    color: accent
                  }}
                >
                  {readyToClaimCount} ready
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Play specific game genres and multiplayer modes to earn Melon Coins and collectible badges.
            </p>
          </div>
        </div>

        {/* Wallet, Streak & View Switcher */}
        <div className="flex items-center flex-wrap gap-2">
          <div
            className="px-3 py-1.5 rounded-xl border flex items-center gap-1.5 text-xs font-extrabold text-amber-300"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              borderColor: 'rgba(245, 158, 11, 0.3)'
            }}
            title="Melon Coins earned from Daily Missions"
          >
            <Coins className="w-3.5 h-3.5 text-amber-400" />
            <span className="font-mono">{missionsState.coins}</span>
            <span className="text-[10px] font-semibold text-amber-200/80">Coins</span>
          </div>

          <div
            className="px-3 py-1.5 rounded-xl border flex items-center gap-1.5 text-xs font-extrabold text-orange-300"
            style={{
              backgroundColor: 'rgba(249, 115, 22, 0.12)',
              borderColor: 'rgba(249, 115, 22, 0.3)'
            }}
            title="Consecutive days clearing all 4 Daily Missions"
          >
            <Flame className="w-3.5 h-3.5 text-orange-400" />
            <span className="font-mono">{missionsState.streakDays}d</span>
            <span className="text-[10px] font-semibold text-orange-200/80">Streak</span>
          </div>

          <div
            className="p-1 rounded-xl border flex items-center gap-1"
            style={{ backgroundColor: secondaryBg, borderColor: border }}
          >
            <button
              type="button"
              onClick={() => setViewMode('missions')}
              className="px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors"
              style={{
                backgroundColor: viewMode === 'missions' ? accent : 'transparent',
                color: viewMode === 'missions' ? accentText : '#cbd5e1'
              }}
            >
              Missions
            </button>
            <button
              type="button"
              onClick={() => setViewMode('badges')}
              className="px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors flex items-center gap-1"
              style={{
                backgroundColor: viewMode === 'badges' ? accent : 'transparent',
                color: viewMode === 'badges' ? accentText : '#cbd5e1'
              }}
            >
              <Award className="w-3.5 h-3.5" />
              <span>
                Badges ({missionsState.badges.length}/{ALL_MISSION_BADGES.length})
              </span>
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'missions' ? (
        <>
          {/* 4 Daily Mission Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {todaysMissions.map((mission) => {
              const count = Math.min(mission.target, missionsState.progress[mission.id]?.count || 0);
              const isCompleted = count >= mission.target;
              const isClaimed = missionsState.claimedMissionIds.includes(mission.id);
              const pct = Math.round((count / mission.target) * 100);
              const badge = ALL_MISSION_BADGES.find((b) => b.id === mission.badgeId);

              return (
                <div
                  key={mission.id}
                  className="p-4 rounded-2xl border flex flex-col justify-between gap-3 transition-colors"
                  style={{
                    backgroundColor: secondaryBg,
                    borderColor: isClaimed
                      ? 'rgba(16, 185, 129, 0.35)'
                      : isCompleted
                      ? borderActive
                      : border
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-base shrink-0">{badge?.emoji || '🎯'}</span>
                        <h3 className="text-sm font-extrabold text-white truncate">
                          {mission.title}
                        </h3>
                      </div>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                        {mission.description}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-amber-300">
                        <Coins className="w-3.5 h-3.5 text-amber-400" />
                        +{mission.rewardCoins}
                      </span>
                      {badge && (
                        <div className="text-[10px] text-slate-400 mt-0.5 truncate max-w-[110px]">
                          + {badge.name}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Progress & Action */}
                  <div className="flex items-center gap-3 pt-1">
                    <div className="flex-1 flex flex-col gap-1">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-slate-400">Progress</span>
                        <span className={isCompleted ? 'text-emerald-300 font-bold' : 'text-slate-300'}>
                          {count}/{mission.target}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: isClaimed ? '#10b981' : accent
                          }}
                        />
                      </div>
                    </div>

                    {isClaimed ? (
                      <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs font-extrabold flex items-center gap-1.5 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Claimed</span>
                      </div>
                    ) : isCompleted ? (
                      <button
                        type="button"
                        onClick={() => onClaimMission(mission.id)}
                        className="px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer shadow-lg transition-transform hover:scale-105 flex items-center gap-1.5 shrink-0"
                        style={{
                          backgroundColor: accent,
                          color: accentText
                        }}
                      >
                        <Gift className="w-3.5 h-3.5" />
                        <span>Claim</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onLaunchMissionTarget(mission)}
                        className="px-3 py-2 rounded-xl border bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-200 cursor-pointer flex items-center gap-1.5 shrink-0 transition-colors"
                        style={{ borderColor: border }}
                      >
                        <Play className="w-3 h-3" />
                        <span>Play</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* All-Clear Daily Bonus Bar */}
          <div
            className="p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            style={{
              backgroundColor: accentBadge,
              borderColor: allMissionsClaimed ? borderActive : border
            }}
          >
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-4 h-4 shrink-0" style={{ color: accent }} />
              <div className="text-xs">
                <span className="font-extrabold text-white">Daily All-Clear Bonus: </span>
                <span className="text-slate-300">
                  Claim all 4 missions today for +100 Melon Coins &amp; the Mission Finisher badge.
                </span>
              </div>
            </div>

            {missionsState.bonusClaimed ? (
              <span className="px-3 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold shrink-0 self-start sm:self-auto">
                Bonus Claimed
              </span>
            ) : allMissionsClaimed ? (
              <button
                type="button"
                onClick={onClaimAllClearBonus}
                className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer shadow-md hover:scale-105 transition-transform shrink-0 self-start sm:self-auto"
                style={{
                  backgroundColor: accent,
                  color: accentText
                }}
              >
                Claim +100 Bonus
              </button>
            ) : (
              <span className="text-[11px] font-mono text-slate-400 shrink-0">
                {todaysMissions.length - claimedCount} remaining
              </span>
            )}
          </div>
        </>
      ) : (
        /* Collectible Badges Showcase */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {ALL_MISSION_BADGES.map((badge) => {
            const unlocked = missionsState.badges.includes(badge.id);
            return (
              <div
                key={badge.id}
                className={`p-3.5 rounded-2xl border flex items-start gap-3 transition-all ${
                  unlocked ? '' : 'opacity-55'
                }`}
                style={{
                  backgroundColor: secondaryBg,
                  borderColor: unlocked ? borderActive : border
                }}
              >
                <div
                  className="w-10 h-10 rounded-xl border flex items-center justify-center text-xl shrink-0"
                  style={{
                    backgroundColor: unlocked ? accentBadge : 'rgba(255,255,255,0.03)',
                    borderColor: unlocked ? borderActive : border
                  }}
                >
                  {badge.emoji}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-extrabold text-white truncate">
                      {badge.name}
                    </span>
                    {unlocked && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                    {badge.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
