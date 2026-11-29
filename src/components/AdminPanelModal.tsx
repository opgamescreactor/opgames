import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  X
} from 'lucide-react';
import { ThemeConfig } from '../services/themeStore';
import { useAuth } from '../context/AuthContext';
import { AVATAR_PRESETS } from '../services/cloudSaveService';
import {
  ADMIN_EMAIL,
  AdminPlayerEntry,
  banPlayer,
  getAdminSessionUnlocked,
  setAdminSessionUnlocked,
  subscribeAdminRoster,
  unbanPlayer,
  verifyAdminPassword
} from '../services/adminService';

interface AdminPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTheme: ThemeConfig;
}

type RosterFilter = 'all' | 'banned' | 'active';

export const AdminPanelModal: React.FC<AdminPanelModalProps> = ({
  isOpen,
  onClose,
  activeTheme
}) => {
  const { user, isAdminAccount, loginGoogle } = useAuth();
  const [isPassVerified, setIsPassVerified] = useState<boolean>(() => getAdminSessionUnlocked());
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);

  const [players, setPlayers] = useState<AdminPlayerEntry[]>([]);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterTab, setFilterTab] = useState<RosterFilter>('all');

  const [banningUid, setBanningUid] = useState<string | null>(null);
  const [banReasonInput, setBanReasonInput] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [manualUid, setManualUid] = useState('');
  const [manualReason, setManualReason] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  useEffect(() => {
    if (!isOpen || !isPassVerified || !isAdminAccount) {
      setPlayers([]);
      return;
    }

    setRosterError(null);
    const unsub = subscribeAdminRoster(
      (rows) => setPlayers(rows),
      (err) => setRosterError(err.message || 'Could not load player directory.')
    );
    return () => unsub();
  }, [isOpen, isPassVerified, isAdminAccount, user?.uid]);

  const bannedCount = useMemo(() => players.filter((p) => p.isBanned).length, [players]);
  const activeCount = useMemo(() => players.filter((p) => !p.isBanned).length, [players]);

  const filteredPlayers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return players.filter((p) => {
      if (filterTab === 'banned' && !p.isBanned) return false;
      if (filterTab === 'active' && p.isBanned) return false;
      if (!q) return true;
      return (
        p.displayName.toLowerCase().includes(q) ||
        p.userId.toLowerCase().includes(q) ||
        (p.friendCode || '').toLowerCase().includes(q)
      );
    });
  }, [players, filterTab, searchTerm]);

  if (!isOpen) return null;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    setVerifying(true);
    try {
      const ok = await verifyAdminPassword(passwordInput);
      if (!ok) {
        setPassError('Incorrect admin password.');
        return;
      }
      setAdminSessionUnlocked(true);
      setIsPassVerified(true);
      setPasswordInput('');
    } finally {
      setVerifying(false);
    }
  };

  const handleLockAdmin = () => {
    setAdminSessionUnlocked(false);
    setIsPassVerified(false);
    setPasswordInput('');
    setPassError(null);
    setActionFeedback(null);
  };

  const handleConfirmBan = async (player: Pick<AdminPlayerEntry, 'userId' | 'displayName' | 'avatarId'>, reason: string) => {
    setBusyUid(player.userId);
    setActionFeedback(null);
    try {
      await banPlayer({
        targetUid: player.userId,
        displayName: player.displayName,
        avatarId: player.avatarId,
        reason
      });
      setBanningUid(null);
      setBanReasonInput('');
      setActionFeedback({
        type: 'ok',
        text: `${player.displayName} has been banned.`
      });
    } catch (err) {
      setActionFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to ban player.'
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleUnban = async (player: AdminPlayerEntry) => {
    setBusyUid(player.userId);
    setActionFeedback(null);
    try {
      await unbanPlayer({
        targetUid: player.userId,
        displayName: player.displayName,
        avatarId: player.avatarId
      });
      setActionFeedback({
        type: 'ok',
        text: `${player.displayName} has been unbanned.`
      });
    } catch (err) {
      setActionFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to unban player.'
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleManualBanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = manualUid.trim();
    if (!uid) return;
    setBusyUid(uid);
    setActionFeedback(null);
    try {
      await banPlayer({
        targetUid: uid,
        reason: manualReason.trim() || undefined
      });
      setManualUid('');
      setManualReason('');
      setActionFeedback({
        type: 'ok',
        text: `User ${uid} has been banned.`
      });
    } catch (err) {
      setActionFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to ban User ID.'
      });
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-3xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: activeTheme.bgCard || '#080f1d',
          borderColor: activeTheme.borderActive || activeTheme.border
        }}
      >
        {/* Modal Header */}
        <div
          className="px-6 py-4 border-b flex items-center justify-between gap-3 shrink-0"
          style={{
            backgroundColor: activeTheme.bgHeader || '#040a14',
            borderColor: activeTheme.border
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl border flex items-center justify-center shrink-0"
              style={{
                backgroundColor: activeTheme.accentBadge,
                borderColor: activeTheme.borderActive,
                color: activeTheme.accent
              }}
            >
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-white">
                Admin Moderation Console
              </h2>
              <p className="text-xs text-slate-400">
                Ban and unban players across opgames44 rooms, chat, invites, and leaderboards
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isPassVerified && (
              <button
                type="button"
                onClick={handleLockAdmin}
                className="px-3 py-1.5 rounded-xl border text-xs font-bold text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer flex items-center gap-1.5"
                style={{ borderColor: activeTheme.border }}
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Lock</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Close Admin Panel"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 flex flex-col gap-5">
          {!isPassVerified ? (
            <form
              onSubmit={handlePasswordSubmit}
              className="max-w-md w-full mx-auto my-6 p-6 rounded-2xl border flex flex-col gap-4"
              style={{
                backgroundColor: activeTheme.bgSecondary,
                borderColor: activeTheme.border
              }}
            >
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5" style={{ color: activeTheme.accent }} />
                <h3 className="text-sm font-extrabold text-white">Enter Admin Password</h3>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Enter your administrator password to unlock player ban and unban controls.
              </p>

              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    if (passError) setPassError(null);
                  }}
                  placeholder="Admin password..."
                  autoFocus
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border text-sm text-white placeholder-slate-500 font-mono focus:outline-none"
                  style={{
                    backgroundColor: activeTheme.bgPrimary,
                    borderColor: passError ? '#f43f5e' : activeTheme.borderActive
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {passError && (
                <p className="text-xs font-semibold text-rose-400">{passError}</p>
              )}

              <button
                type="submit"
                disabled={verifying || !passwordInput.trim()}
                className="w-full py-2.5 rounded-xl font-extrabold text-xs cursor-pointer transition-transform hover:scale-[1.01] disabled:opacity-50"
                style={{
                  backgroundColor: activeTheme.accent,
                  color: activeTheme.accentText || '#000000'
                }}
              >
                {verifying ? 'Verifying...' : 'Unlock Admin Panel'}
              </button>
            </form>
          ) : !isAdminAccount ? (
            <div
              className="p-6 rounded-2xl border flex flex-col items-center text-center gap-4 my-4"
              style={{
                backgroundColor: activeTheme.bgSecondary,
                borderColor: activeTheme.borderActive
              }}
            >
              <ShieldAlert className="w-10 h-10 text-amber-400" />
              <div className="max-w-md">
                <h3 className="text-sm font-extrabold text-white">
                  Admin Google Sign-In Required
                </h3>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                  Password verified. To prevent unauthorized accounts from issuing live bans, Firestore moderation writes require signing in with{' '}
                  <span className="font-mono text-white">{ADMIN_EMAIL}</span>.
                </p>
                {user?.email && (
                  <p className="text-[11px] font-mono text-slate-400 mt-2">
                    Currently signed in as: {user.email}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={() => {
                  setAuthBusy(true);
                  void loginGoogle()
                    .catch(() => {})
                    .finally(() => setAuthBusy(false));
                }}
                className="px-4 py-2.5 rounded-xl font-extrabold text-xs flex items-center gap-2 cursor-pointer transition-transform hover:scale-105 disabled:opacity-60"
                style={{
                  backgroundColor: activeTheme.accent,
                  color: activeTheme.accentText || '#000000'
                }}
              >
                <LogIn className="w-4 h-4" />
                <span>{authBusy ? 'Signing In...' : 'Sign in with Admin Google Account'}</span>
              </button>
            </div>
          ) : (
            <>
              {/* Feedback Banner */}
              {actionFeedback && (
                <div
                  className={`px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                    actionFeedback.type === 'ok'
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                  }`}
                >
                  {actionFeedback.type === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                  )}
                  <span>{actionFeedback.text}</span>
                </div>
              )}

              {rosterError && (
                <div className="px-4 py-2.5 rounded-xl border bg-rose-500/15 border-rose-500/35 text-rose-300 text-xs font-semibold">
                  {rosterError}
                </div>
              )}

              {/* Direct UID Ban Form */}
              <form
                onSubmit={handleManualBanSubmit}
                className="p-4 rounded-2xl border flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center"
                style={{
                  backgroundColor: activeTheme.bgSecondary,
                  borderColor: activeTheme.border
                }}
              >
                <input
                  type="text"
                  value={manualUid}
                  onChange={(e) => setManualUid(e.target.value)}
                  placeholder="Ban directly by User ID (UID)..."
                  className="flex-1 px-3 py-2 rounded-xl border text-xs text-white placeholder-slate-500 font-mono focus:outline-none"
                  style={{
                    backgroundColor: activeTheme.bgPrimary,
                    borderColor: activeTheme.border
                  }}
                />
                <input
                  type="text"
                  value={manualReason}
                  onChange={(e) => setManualReason(e.target.value)}
                  placeholder="Reason (optional)..."
                  className="sm:w-52 px-3 py-2 rounded-xl border text-xs text-white placeholder-slate-500 focus:outline-none"
                  style={{
                    backgroundColor: activeTheme.bgPrimary,
                    borderColor: activeTheme.border
                  }}
                />
                <button
                  type="submit"
                  disabled={!manualUid.trim() || busyUid === manualUid.trim()}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5 shrink-0"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Ban UID</span>
                </button>
              </form>

              {/* Filter Tabs & Search */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `All (${players.length})` },
                      { id: 'banned', label: `Banned (${bannedCount})` },
                      { id: 'active', label: `Active (${activeCount})` }
                    ] as const
                  ).map((tab) => {
                    const isTabActive = filterTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilterTab(tab.id)}
                        className="px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors"
                        style={{
                          backgroundColor: isTabActive ? activeTheme.accent : activeTheme.bgSecondary,
                          borderColor: isTabActive ? activeTheme.accent : activeTheme.border,
                          color: isTabActive ? activeTheme.accentText || '#000000' : '#cbd5e1'
                        }}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative flex-1 sm:max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search name, code, or UID..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border text-xs text-white placeholder-slate-500 focus:outline-none"
                    style={{
                      backgroundColor: activeTheme.bgPrimary,
                      borderColor: activeTheme.border
                    }}
                  />
                </div>
              </div>

              {/* Player Roster List */}
              <div className="flex flex-col gap-2.5">
                {filteredPlayers.length === 0 ? (
                  <div
                    className="p-8 rounded-2xl border text-center text-xs text-slate-400"
                    style={{
                      backgroundColor: activeTheme.bgSecondary,
                      borderColor: activeTheme.border
                    }}
                  >
                    No matching players found.
                  </div>
                ) : (
                  filteredPlayers.map((player) => {
                    const avatar =
                      AVATAR_PRESETS.find((a) => a.id === player.avatarId) || AVATAR_PRESETS[0];
                    const isRowBusy = busyUid === player.userId;
                    const isPreparingBan = banningUid === player.userId;

                    return (
                      <div
                        key={player.userId}
                        className="p-3.5 rounded-2xl border flex flex-col gap-3"
                        style={{
                          backgroundColor: activeTheme.bgSecondary,
                          borderColor: player.isBanned
                            ? 'rgba(244, 63, 94, 0.45)'
                            : activeTheme.border
                        }}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className="w-10 h-10 rounded-xl border flex items-center justify-center text-lg shrink-0 relative"
                              style={{
                                backgroundColor: activeTheme.accentBadge,
                                borderColor: activeTheme.border
                              }}
                            >
                              {avatar.icon}
                              {player.isOnline && !player.isBanned && (
                                <span
                                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2"
                                  style={{ borderColor: activeTheme.bgSecondary }}
                                  title="Online"
                                />
                              )}
                            </div>

                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-extrabold text-white truncate">
                                  {player.displayName}
                                </span>
                                {player.isBanned ? (
                                  <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40">
                                    Banned
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                    Active
                                  </span>
                                )}
                                {typeof player.overallElo === 'number' && (
                                  <span className="text-[10px] font-mono text-slate-400">
                                    {player.overallElo} ELO
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 truncate mt-0.5">
                                <span className="truncate">{player.userId}</span>
                                {player.friendCode && (
                                  <span className="text-slate-500 shrink-0">
                                    · {player.friendCode}
                                  </span>
                                )}
                              </div>
                              {player.isBanned && player.banRecord?.reason && (
                                <p className="text-xs text-rose-300 mt-1">
                                  Reason: {player.banRecord.reason}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {player.isBanned ? (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => void handleUnban(player)}
                                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                              >
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>{isRowBusy ? 'Unbanning...' : 'Unban'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => {
                                  if (isPreparingBan) {
                                    setBanningUid(null);
                                  } else {
                                    setBanningUid(player.userId);
                                    setBanReasonInput('');
                                  }
                                }}
                                className="px-3.5 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                              >
                                <UserX className="w-3.5 h-3.5" />
                                <span>{isPreparingBan ? 'Cancel' : 'Ban'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Inline Ban Reason Prompt */}
                        {isPreparingBan && !player.isBanned && (
                          <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-white/10">
                            <input
                              type="text"
                              value={banReasonInput}
                              onChange={(e) => setBanReasonInput(e.target.value)}
                              placeholder="Enter ban reason (optional)..."
                              className="flex-1 px-3 py-2 rounded-xl border text-xs text-white placeholder-slate-500 focus:outline-none"
                              style={{
                                backgroundColor: activeTheme.bgPrimary,
                                borderColor: activeTheme.borderActive
                              }}
                            />
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => void handleConfirmBan(player, banReasonInput)}
                              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {isRowBusy ? 'Banning...' : 'Confirm Ban'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
