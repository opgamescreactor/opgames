import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneCall,
  PhoneOff,
  RotateCcw,
  Shrink,
  Sparkles,
  Users,
  Video,
  VideoOff,
  X
} from 'lucide-react';
import { ThemeConfig, THEMES } from '../services/themeStore';
import { AVATAR_PRESETS } from '../services/cloudSaveService';
import { useAuth } from '../context/AuthContext';
import { RemotePeerMedia, useCall } from '../context/CallContext';
import {
  CAMERA_FILTERS,
  CameraFilterCategory,
  CameraFilterDef,
  CameraFilterId
} from '../utils/cameraFilters';

interface CallOverlayProps {
  activeTheme?: ThemeConfig;
}

function getAvatarIcon(avatarId?: string | null): string {
  return (AVATAR_PRESETS.find((a) => a.id === avatarId) || AVATAR_PRESETS[0]).icon;
}

function formatCallDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface RemotePeerTileProps {
  peer: RemotePeerMedia;
  activeTheme: ThemeConfig;
  isFullscreen: boolean;
}

const RemotePeerTile: React.FC<RemotePeerTileProps> = ({ peer, activeTheme, isFullscreen }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const hasVideo = Boolean(
    peer.stream &&
      peer.cameraOn &&
      peer.stream.getVideoTracks().some((t) => t.readyState === 'live')
  );

  useEffect(() => {
    if (videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream;
    }
    if (audioRef.current && peer.stream) {
      audioRef.current.srcObject = peer.stream;
      void audioRef.current.play().catch(() => {});
    }
  }, [peer.stream, hasVideo, isFullscreen]);

  return (
    <div
      className={`relative rounded-2xl border overflow-hidden flex items-center justify-center bg-[#070b14] ${
        isFullscreen ? 'min-h-[160px] h-full w-full' : 'h-28'
      }`}
      style={{ borderColor: activeTheme.border }}
    >
      {peer.stream && <audio ref={audioRef} autoPlay playsInline className="hidden" />}
      {hasVideo ? (
        <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
      ) : (
        <div className="flex flex-col items-center gap-1.5 px-2 text-center">
          <div
            className={`${
              isFullscreen ? 'w-16 h-16 text-3xl' : 'w-10 h-10 text-xl'
            } rounded-2xl border flex items-center justify-center`}
            style={{
              backgroundColor: activeTheme.accentBadge,
              borderColor: activeTheme.borderActive
            }}
          >
            {getAvatarIcon(peer.avatarId)}
          </div>
          <span className="text-xs font-extrabold text-white truncate max-w-[140px]">
            {peer.displayName}
          </span>
        </div>
      )}

      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1.5 pointer-events-none">
        <span className="px-2 py-0.5 rounded-lg bg-black/65 backdrop-blur-md text-[11px] font-bold text-white truncate">
          {peer.displayName}
        </span>
        {peer.muted && (
          <span className="p-1 rounded-lg bg-rose-600/90 text-white shrink-0" title="Muted">
            <MicOff className="w-3 h-3" />
          </span>
        )}
      </div>
    </div>
  );
};

interface FilterTabDrawerProps {
  activeTheme: ThemeConfig;
  cameraFilter: CameraFilterId;
  filterCategory: CameraFilterCategory;
  onSelectCategory: (cat: CameraFilterCategory) => void;
  onSelectFilter: (id: CameraFilterId) => void;
  onClose: () => void;
  isFullscreen: boolean;
}

