import React, { useEffect, useRef } from 'react';

interface HomeParticleCanvasProps {
  accent?: string;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseAlpha: number;
  phase: number;
  phaseSpeed: number;
  tintMix: number;
}

function parseColorToRgb(color?: string): RgbColor {
  const fallback: RgbColor = { r: 16, g: 185, b: 129 };
  if (!color) return fallback;
  const trimmed = color.trim();

  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return { r, g, b };
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return { r, g, b };
      }
    }
  }

  const rgbMatch = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return {
      r: Math.min(255, Math.max(0, Number(rgbMatch[1]))),
      g: Math.min(255, Math.max(0, Number(rgbMatch[2]))),
      b: Math.min(255, Math.max(0, Number(rgbMatch[3])))
    };
  }

  return fallback;
}

export const HomeParticleCanvas: React.FC<HomeParticleCanvasProps> = ({ accent }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const accentRgbRef = useRef<RgbColor>(parseColorToRgb(accent));

  useEffect(() => {
    accentRgbRef.current = parseColorToRgb(accent);
  }, [accent]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduceMotion = motionQuery.matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles: Particle[] = [];
    let rafId: number | null = null;
    let lastTime = performance.now();

    const createParticles = (w: number, h: number): Particle[] => {
      const area = Math.max(1, w * h);
      const count = Math.min(26, Math.max(14, Math.round(area / 58000)));
      const list: Particle[] = [];
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.04 + Math.random() * 0.09;
        list.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.025,
          radius: 1.5 + Math.random() * 2.1,
          baseAlpha: 0.1 + Math.random() * 0.14,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 0.004 + Math.random() * 0.008,
          tintMix: Math.random() * 0.45
        });
      }
      return list;
    };

    const resize = () => {
      const parent = canvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : canvas.getBoundingClientRect();
      const nextW = Math.max(1, Math.floor(rect.width));
      const nextH = Math.max(1, Math.floor(rect.height));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);

      if (nextW === width && nextH === height && nextDpr === dpr) return;

      const prevW = width;
      const prevH = height;
      width = nextW;
      height = nextH;
      dpr = nextDpr;

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (particles.length === 0) {
        particles = createParticles(width, height);
      } else if (prevW > 0 && prevH > 0) {
        const scaleX = width / prevW;
        const scaleY = height / prevH;
        for (const p of particles) {
          p.x *= scaleX;
          p.y *= scaleY;
        }
      }
    };

    const drawFrame = (dtScale: number, animate: boolean) => {
      ctx.clearRect(0, 0, width, height);
      const { r, g, b } = accentRgbRef.current;

      // Subtle home ambient aura near upper center
      const auraRadius = Math.max(width, height) * 0.55;
      const aura = ctx.createRadialGradient(
        width * 0.5,
        height * 0.25,
        0,
        width * 0.5,
        height * 0.25,
        auraRadius
      );
      aura.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.055)`);
      aura.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, width, height);

      // Soft slow bokeh motes without proximity spiderweb lines or mouse jitter
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (animate) {
          p.phase += p.phaseSpeed * dtScale;
          p.x += (p.vx + Math.sin(p.phase * 0.75) * 0.03) * dtScale;
          p.y += (p.vy + Math.cos(p.phase * 0.65) * 0.025) * dtScale;

          if (p.x < -18) p.x = width + 18;
          else if (p.x > width + 18) p.x = -18;
          if (p.y < -18) p.y = height + 18;
          else if (p.y > height + 18) p.y = -18;
        }

        const shimmer = 0.7 + 0.3 * Math.sin(p.phase);
        const alpha = p.baseAlpha * shimmer;
        const pr = Math.round(r + (226 - r) * p.tintMix);
        const pg = Math.round(g + (232 - g) * p.tintMix);
        const pb = Math.round(b + (240 - b) * p.tintMix);

        const glowRadius = p.radius * 4.8;
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowRadius);
        grad.addColorStop(0, `rgba(${pr}, ${pg}, ${pb}, ${(alpha * 0.62).toFixed(4)})`);
        grad.addColorStop(0.45, `rgba(${pr}, ${pg}, ${pb}, ${(alpha * 0.18).toFixed(4)})`);
        grad.addColorStop(1, `rgba(${pr}, ${pg}, ${pb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, ${Math.min(0.38, alpha).toFixed(4)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 0.72, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (now: number) => {
      const elapsed = Math.min(48, Math.max(4, now - lastTime));
      lastTime = now;
      drawFrame(elapsed / 16.667, true);
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      stopLoop();
      if (document.hidden) return;
      if (reduceMotion) {
        drawFrame(1, false);
        return;
      }
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reduceMotion = e.matches;
      startLoop();
    };

    resize();
    startLoop();

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            resize();
            if (reduceMotion) drawFrame(1, false);
          })
        : null;

    if (observer && canvas.parentElement) {
      observer.observe(canvas.parentElement);
    }

    const handleWindowResize = () => {
      resize();
      if (reduceMotion) drawFrame(1, false);
    };

    window.addEventListener('resize', handleWindowResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    motionQuery.addEventListener('change', handleMotionChange);

    return () => {
      stopLoop();
      observer?.disconnect();
      window.removeEventListener('resize', handleWindowResize);
      document.removeEventListener('visibilitychange', handleVisibility);
      motionQuery.removeEventListener('change', handleMotionChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none z-0"
    />
  );
};
