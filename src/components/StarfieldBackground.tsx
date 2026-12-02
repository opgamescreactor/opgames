import React, { useEffect, useRef } from 'react';

interface BokehParticle {
  x: number;
  y: number;
  radius: number;
  baseAlpha: number;
  pulseSpeed: number;
  pulsePhase: number;
  vx: number;
  vy: number;
  rgb: [number, number, number];
}

interface StarfieldBackgroundProps {
  speedMultiplier?: number;
  densityMultiplier?: number;
  shootingStarsEnabled?: boolean;
  starColors?: string[];
  paused?: boolean;
}

function hexToRgb(color: string): [number, number, number] {
  const clean = (color || '').trim().replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 167,
      parseInt(clean[1] + clean[1], 16) || 243,
      parseInt(clean[2] + clean[2], 16) || 208
    ];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return [167, 243, 208];
}

export const StarfieldBackground: React.FC<StarfieldBackgroundProps> = ({
  speedMultiplier = 1,
  densityMultiplier = 1,
  shootingStarsEnabled = false,
  starColors: customStarColors,
  paused = false
}) => {
  void shootingStarsEnabled;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const primaryColor = (customStarColors && customStarColors[0]) || '#10b981';
  const secondaryColor = (customStarColors && customStarColors[1]) || '#38bdf8';

  useEffect(() => {
    if (paused) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduceMotion = motionQuery.matches;

    let animationFrameId: number | null = null;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const paletteRaw =
      customStarColors && customStarColors.length > 0
        ? customStarColors
        : ['#e2e8f0', '#a7f3d0', '#6ee7b7', '#bae6fd'];
    const paletteRgb = paletteRaw.map(hexToRgb);

    let particles: BokehParticle[] = [];
    const particleCount = Math.max(22, Math.min(38, Math.round(28 * densityMultiplier)));

    const initParticles = () => {
      particles = [];
      for (let i = 0; i < particleCount; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = (0.04 + Math.random() * 0.09) * Math.max(0.35, Math.min(1.6, speedMultiplier));
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          radius: 1.4 + Math.random() * 2.2,
          baseAlpha: 0.1 + Math.random() * 0.16,
          pulseSpeed: 0.004 + Math.random() * 0.008,
          pulsePhase: Math.random() * Math.PI * 2,
          vx: Math.cos(angle) * speed,
          vy: (Math.sin(angle) * speed) - 0.03 * speedMultiplier,
          rgb: paletteRgb[i % paletteRgb.length]
        });
      }
    };

    const syncCanvasSize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncCanvasSize();
    initParticles();

    const handleResize = () => {
      syncCanvasSize();
      initParticles();
      if (reduceMotion) drawFrame(1, false);
    };
    window.addEventListener('resize', handleResize, { passive: true });

    let lastTime = performance.now();

    const drawFrame = (dtScale: number, animate: boolean) => {
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        if (animate) {
          p.pulsePhase += p.pulseSpeed * dtScale;
          p.x += (p.vx + Math.sin(p.pulsePhase * 0.7) * 0.03) * dtScale;
          p.y += (p.vy + Math.cos(p.pulsePhase * 0.6) * 0.025) * dtScale;

          if (p.x < -20) p.x = width + 20;
          else if (p.x > width + 20) p.x = -20;
          if (p.y < -20) p.y = height + 20;
          else if (p.y > height + 20) p.y = -20;
        }

        const shimmer = 0.68 + 0.32 * Math.sin(p.pulsePhase);
        const alpha = p.baseAlpha * shimmer;
        const [r, g, b] = p.rgb;
        const glowRadius = p.radius * 4.5;

        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowRadius);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.65).toFixed(4)})`);
        grad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.2).toFixed(4)})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(0.42, alpha * 1.15).toFixed(4)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 0.72, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const stopLoop = () => {
      if (animationFrameId !== null) {
        cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
      }
    };

    const tick = (now: number) => {
      const elapsed = Math.min(48, Math.max(4, now - lastTime));
      lastTime = now;
      drawFrame(elapsed / 16.667, true);
      animationFrameId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      stopLoop();
      if (document.hidden) return;
      if (reduceMotion) {
        drawFrame(1, false);
        return;
      }
      lastTime = performance.now();
      animationFrameId = requestAnimationFrame(tick);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reduceMotion = e.matches;
      startLoop();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    motionQuery.addEventListener('change', handleMotionChange);

    startLoop();

    return () => {
      stopLoop();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery.removeEventListener('change', handleMotionChange);
    };
  }, [speedMultiplier, densityMultiplier, paused, customStarColors]);

  if (paused) return null;

  return (
    <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden" aria-hidden="true">
      {/* Subtle static ambient radial atmosphere (GPU cheap, zero distracting sweep) */}
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(62% 48% at 18% 14%, ${primaryColor}12 0%, transparent 70%), radial-gradient(54% 46% at 84% 82%, ${secondaryColor}10 0%, transparent 72%)`
        }}
      />
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  );
};