const FilterTabDrawer: React.FC<FilterTabDrawerProps> = ({
  activeTheme,
  cameraFilter,
  filterCategory,
  onSelectCategory,
  onSelectFilter,
  onClose,
  isFullscreen
}) => {
  const filteredPresets = useMemo<CameraFilterDef[]>(() => {
    if (filterCategory === 'all') return CAMERA_FILTERS;
    return CAMERA_FILTERS.filter((f) => f.category === 'none' || f.category === filterCategory);
  }, [filterCategory]);

  const activePreset = CAMERA_FILTERS.find((f) => f.id === cameraFilter) || CAMERA_FILTERS[0];

  return (
    <div
      className={`${
        isFullscreen
          ? 'w-[min(94vw,660px)] rounded-3xl p-3.5 sm:p-4 shadow-2xl border backdrop-blur-2xl'
          : 'w-full border-t px-3 py-2.5'
      }`}
      style={{
        backgroundColor: isFullscreen ? 'rgba(9, 13, 24, 0.9)' : activeTheme.bgHeader,
        borderColor: activeTheme.borderActive
      }}
    >
      {/* Tabs Header */}
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All Filters' },
              { id: 'ar', label: 'Face AR' },
              { id: 'mood', label: 'Moods' }
            ] as { id: CameraFilterCategory; label: string }[]
          ).map((tab) => {
            const active = filterCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectCategory(tab.id)}
                className="px-3 py-1.5 min-h-[36px] rounded-xl text-[11px] font-extrabold transition-colors cursor-pointer whitespace-nowrap border"
                style={{
                  backgroundColor: active ? activeTheme.accentBadge : 'rgba(255,255,255,0.04)',
                  borderColor: active ? activeTheme.borderActive : 'rgba(255,255,255,0.1)',
                  color: active ? '#ffffff' : '#cbd5e1'
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {cameraFilter !== 'none' && (
            <button
              type="button"
              onClick={() => onSelectFilter('none')}
              className="px-2.5 py-1.5 min-h-[36px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-[11px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer"
              title="Reset camera filter"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-2 min-h-[36px] min-w-[36px] rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
            aria-label="Close camera filters"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Horizontal Touch Strip in Compact, Responsive Grid in Fullscreen */}
      <div
        className={
          isFullscreen
            ? 'grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-44 overflow-y-auto pr-0.5'
            : 'flex items-center gap-2 overflow-x-auto pb-1'
        }
      >
        {filteredPresets.map((preset) => {
          const selected = cameraFilter === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectFilter(preset.id)}
              title={preset.description}
              className={`group flex flex-col items-center justify-center gap-1 px-2.5 py-2 min-h-[54px] rounded-2xl border transition-all cursor-pointer shrink-0 ${
                isFullscreen ? 'w-full' : 'w-[72px]'
              }`}
              style={{
                backgroundColor: selected ? `${preset.accent}24` : 'rgba(255,255,255,0.04)',
                borderColor: selected ? preset.accent : 'rgba(255,255,255,0.12)',
                boxShadow: selected ? `0 0 16px ${preset.accent}35` : 'none'
              }}
            >
              <span className="text-lg leading-none" aria-hidden="true">
                {preset.icon}
              </span>
              <span
                className={`text-[10px] font-extrabold truncate max-w-full ${
                  selected ? 'text-white' : 'text-slate-300 group-hover:text-white'
                }`}
              >
                {preset.shortLabel}
              </span>
            </button>
          );
        })}
      </div>

      {isFullscreen && (
        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
          <span>
            Active: <strong className="text-white">{activePreset.label}</strong> ·{' '}
            {activePreset.description}
          </span>
          <span className="hidden sm:inline text-emerald-300 font-semibold">
            Visible to call participants
          </span>
        </div>
      )}
    </div>
  );
};

export const CallOverlay: React.FC<CallOverlayProps> = ({ activeTheme = THEMES.original }) => {
  const { user, profile } = useAuth();
  const {
    callPhase,
    activeSession,
    incomingRingSession,
    activeGroupCall,
    groupParticipants,
    remotePeers,
    localStream,
    remoteStream,
    isMuted,
    isCameraOff,
    hasVideoTrack,
    cameraFilter,
    isMinimized,
    isFullscreen,
    callError,
    elapsedSeconds,
    acceptIncomingCall,
    declineIncomingCall,
    endCall,
    toggleMute,
    toggleCamera,
    setCameraFilter,
    setMinimized,
    setFullscreen,
    clearCallError
  } = useCall();

  const fullscreenHostRef = useRef<HTMLDivElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [filterCategory, setFilterCategory] = useState<CameraFilterCategory>('all');
  const hideTimerRef = useRef<number | null>(null);
  const pointerOverControlsRef = useRef(false);
  const wasNativeFullscreenRef = useRef(false);

  const isGroupCall = Boolean(activeGroupCall);
  const hasCallActive = callPhase !== 'idle' && Boolean(activeSession || activeGroupCall);

  const hasRemoteVideo = Boolean(
    remoteStream && remoteStream.getVideoTracks().some((t) => t.readyState === 'live')
  );
  const hasLocalVideo = Boolean(
    localStream && localStream.getVideoTracks().length > 0 && !isCameraOff
  );

  // Close filters drawer when call ends or has no video
  useEffect(() => {
    if (!hasCallActive || !hasVideoTrack) {
      setIsFiltersOpen(false);
    }
  }, [hasCallActive, hasVideoTrack]);

  // Helper that expands call overlay AND invokes native Fullscreen API when allowed by browser/iFrame
  const enterFullscreen = useCallback(() => {
    setFullscreen(true);
    const hostEl = fullscreenHostRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    if (hostEl && typeof document !== 'undefined' && !document.fullscreenElement) {
      try {
        if (typeof hostEl.requestFullscreen === 'function') {
          void hostEl.requestFullscreen().catch(() => {});
        } else if (typeof hostEl.webkitRequestFullscreen === 'function') {
          void Promise.resolve(hostEl.webkitRequestFullscreen()).catch(() => {});
        }
      } catch {
        // Fallback: fixed inset-0 theater mode still fills the viewport cleanly (iPad Safari / iFrame)
      }
    }
  }, [setFullscreen]);

  const exitFullscreen = useCallback(() => {
    wasNativeFullscreenRef.current = false;
    setFullscreen(false);
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      try {
        void document.exitFullscreen().catch(() => {});
      } catch {}
    }
  }, [setFullscreen]);

  const toggleCallFullscreen = useCallback(() => {
    if (isFullscreen) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

  // Sync if user exits native browser fullscreen via Esc
  useEffect(() => {
    const handleNativeFullscreenChange = () => {
      const hostEl = fullscreenHostRef.current;
      const activeForHost = Boolean(hostEl && document.fullscreenElement === hostEl);
      if (activeForHost) {
        wasNativeFullscreenRef.current = true;
      } else if (wasNativeFullscreenRef.current) {
        wasNativeFullscreenRef.current = false;
        setFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleNativeFullscreenChange);
  }, [setFullscreen]);

  // Exit native fullscreen automatically if call terminates or gets minimized
  useEffect(() => {
    if ((!hasCallActive || isMinimized || !isFullscreen) && typeof document !== 'undefined') {
      if (document.fullscreenElement && document.fullscreenElement === fullscreenHostRef.current) {
        try {
          void document.exitFullscreen().catch(() => {});
        } catch {}
      }
    }
  }, [hasCallActive, isMinimized, isFullscreen]);

  // Sync 1v1 streams cleanly across compact <-> fullscreen <-> minimized <-> filter transitions
  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
      void remoteAudioRef.current.play().catch(() => {});
    }
  }, [remoteStream, isMinimized, isFullscreen, callPhase]);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      void localVideoRef.current.play().catch(() => {});
    }
  }, [localStream, isMinimized, isFullscreen, isCameraOff, callPhase, cameraFilter, remotePeers.length]);

  // Escape exits fullscreen call without hanging up
  useEffect(() => {
    if (!hasCallActive || !isFullscreen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = (activeEl?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || activeEl?.isContentEditable) {
        return;
      }
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (isFiltersOpen) {
        setIsFiltersOpen(false);
        return;
      }
      exitFullscreen();
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [hasCallActive, isFullscreen, isFiltersOpen, exitFullscreen]);

  // Floating auto-hide controls logic (~2.8s idle in fullscreen during active calls when filter drawer is closed)
  const shouldAutoHide =
    isFullscreen &&
    !isFiltersOpen &&
    callPhase === 'active' &&
    (isGroupCall ? remotePeers.length > 0 : true);

  const resetHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setControlsVisible(true);
    if (!shouldAutoHide) return;
    hideTimerRef.current = window.setTimeout(() => {
      if (!pointerOverControlsRef.current) {
        setControlsVisible(false);
      }
    }, 2800);
  }, [shouldAutoHide]);

  useEffect(() => {
    if (!isFullscreen) {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setControlsVisible(true);
      return;
    }
    resetHideTimer();
    const handleKey = () => resetHideTimer();
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [isFullscreen, resetHideTimer]);

  const myUid = user?.uid || '';
  const myName = profile?.displayName || user?.displayName || 'You';
  const myAvatar = profile?.avatarId || 'melon_classic';

  const peerName = isGroupCall
    ? activeGroupCall!.groupName
    : activeSession
    ? activeSession.callerUid === myUid
      ? activeSession.calleeName
      : activeSession.callerName
    : '';
  const peerAvatar = activeSession
    ? activeSession.callerUid === myUid
      ? activeSession.calleeAvatarId
      : activeSession.callerAvatarId
    : 'melon_classic';

  const statusLine =
    callPhase === 'outgoing'
      ? 'Ringing...'
      : callPhase === 'connecting'
      ? 'Connecting...'
      : isGroupCall
      ? `${Math.max(1, groupParticipants.length)} in call · ${formatCallDuration(elapsedSeconds)}`
      : formatCallDuration(elapsedSeconds);

  const activeFilterMeta = useMemo(
    () => CAMERA_FILTERS.find((f) => f.id === cameraFilter) || CAMERA_FILTERS[0],
    [cameraFilter]
  );

  // Include local self tile in Group Calls so users can always preview themselves + camera filters
  const totalGroupTiles = 1 + remotePeers.length;
  const gridClass =
    totalGroupTiles <= 1
      ? 'grid-cols-1 max-w-2xl mx-auto'
      : totalGroupTiles === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : totalGroupTiles <= 4
      ? 'grid-cols-1 sm:grid-cols-2'
      : 'grid-cols-2 lg:grid-cols-3';

  return (
    <>
      {/* Hidden audio element ensures 1v1 remote voice continues cleanly */}
      {remoteStream && (
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
      )}
      {/* Ensure group peer audio plays cleanly even while minimized */}
      {isGroupCall &&
        isMinimized &&
        remotePeers.map((peer) => (
          <GroupHiddenAudio key={peer.uid} stream={peer.stream} />
        ))}

      {/* Call Error Banner */}
      {callError && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[130] max-w-md w-[calc(100vw-2rem)] rounded-2xl border px-4 py-3 shadow-2xl flex items-center justify-between gap-3 backdrop-blur-xl"
          style={{
            backgroundColor: activeTheme.bgCard,
            borderColor: 'rgba(244, 63, 94, 0.5)'
          }}
        >
          <div className="text-xs font-semibold text-rose-200">{callError}</div>
          <button
            type="button"
            onClick={clearCallError}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
            aria-label="Dismiss call message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Incoming Call Ringing Card */}
      {incomingRingSession && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[125] max-w-sm w-[calc(100vw-1.5rem)] rounded-3xl border p-4 shadow-2xl backdrop-blur-xl flex flex-col gap-3"
          style={{
            backgroundColor: activeTheme.bgCard,
            borderColor: activeTheme.borderActive,
            boxShadow: `0 20px 50px rgba(0,0,0,0.6), 0 0 28px ${activeTheme.accent}35`
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-12 h-12 rounded-2xl border flex items-center justify-center text-2xl shrink-0"
              style={{
                backgroundColor: activeTheme.accentBadge,
                borderColor: activeTheme.borderActive
              }}
            >
              {getAvatarIcon(incomingRingSession.callerAvatarId)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                <PhoneCall className="w-3.5 h-3.5" />
                <span>
                  Incoming {incomingRingSession.mode === 'video' ? 'Video Call' : 'Voice Call'}
                </span>
              </div>
              <div className="text-sm font-black text-white truncate">
                {incomingRingSession.callerName}
              </div>
              {incomingRingSession.contextLabel && (
                <div className="text-[11px] text-slate-400 truncate">
                  {incomingRingSession.contextLabel}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {incomingRingSession.mode === 'video' && (
              <button
                type="button"
                onClick={() => void acceptIncomingCall('video')}
                className="flex-1 min-h-[44px] py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-lg"
              >
                <Video className="w-4 h-4" />
                <span>Accept Video</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void acceptIncomingCall('audio')}
              className="flex-1 min-h-[44px] py-2 px-3 rounded-xl font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-lg"
              style={{
                backgroundColor:
                  incomingRingSession.mode === 'video' ? activeTheme.bgSecondary : '#10b981',
                color: incomingRingSession.mode === 'video' ? '#ffffff' : '#000000',
                border: incomingRingSession.mode === 'video' ? `1px solid ${activeTheme.border}` : 'none'
              }}
            >
              <Phone className="w-4 h-4" />
              <span>{incomingRingSession.mode === 'video' ? 'Voice Only' : 'Accept Call'}</span>
            </button>
            <button
              type="button"
              onClick={() => void declineIncomingCall()}
              className="min-h-[44px] py-2 px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 font-bold text-xs flex items-center justify-center gap-1 cursor-pointer"
              title="Decline call"
            >
              <PhoneOff className="w-4 h-4" />
              <span>Decline</span>
            </button>
          </div>
        </div>
      )}

      {/* Active Call Surface Wrapper (persistent node supports native Fullscreen API + fixed inset-0 theater) */}
      {hasCallActive && (
        <div
          ref={fullscreenHostRef}
          className={
            isFullscreen && !isMinimized
              ? 'fixed inset-0 z-[120] w-screen h-[100dvh] bg-[#040710] flex flex-col overflow-hidden select-none'
              : 'contents'
          }
        >
          {isMinimized ? (
            <div
              className="fixed bottom-4 left-4 md:left-24 z-[110] rounded-2xl border px-3 py-2 shadow-2xl backdrop-blur-xl flex items-center gap-2"
              style={{
                backgroundColor: activeTheme.bgCard,
                borderColor: activeTheme.borderActive
              }}
            >
              <div
                className="w-9 h-9 rounded-xl border flex items-center justify-center text-base shrink-0"
                style={{
                  backgroundColor: activeTheme.accentBadge,
                  borderColor: activeTheme.borderActive
                }}
              >
                {isGroupCall ? (
                  <Users className="w-4 h-4 text-emerald-300" />
                ) : (
                  getAvatarIcon(peerAvatar)
                )}
              </div>
              <div className="min-w-0 pr-1">
                <div className="text-xs font-extrabold text-white truncate max-w-[120px]">
                  {peerName}
                </div>
                <div className="text-[10px] font-mono text-emerald-400 tabular-nums">
                  {statusLine}
                </div>
              </div>
              <button
                type="button"
                onClick={toggleMute}
                className={`p-2 min-h-[38px] min-w-[38px] rounded-xl border flex items-center justify-center cursor-pointer ${
                  isMuted
                    ? 'bg-rose-500/25 border-rose-400 text-rose-200'
                    : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                }`}
                title={isMuted ? 'Unmute Mic' : 'Mute Mic'}
              >
                {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={enterFullscreen}
                className="p-2 min-h-[38px] min-w-[38px] rounded-xl border bg-white/5 border-white/10 text-slate-200 hover:bg-white/10 flex items-center justify-center cursor-pointer"
                title="Fullscreen Call Stage"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setMinimized(false)}
                className="p-2 min-h-[38px] min-w-[38px] rounded-xl border bg-white/5 border-white/10 text-slate-200 hover:bg-white/10 flex items-center justify-center cursor-pointer"
                title="Restore Call Card"
              >
                <Users className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void endCall()}
                className="p-2 min-h-[38px] min-w-[38px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                title={isGroupCall ? 'Leave Call' : 'End Call'}
              >
                <PhoneOff className="w-4 h-4" />
              </button>
            </div>
          ) : isFullscreen ? (
            /* -------------------- FULLSCREEN THEATER STAGE -------------------- */
            <div
              className="relative flex-1 w-full h-full flex flex-col overflow-hidden"
              onPointerMove={resetHideTimer}
              onPointerDown={resetHideTimer}
              onTouchStart={resetHideTimer}
            >
              {/* Ambient subtle backdrop */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: `radial-gradient(60% 50% at 50% 45%, ${activeTheme.accent}18 0%, transparent 72%)`
                }}
              />

              {/* Floating Auto-Hide Top Bar */}
              <div
                className={`absolute top-0 inset-x-0 z-20 px-4 sm:px-6 pt-4 pb-8 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-center justify-between gap-3 transition-opacity duration-300 ${
                  controlsVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
                onPointerEnter={() => {
                  pointerOverControlsRef.current = true;
                  resetHideTimer();
                }}
                onPointerLeave={() => {
                  pointerOverControlsRef.current = false;
                  resetHideTimer();
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-xl border flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: activeTheme.accentBadge,
                      borderColor: activeTheme.borderActive
                    }}
                  >
                    {isGroupCall ? (
                      <Users className="w-4 h-4 text-emerald-300" />
                    ) : hasVideoTrack ? (
                      <Video className="w-4 h-4 text-emerald-300" />
                    ) : (
                      <PhoneCall className="w-4 h-4 text-emerald-300" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-black text-white truncate">
                      {peerName}
                    </div>
                    <div className="text-xs font-mono text-slate-300 tabular-nums flex items-center gap-2">
                      <span>
                        {(activeGroupCall?.mode || activeSession?.mode) === 'video'
                          ? 'Video Call'
                          : 'Voice Call'}{' '}
                        · {statusLine}
                      </span>
                      {cameraFilter !== 'none' && (
                        <span className="px-2 py-0.5 rounded-md bg-white/10 text-[10px] font-bold text-white">
                          {activeFilterMeta.icon} {activeFilterMeta.shortLabel}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setMinimized(true)}
                    className="px-3 py-2 min-h-[42px] rounded-xl border border-white/15 bg-black/50 backdrop-blur-md text-xs font-bold text-slate-200 hover:text-white hover:bg-white/10 flex items-center gap-1.5 cursor-pointer"
                    title="Minimize to corner pill"
                  >
                    <Minimize2 className="w-4 h-4" />
                    <span className="hidden sm:inline">Minimize</span>
                  </button>
                  <button
                    type="button"
                    onClick={exitFullscreen}
                    className="px-3.5 py-2 min-h-[42px] rounded-xl border border-white/20 bg-white/10 backdrop-blur-md text-xs font-extrabold text-white hover:bg-white/20 flex items-center gap-1.5 cursor-pointer"
                    title="Exit fullscreen (Esc)"
                  >
                    <Shrink className="w-4 h-4" />
                    <span>Exit Fullscreen</span>
                  </button>
                </div>
              </div>

              {/* Video / Participant Stage (double-click exits fullscreen) */}
              <div
                className="relative flex-1 min-h-0 p-3 sm:p-6 lg:p-8 flex items-center justify-center"
                onDoubleClick={toggleCallFullscreen}
              >
                {isGroupCall ? (
                  <div
                    className={`w-full h-full max-h-full grid ${gridClass} gap-3 sm:gap-4 auto-rows-fr`}
                  >
                    {/* Self Tile in Group Call */}
                    <div
                      className="relative rounded-2xl border overflow-hidden flex items-center justify-center bg-[#070b14] min-h-[160px] h-full w-full"
                      style={{ borderColor: activeTheme.borderActive }}
                    >
                      {hasLocalVideo ? (
                        <video
                          ref={localVideoRef}
                          autoPlay
                          muted
                          playsInline
                          className="w-full h-full object-cover -scale-x-100"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-2 px-4 text-center">
                          <div
                            className="w-16 h-16 rounded-2xl border flex items-center justify-center text-3xl"
                            style={{
                              backgroundColor: activeTheme.accentBadge,
                              borderColor: activeTheme.borderActive
                            }}
                          >
                            {getAvatarIcon(myAvatar)}
                          </div>
                          <span className="text-xs font-extrabold text-white">{myName} (You)</span>
                          {remotePeers.length === 0 && (
                            <span className="text-[11px] font-mono text-emerald-300">
                              Call room is live · Waiting for members...
                            </span>
                          )}
                        </div>
                      )}
                      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
                        <span className="px-2.5 py-0.5 rounded-lg bg-black/70 backdrop-blur-md text-[11px] font-bold text-white truncate">
                          You {cameraFilter !== 'none' ? `· ${activeFilterMeta.icon} ${activeFilterMeta.shortLabel}` : ''}
                        </span>
                        {isMuted && (
                          <span className="p-1 rounded-lg bg-rose-600/90 text-white shrink-0">
                            <MicOff className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                    </div>

                    {remotePeers.map((peer) => (
                      <RemotePeerTile
                        key={peer.uid}
                        peer={peer}
                        activeTheme={activeTheme}
                        isFullscreen
                      />
                    ))}
                  </div>
                ) : hasRemoteVideo ? (
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    className="w-full h-full max-h-full object-contain rounded-2xl"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-3 text-center px-6">
                    <div
                      className="w-24 h-24 rounded-3xl border flex items-center justify-center text-5xl shadow-2xl"
                      style={{
                        backgroundColor: activeTheme.accentBadge,
                        borderColor: activeTheme.borderActive
                      }}
                    >
                      {getAvatarIcon(peerAvatar)}
                    </div>
                    <div className="text-xl font-black text-white">{peerName}</div>
                    <div className="text-xs font-mono text-emerald-300">
                      {callPhase === 'outgoing'
                        ? 'Waiting for answer...'
                        : callPhase === 'connecting'
                        ? 'Establishing encrypted audio/video...'
                        : activeSession?.mode === 'video'
                        ? 'Camera off · Voice active'
                        : 'Voice connected'}
                    </div>
                  </div>
                )}

                {/* 1v1 Local Self-View PiP */}
                {!isGroupCall && hasLocalVideo && (
                  <div
                    className={`absolute right-4 sm:right-6 z-10 w-36 sm:w-48 aspect-video rounded-2xl overflow-hidden border border-white/25 bg-black shadow-2xl transition-all duration-300 ${
                      isFiltersOpen
                        ? 'bottom-56 sm:bottom-60'
                        : controlsVisible
                        ? 'bottom-24'
                        : 'bottom-5'
                    }`}
                  >
                    <video
                      ref={localVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full h-full object-cover -scale-x-100"
                    />
                    <span className="absolute bottom-1.5 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-bold text-white">
                      You {cameraFilter !== 'none' ? `· ${activeFilterMeta.icon}` : ''}
                    </span>
                  </div>
                )}
              </div>

              {/* Floating Camera Filters Drawer + Bottom Control Dock */}
              <div
                className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2.5 transition-all duration-300 ${
                  controlsVisible || isFiltersOpen
                    ? 'opacity-100 translate-y-0 pointer-events-auto'
                    : 'opacity-0 translate-y-3 pointer-events-none'
                }`}
                onPointerEnter={() => {
                  pointerOverControlsRef.current = true;
                  resetHideTimer();
                }}
                onPointerLeave={() => {
                  pointerOverControlsRef.current = false;
                  resetHideTimer();
                }}
              >
                {isFiltersOpen && hasVideoTrack && (
                  <FilterTabDrawer
                    activeTheme={activeTheme}
                    cameraFilter={cameraFilter}
                    filterCategory={filterCategory}
                    onSelectCategory={setFilterCategory}
                    onSelectFilter={setCameraFilter}
                    onClose={() => setIsFiltersOpen(false)}
                    isFullscreen
                  />
                )}

                <div className="flex items-center gap-2 sm:gap-3 px-3.5 sm:px-4 py-2.5 rounded-3xl border border-white/15 bg-black/80 backdrop-blur-xl shadow-2xl">
                  <button
                    type="button"
                    onClick={toggleMute}
                    className={`min-h-[44px] min-w-[44px] p-3 rounded-2xl border transition-colors flex items-center justify-center cursor-pointer ${
                      isMuted
                        ? 'bg-rose-500/25 border-rose-400 text-rose-200'
                        : 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                    }`}
                    title={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
                  >
                    {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>

                  {hasVideoTrack && (
                    <button
                      type="button"
                      onClick={toggleCamera}
                      className={`min-h-[44px] min-w-[44px] p-3 rounded-2xl border transition-colors flex items-center justify-center cursor-pointer ${
                        isCameraOff
                          ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                          : 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                      }`}
                      title={isCameraOff ? 'Turn Camera On' : 'Turn Camera Off'}
                    >
                      {isCameraOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                    </button>
                  )}

                  {hasVideoTrack && (
                    <button
                      type="button"
                      onClick={() => setIsFiltersOpen((prev) => !prev)}
                      className="min-h-[44px] px-3.5 py-2.5 rounded-2xl border transition-colors flex items-center gap-1.5 text-xs font-extrabold cursor-pointer"
                      style={{
                        backgroundColor:
                          isFiltersOpen || cameraFilter !== 'none'
                            ? activeTheme.accentBadge
                            : 'rgba(255,255,255,0.1)',
                        borderColor:
                          isFiltersOpen || cameraFilter !== 'none'
                            ? activeTheme.borderActive
                            : 'rgba(255,255,255,0.15)',
                        color: '#ffffff'
                      }}
                      title="Camera Filters (Dog Filter & more)"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>Filters</span>
                      {cameraFilter !== 'none' && (
                        <span className="text-xs leading-none">{activeFilterMeta.icon}</span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={toggleCallFullscreen}
                    className="min-h-[44px] min-w-[44px] p-3 rounded-2xl border bg-white/10 border-white/15 text-white hover:bg-white/15 transition-colors flex items-center justify-center cursor-pointer"
                    title="Exit Fullscreen"
                  >
                    <Shrink className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void endCall()}
                    className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs flex items-center gap-1.5 cursor-pointer shadow-lg"
                    title={isGroupCall ? 'Leave Group Call' : 'End Call'}
                  >
                    <PhoneOff className="w-4 h-4" />
                    <span>{isGroupCall ? 'Leave' : 'End'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* -------------------- COMPACT FLOATING CALL CARD -------------------- */
            <div
              className="fixed bottom-4 left-4 md:left-24 z-[110] w-[min(92vw,24rem)] rounded-3xl border shadow-2xl backdrop-blur-xl overflow-hidden flex flex-col"
              style={{
                backgroundColor: activeTheme.bgCard,
                borderColor: activeTheme.borderActive,
                boxShadow: '0 22px 55px rgba(0,0,0,0.68)'
              }}
            >
              {/* Header Bar */}
              <div
                className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2"
                style={{ backgroundColor: activeTheme.bgHeader, borderColor: activeTheme.border }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className="w-7 h-7 rounded-lg border flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: activeTheme.accentBadge,
                      borderColor: activeTheme.borderActive
                    }}
                  >
                    {isGroupCall ? (
                      <Users className="w-3.5 h-3.5 text-emerald-300" />
                    ) : hasVideoTrack ? (
                      <Video className="w-3.5 h-3.5 text-emerald-300" />
                    ) : (
                      <PhoneCall className="w-3.5 h-3.5 text-emerald-300" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-white truncate">{peerName}</div>
                    <div className="text-[10px] font-mono text-slate-400 truncate tabular-nums">
                      {(activeGroupCall?.mode || activeSession?.mode) === 'video'
                        ? 'Video Call'
                        : 'Voice Call'}{' '}
                      · {statusLine}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={enterFullscreen}
                    className="px-2.5 py-1.5 min-h-[34px] rounded-xl border text-[11px] font-bold text-white hover:bg-white/10 flex items-center gap-1 cursor-pointer"
                    style={{
                      backgroundColor: activeTheme.accentBadge,
                      borderColor: activeTheme.borderActive
                    }}
                    title="Expand to fullscreen"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Fullscreen</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMinimized(true)}
                    className="p-1.5 min-h-[34px] min-w-[34px] rounded-xl border text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
                    style={{ borderColor: activeTheme.border }}
                    title="Minimize call window"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Video / Audio Stage (double-click to fullscreen) */}
              <div
                className="relative bg-slate-950/90 min-h-[13rem] max-h-60 p-2 flex items-center justify-center overflow-hidden"
                onDoubleClick={enterFullscreen}
              >
                {isGroupCall ? (
                  <div className="w-full grid grid-cols-2 gap-1.5 overflow-y-auto max-h-56">
                    {/* Self Tile in Group Call */}
                    <div
                      className={`relative rounded-2xl border overflow-hidden flex items-center justify-center bg-[#070b14] ${
                        remotePeers.length === 0 ? 'col-span-2 h-44' : 'h-28'
                      }`}
                      style={{ borderColor: activeTheme.borderActive }}
                    >
                      {hasLocalVideo ? (
                        <video
                          ref={localVideoRef}
                          autoPlay
                          muted
                          playsInline
                          className="w-full h-full object-cover -scale-x-100"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 px-2 text-center">
                          <div
                            className="w-10 h-10 text-xl rounded-2xl border flex items-center justify-center"
                            style={{
                              backgroundColor: activeTheme.accentBadge,
                              borderColor: activeTheme.borderActive
                            }}
                          >
                            {getAvatarIcon(myAvatar)}
                          </div>
                          <span className="text-xs font-extrabold text-white truncate max-w-[140px]">
                            You
                          </span>
                          {remotePeers.length === 0 && (
                            <span className="text-[10px] font-mono text-emerald-300">
                              Waiting for members...
                            </span>
                          )}
                        </div>
                      )}
                      <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between gap-1 pointer-events-none">
                        <span className="px-2 py-0.5 rounded-lg bg-black/65 backdrop-blur-md text-[10px] font-bold text-white truncate">
                          You {cameraFilter !== 'none' ? `· ${activeFilterMeta.icon}` : ''}
                        </span>
                      </div>
                    </div>

                    {remotePeers.slice(0, 3).map((peer) => (
                      <RemotePeerTile
                        key={peer.uid}
                        peer={peer}
                        activeTheme={activeTheme}
                        isFullscreen={false}
                      />
                    ))}
                  </div>
                ) : hasRemoteVideo ? (
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    className="w-full h-48 object-cover rounded-xl"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2.5 text-center px-4">
                    <div
                      className="w-16 h-16 rounded-2xl border flex items-center justify-center text-3xl shadow-lg"
                      style={{
                        backgroundColor: activeTheme.accentBadge,
                        borderColor: activeTheme.borderActive
                      }}
                    >
                      {getAvatarIcon(peerAvatar)}
                    </div>
                    <div className="text-sm font-extrabold text-white">{peerName}</div>
                    <div className="text-[11px] font-mono text-emerald-300">
                      {callPhase === 'outgoing'
                        ? 'Waiting for answer...'
                        : callPhase === 'connecting'
                        ? 'Establishing encrypted audio/video...'
                        : activeSession?.mode === 'video'
                        ? 'Camera off · Voice active'
                        : 'Voice connected'}
                    </div>
                  </div>
                )}

                {/* 1v1 Local Self-View PiP */}
                {!isGroupCall && hasLocalVideo && (
                  <div className="absolute bottom-2.5 right-2.5 w-24 h-16 rounded-xl overflow-hidden border border-white/25 bg-black shadow-xl">
                    <video
                      ref={localVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full h-full object-cover -scale-x-100"
                    />
                    {cameraFilter !== 'none' && (
                      <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-black/70 text-[10px] leading-none">
                        {activeFilterMeta.icon}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Camera Filters Tab Panel (Collapsible inside compact card) */}
              {isFiltersOpen && hasVideoTrack && (
                <FilterTabDrawer
                  activeTheme={activeTheme}
                  cameraFilter={cameraFilter}
                  filterCategory={filterCategory}
                  onSelectCategory={setFilterCategory}
                  onSelectFilter={setCameraFilter}
                  onClose={() => setIsFiltersOpen(false)}
                  isFullscreen={false}
                />
              )}

              {/* Call Controls */}
              <div
                className="px-3 py-2.5 flex items-center justify-center gap-2 border-t"
                style={{ backgroundColor: activeTheme.bgSecondary, borderColor: activeTheme.border }}
              >
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`min-h-[44px] min-w-[44px] p-3 rounded-2xl border transition-colors flex items-center justify-center cursor-pointer ${
                    isMuted
                      ? 'bg-rose-500/25 border-rose-400 text-rose-200'
                      : 'bg-white/5 border-white/15 text-white hover:bg-white/10'
                  }`}
                  title={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
                >
                  {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                {hasVideoTrack && (
                  <button
                    type="button"
                    onClick={toggleCamera}
                    className={`min-h-[44px] min-w-[44px] p-3 rounded-2xl border transition-colors flex items-center justify-center cursor-pointer ${
                      isCameraOff
                        ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                        : 'bg-white/5 border-white/15 text-white hover:bg-white/10'
                    }`}
                    title={isCameraOff ? 'Turn Camera On' : 'Turn Camera Off'}
                  >
                    {isCameraOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                  </button>
                )}

                {hasVideoTrack && (
                  <button
                    type="button"
                    onClick={() => setIsFiltersOpen((prev) => !prev)}
                    className="min-h-[44px] px-3 py-2.5 rounded-2xl border transition-colors flex items-center gap-1.5 text-xs font-extrabold cursor-pointer"
                    style={{
                      backgroundColor:
                        isFiltersOpen || cameraFilter !== 'none'
                          ? activeTheme.accentBadge
                          : 'rgba(255,255,255,0.05)',
                      borderColor:
                        isFiltersOpen || cameraFilter !== 'none'
                          ? activeTheme.borderActive
                          : 'rgba(255,255,255,0.15)',
                      color: '#ffffff'
                    }}
                    title="Camera Filters (Dog Filter & more)"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Filters</span>
                    {cameraFilter !== 'none' && (
                      <span className="text-xs leading-none">{activeFilterMeta.icon}</span>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={enterFullscreen}
                  className="min-h-[44px] min-w-[44px] p-3 rounded-2xl border bg-white/5 border-white/15 text-white hover:bg-white/10 transition-colors flex items-center justify-center cursor-pointer"
                  title="Expand to Fullscreen"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void endCall()}
                  className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs flex items-center gap-1.5 cursor-pointer shadow-lg"
                  title={isGroupCall ? 'Leave Group Call' : 'End Call'}
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>{isGroupCall ? 'Leave' : 'End'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
};

const GroupHiddenAudio: React.FC<{ stream: MediaStream | null }> = ({ stream }) => {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream;
      void ref.current.play().catch(() => {});
    }
  }, [stream]);
  if (!stream) return null;
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
};
