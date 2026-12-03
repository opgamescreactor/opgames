export type CameraFilterCategory = 'all' | 'ar' | 'mood';

export type CameraFilterId =
  | 'none'
  | 'dog'
  | 'cat'
  | 'bunny'
  | 'shades'
  | 'crown'
  | 'watermelon'
  | 'hearts'
  | 'golden'
  | 'noir'
  | 'vhs'
  | 'dreamy'
  | 'cyber';

export interface CameraFilterDef {
  id: CameraFilterId;
  label: string;
  shortLabel: string;
  icon: string;
  category: Exclude<CameraFilterCategory, 'all'> | 'none';
  accent: string;
  description: string;
}

export const CAMERA_FILTERS: CameraFilterDef[] = [
  {
    id: 'none',
    label: 'Original',
    shortLabel: 'Original',
    icon: '📷',
    category: 'none',
    accent: '#94a3b8',
    description: 'Natural camera feed'
  },
  {
    id: 'dog',
    label: 'Dog Filter',
    shortLabel: 'Dog',
    icon: '🐶',
    category: 'ar',
    accent: '#f59e0b',
    description: 'Floppy ears, puppy nose & tongue'
  },
  {
    id: 'cat',
    label: 'Kitty Cat',
    shortLabel: 'Kitty',
    icon: '🐱',
    category: 'ar',
    accent: '#f472b6',
    description: 'Cat ears, pink nose & whiskers'
  },
  {
    id: 'bunny',
    label: 'Bunny Ears',
    shortLabel: 'Bunny',
    icon: '🐰',
    category: 'ar',
    accent: '#e879f9',
    description: 'Tall bunny ears & rosy cheeks'
  },
  {
    id: 'shades',
    label: 'Cool Shades',
    shortLabel: 'Shades',
    icon: '😎',
    category: 'ar',
    accent: '#38bdf8',
    description: 'Sleek glossy sunglasses'
  },
  {
    id: 'crown',
    label: 'Royal Crown',
    shortLabel: 'Crown',
    icon: '👑',
    category: 'ar',
    accent: '#fbbf24',
    description: 'Golden crown & star sparkles'
  },
  {
    id: 'watermelon',
    label: 'Melon Vibes',
    shortLabel: 'Melon',
    icon: '🍉',
    category: 'ar',
    accent: '#34d399',
    description: 'Signature melon headband & cheeks'
  },
  {
    id: 'hearts',
    label: 'Heart Blush',
    shortLabel: 'Hearts',
    icon: '💖',
    category: 'ar',
    accent: '#fb7185',
    description: 'Floating hearts & rosy blush'
  },
  {
    id: 'golden',
    label: 'Golden Hour',
    shortLabel: 'Golden',
    icon: '🌅',
    category: 'mood',
    accent: '#fb923c',
    description: 'Warm sunset glow'
  },
  {
    id: 'noir',
    label: 'Classic Noir',
    shortLabel: 'Noir',
    icon: '🎬',
    category: 'mood',
    accent: '#cbd5e1',
    description: 'High-contrast monochrome'
  },
  {
    id: 'vhs',
    label: 'Retro VHS',
    shortLabel: 'VHS',
    icon: '📼',
    category: 'mood',
    accent: '#22d3ee',
    description: '90s camcorder scanlines'
  },
  {
    id: 'dreamy',
    label: 'Dreamy Glow',
    shortLabel: 'Dreamy',
    icon: '✨',
    category: 'mood',
    accent: '#c084fc',
    description: 'Soft bokeh bloom'
  },
  {
    id: 'cyber',
    label: 'Neon Cyber',
    shortLabel: 'Cyber',
    icon: '⚡',
    category: 'mood',
    accent: '#2dd4bf',
    description: 'Electric cyan & violet tint'
  }
];

interface FaceBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

interface DetectedFaceLike {
  boundingBox?: DOMRectReadOnly;
}

interface FaceDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedFaceLike[]>;
}

type FaceDetectorConstructor = new (options?: {
  fastMode?: boolean;
  maxDetectedFaces?: number;
}) => FaceDetectorLike;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function getCssFilterForPreset(filterId: CameraFilterId): string {
  switch (filterId) {
    case 'dog':
    case 'cat':
    case 'bunny':
    case 'hearts':
      return 'brightness(1.04) saturate(1.12)';
    case 'watermelon':
      return 'brightness(1.05) saturate(1.18) contrast(1.04)';
    case 'shades':
      return 'contrast(1.08) saturate(1.08)';
    case 'crown':
      return 'brightness(1.05) contrast(1.05) saturate(1.1)';
    case 'golden':
      return 'sepia(0.28) saturate(1.42) brightness(1.06) contrast(1.04)';
    case 'noir':
      return 'grayscale(1) contrast(1.26) brightness(1.02)';
    case 'vhs':
      return 'contrast(1.14) saturate(1.22) sepia(0.14)';
    case 'dreamy':
      return 'brightness(1.09) saturate(1.26) contrast(0.95)';
    case 'cyber':
      return 'contrast(1.2) saturate(1.45) hue-rotate(-14deg)';
    default:
      return 'none';
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawSoftBlush(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.save();
  const grad = ctx.createRadialGradient(x, y, rx * 0.1, x, y, rx);
  grad.addColorStop(0, color);
  grad.addColorStop(1, 'rgba(255, 110, 145, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawDogOverlay(ctx: CanvasRenderingContext2D, face: FaceBox, timeSec: number) {
  const { cx, cy, w, h } = face;

  // Soft rosy cheeks
  drawSoftBlush(ctx, cx - w * 0.25, cy + h * 0.06, w * 0.14, h * 0.08, 'rgba(255, 130, 150, 0.48)');
  drawSoftBlush(ctx, cx + w * 0.25, cy + h * 0.06, w * 0.14, h * 0.08, 'rgba(255, 130, 150, 0.48)');

  // Floppy puppy ears on both sides of head
  const earWiggle = Math.sin(timeSec * 3.1) * 0.04;
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.translate(cx + side * w * 0.43, cy - h * 0.34);
    ctx.rotate(side * (0.28 + earWiggle));

    // Outer warm brown ear
    ctx.fillStyle = '#7c4a24';
    ctx.beginPath();
    ctx.ellipse(0, h * 0.13, w * 0.16, h * 0.26, side * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(2, w * 0.015);
    ctx.strokeStyle = '#4a2912';
    ctx.stroke();

    // Inner caramel highlight + spot
    ctx.fillStyle = '#b97742';
    ctx.beginPath();
    ctx.ellipse(-side * w * 0.015, h * 0.14, w * 0.095, h * 0.18, side * 0.12, 0, Math.PI * 2);
    ctx.fill();

    // Darker puppy spot
    ctx.fillStyle = '#4a2912';
    ctx.beginPath();
    ctx.ellipse(side * w * 0.03, h * 0.04, w * 0.055, h * 0.075, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Animated panting pink tongue below nose/mouth
  const pant = (Math.sin(timeSec * 7.5) + 1) * 0.5;
  const tongueH = h * (0.14 + pant * 0.035);
  const tongueW = w * 0.125;
  const tongueX = cx;
  const tongueY = cy + h * 0.165;

  ctx.save();
  ctx.fillStyle = '#fb7185';
  ctx.strokeStyle = '#be123c';
  ctx.lineWidth = Math.max(1.5, w * 0.012);
  ctx.beginPath();
  ctx.moveTo(tongueX - tongueW * 0.5, tongueY);
  ctx.bezierCurveTo(
    tongueX - tongueW * 0.58,
    tongueY + tongueH * 0.85,
    tongueX - tongueW * 0.22,
    tongueY + tongueH,
    tongueX,
    tongueY + tongueH
  );
  ctx.bezierCurveTo(
    tongueX + tongueW * 0.22,
    tongueY + tongueH,
    tongueX + tongueW * 0.58,
    tongueY + tongueH * 0.85,
    tongueX + tongueW * 0.5,
    tongueY
  );
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Tongue center crease
  ctx.beginPath();
  ctx.moveTo(tongueX, tongueY + h * 0.015);
  ctx.lineTo(tongueX, tongueY + tongueH * 0.72);
  ctx.strokeStyle = 'rgba(159, 18, 57, 0.55)';
  ctx.lineWidth = Math.max(1.2, w * 0.01);
  ctx.stroke();
  ctx.restore();

  // Glossy puppy nose with cute bridge highlight
  const noseX = cx;
  const noseY = cy + h * 0.055;
  ctx.save();
  // Cute snout dots
  ctx.fillStyle = 'rgba(74, 41, 18, 0.5)';
  [-1, 1].forEach((side) => {
    [
      [0.09, 0.08],
      [0.135, 0.055],
      [0.12, 0.105]
    ].forEach(([ox, oy]) => {
      ctx.beginPath();
      ctx.arc(cx + side * w * ox, cy + h * oy, Math.max(1.6, w * 0.008), 0, Math.PI * 2);
      ctx.fill();
    });
  });

  // Main black rounded triangle nose
  ctx.fillStyle = '#18181b';
  ctx.beginPath();
  ctx.moveTo(noseX, noseY + h * 0.068);
  ctx.bezierCurveTo(
    noseX - w * 0.12,
    noseY + h * 0.04,
    noseX - w * 0.11,
    noseY - h * 0.045,
    noseX,
    noseY - h * 0.042
  );
  ctx.bezierCurveTo(
    noseX + w * 0.11,
    noseY - h * 0.045,
    noseX + w * 0.12,
    noseY + h * 0.04,
    noseX,
    noseY + h * 0.068
  );
  ctx.closePath();
  ctx.fill();

  // Shiny specular nose highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.beginPath();
  ctx.ellipse(noseX - w * 0.032, noseY - h * 0.015, w * 0.032, h * 0.014, -0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCatOverlay(ctx: CanvasRenderingContext2D, face: FaceBox) {
  const { cx, cy, w, h } = face;

  drawSoftBlush(ctx, cx - w * 0.24, cy + h * 0.05, w * 0.12, h * 0.07, 'rgba(244, 114, 182, 0.45)');
  drawSoftBlush(ctx, cx + w * 0.24, cy + h * 0.05, w * 0.12, h * 0.07, 'rgba(244, 114, 182, 0.45)');

  // Pointed cat ears
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.translate(cx + side * w * 0.3, cy - h * 0.46);
    ctx.rotate(side * 0.22);

    ctx.fillStyle = '#1f2937';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = Math.max(2, w * 0.012);
    ctx.beginPath();
    ctx.moveTo(-w * 0.13, h * 0.09);
    ctx.quadraticCurveTo(0, -h * 0.22, w * 0.13, h * 0.09);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f9a8d4';
    ctx.beginPath();
    ctx.moveTo(-w * 0.075, h * 0.065);
    ctx.quadraticCurveTo(0, -h * 0.13, w * 0.075, h * 0.065);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });

  // Cute triangular pink nose
  const noseY = cy + h * 0.05;
  ctx.save();
  ctx.fillStyle = '#f472b6';
  ctx.strokeStyle = '#db2777';
  ctx.lineWidth = Math.max(1.5, w * 0.01);
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.055, noseY - h * 0.025);
  ctx.lineTo(cx + w * 0.055, noseY - h * 0.025);
  ctx.lineTo(cx, noseY + h * 0.032);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Whiskers
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.lineWidth = Math.max(1.5, w * 0.01);
  ctx.lineCap = 'round';
  [-1, 1].forEach((side) => {
    [-1, 0, 1].forEach((row) => {
      const startX = cx + side * w * 0.13;
      const startY = noseY + row * h * 0.028;
      const endX = cx + side * w * 0.42;
      const endY = startY + row * h * 0.045 - h * 0.01;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo((startX + endX) * 0.5, startY - h * 0.02, endX, endY);
      ctx.stroke();
    });
  });
  ctx.restore();
}

function drawBunnyOverlay(ctx: CanvasRenderingContext2D, face: FaceBox, timeSec: number) {
  const { cx, cy, w, h } = face;
  const sway = Math.sin(timeSec * 2.4) * 0.05;

  drawSoftBlush(ctx, cx - w * 0.25, cy + h * 0.05, w * 0.13, h * 0.075, 'rgba(249, 168, 212, 0.5)');
  drawSoftBlush(ctx, cx + w * 0.25, cy + h * 0.05, w * 0.13, h * 0.075, 'rgba(249, 168, 212, 0.5)');

  // Tall upright bunny ears
  [-1, 1].forEach((side) => {
    ctx.save();
    ctx.translate(cx + side * w * 0.2, cy - h * 0.44);
    ctx.rotate(side * 0.12 + sway * side);

    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = Math.max(2, w * 0.014);
    ctx.beginPath();
    ctx.ellipse(0, -h * 0.2, w * 0.095, h * 0.27, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fbcfe8';
    ctx.beginPath();
    ctx.ellipse(0, -h * 0.18, w * 0.052, h * 0.19, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Pink bunny nose
  ctx.save();
  ctx.fillStyle = '#f472b6';
  ctx.beginPath();
  ctx.ellipse(cx, cy + h * 0.05, w * 0.055, h * 0.036, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.beginPath();
  ctx.ellipse(cx - w * 0.015, cy + h * 0.04, w * 0.018, h * 0.01, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawShadesOverlay(ctx: CanvasRenderingContext2D, face: FaceBox) {
  const { cx, cy, w, h } = face;
  const eyeY = cy - h * 0.13;
  const lensW = w * 0.29;
  const lensH = h * 0.16;
  const bridgeW = w * 0.09;

  ctx.save();
  // Frame shadow
  ctx.fillStyle = '#09090b';
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = Math.max(2, w * 0.016);

  // Bridge
  ctx.beginPath();
  ctx.moveTo(cx - bridgeW * 0.6, eyeY - lensH * 0.25);
  ctx.quadraticCurveTo(cx, eyeY - lensH * 0.45, cx + bridgeW * 0.6, eyeY - lensH * 0.25);
  ctx.stroke();

  // Left & Right lenses
  [-1, 1].forEach((side) => {
    const lx = side === -1 ? cx - bridgeW * 0.5 - lensW : cx + bridgeW * 0.5;
    const ly = eyeY - lensH * 0.45;
    drawRoundedRectPath(ctx, lx, ly, lensW, lensH, w * 0.06);
    ctx.fill();
    ctx.stroke();

    // Specular diagonal lens sheen
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.beginPath();
    ctx.moveTo(lx + lensW * 0.15, ly);
    ctx.lineTo(lx + lensW * 0.45, ly);
    ctx.lineTo(lx + lensW * 0.22, ly + lensH);
    ctx.lineTo(lx - lensW * 0.05, ly + lensH);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });
  ctx.restore();
}

function drawCrownOverlay(ctx: CanvasRenderingContext2D, face: FaceBox, timeSec: number) {
  const { cx, cy, w, h } = face;
  const baseY = cy - h * 0.45;
  const crownW = w * 0.64;
  const crownH = h * 0.27;

  ctx.save();
  const gold = ctx.createLinearGradient(cx - crownW * 0.5, baseY - crownH, cx + crownW * 0.5, baseY);
  gold.addColorStop(0, '#fde047');
  gold.addColorStop(0.5, '#f59e0b');
  gold.addColorStop(1, '#fbbf24');

  ctx.fillStyle = gold;
  ctx.strokeStyle = '#92400e';
  ctx.lineWidth = Math.max(2, w * 0.015);

  ctx.beginPath();
  ctx.moveTo(cx - crownW * 0.46, baseY);
  ctx.lineTo(cx - crownW * 0.52, baseY - crownH * 0.78);
  ctx.lineTo(cx - crownW * 0.22, baseY - crownH * 0.42);
  ctx.lineTo(cx, baseY - crownH);
  ctx.lineTo(cx + crownW * 0.22, baseY - crownH * 0.42);
  ctx.lineTo(cx + crownW * 0.52, baseY - crownH * 0.78);
  ctx.lineTo(cx + crownW * 0.46, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Jewels
  const jewels: [number, number, string][] = [
    [cx, baseY - crownH * 0.34, '#ef4444'],
    [cx - crownW * 0.26, baseY - crownH * 0.24, '#38bdf8'],
    [cx + crownW * 0.26, baseY - crownH * 0.24, '#10b981']
  ];
  jewels.forEach(([jx, jy, color]) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(jx, jy, Math.max(3.5, w * 0.032), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fef3c7';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  });

  // Twinkling sparkles
  for (let i = 0; i < 4; i++) {
    const phase = timeSec * 3.2 + i * 1.6;
    const scale = 0.5 + 0.5 * Math.sin(phase);
    const sx = cx + Math.cos(i * 1.7 + 0.4) * crownW * 0.58;
    const sy = baseY - crownH * (0.4 + (i % 2) * 0.5);
    const r = Math.max(3, w * 0.035) * (0.5 + scale * 0.7);
    ctx.fillStyle = `rgba(254, 240, 138, ${0.45 + scale * 0.55})`;
    ctx.beginPath();
    ctx.moveTo(sx, sy - r);
    ctx.lineTo(sx + r * 0.28, sy - r * 0.28);
    ctx.lineTo(sx + r, sy);
    ctx.lineTo(sx + r * 0.28, sy + r * 0.28);
    ctx.lineTo(sx, sy + r);
    ctx.lineTo(sx - r * 0.28, sy + r * 0.28);
    ctx.lineTo(sx - r, sy);
    ctx.lineTo(sx - r * 0.28, sy - r * 0.28);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawWatermelonSlice(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);

  // Green rind
  ctx.fillStyle = '#16a34a';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI);
  ctx.closePath();
  ctx.fill();

  // Pale cream inner rind
  ctx.fillStyle = '#dcfce7';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.85, 0, Math.PI);
  ctx.closePath();
  ctx.fill();

  // Juicy red flesh
  ctx.fillStyle = '#f43f5e';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.74, 0, Math.PI);
  ctx.closePath();
  ctx.fill();

  // Seeds
  ctx.fillStyle = '#1e293b';
  [-0.36, 0, 0.36].forEach((dx, idx) => {
    ctx.beginPath();
    ctx.ellipse(r * dx, r * (idx === 1 ? 0.38 : 0.28), r * 0.055, r * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.restore();
}

function drawWatermelonOverlay(ctx: CanvasRenderingContext2D, face: FaceBox, timeSec: number) {
  const { cx, cy, w, h } = face;
  const bob = Math.sin(timeSec * 2.5) * h * 0.01;

  // Dual watermelon slices as playful ears / headband
  drawWatermelonSlice(ctx, cx - w * 0.3, cy - h * 0.48 + bob, w * 0.18, -2.75);
  drawWatermelonSlice(ctx, cx + w * 0.3, cy - h * 0.48 - bob, w * 0.18, 2.75);

  // Mini watermelon cheek stickers
  drawSoftBlush(ctx, cx - w * 0.25, cy + h * 0.05, w * 0.13, h * 0.075, 'rgba(244, 63, 94, 0.42)');
  drawSoftBlush(ctx, cx + w * 0.25, cy + h * 0.05, w * 0.13, h * 0.075, 'rgba(244, 63, 94, 0.42)');
  drawWatermelonSlice(ctx, cx - w * 0.26, cy + h * 0.04, w * 0.065, -0.2);
  drawWatermelonSlice(ctx, cx + w * 0.26, cy + h * 0.04, w * 0.065, 0.2);
}

function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.35);
  ctx.bezierCurveTo(-size * 0.55, -size * 0.1, -size * 0.55, -size * 0.65, 0, -size * 0.3);
  ctx.bezierCurveTo(size * 0.55, -size * 0.65, size * 0.55, -size * 0.1, 0, size * 0.35);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawHeartsOverlay(ctx: CanvasRenderingContext2D, face: FaceBox, timeSec: number) {
  const { cx, cy, w, h } = face;
  drawSoftBlush(ctx, cx - w * 0.25, cy + h * 0.05, w * 0.14, h * 0.08, 'rgba(251, 113, 133, 0.52)');
  drawSoftBlush(ctx, cx + w * 0.25, cy + h * 0.05, w * 0.14, h * 0.08, 'rgba(251, 113, 133, 0.52)');

  // Cheek mini hearts
  drawHeart(ctx, cx - w * 0.25, cy + h * 0.04, w * 0.09, 'rgba(244, 63, 94, 0.9)');
  drawHeart(ctx, cx + w * 0.25, cy + h * 0.04, w * 0.09, 'rgba(244, 63, 94, 0.9)');

  // Floating halo hearts
  const colors = ['#fb7185', '#f472b6', '#fda4af', '#e879f9', '#fb7185'];
  for (let i = 0; i < 5; i++) {
    const progress = ((timeSec * 0.45 + i * 0.2) % 1);
    const angle = (i - 2) * 0.42;
    const x = cx + Math.sin(angle) * w * 0.55 + Math.sin(timeSec * 2 + i) * w * 0.03;
    const y = cy - h * 0.25 - progress * h * 0.55;
    const alpha = Math.sin(progress * Math.PI);
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    drawHeart(ctx, x, y, w * (0.07 + (i % 2) * 0.025), colors[i]);
    ctx.restore();
  }
}

function drawMoodPostEffects(
  ctx: CanvasRenderingContext2D,
  filterId: CameraFilterId,
  width: number,
  height: number,
  timeSec: number
) {
  if (filterId === 'golden') {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.42,
      Math.min(width, height) * 0.18,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, 'rgba(251, 191, 36, 0.12)');
    grad.addColorStop(1, 'rgba(180, 83, 9, 0.26)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else if (filterId === 'noir') {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      Math.min(width, height) * 0.25,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else if (filterId === 'vhs') {
    // Subtle scanlines + camcorder corner framing brackets (mirrored-safe, no text)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
    for (let y = 0; y < height; y += 4) {
      ctx.fillRect(0, y, width, 1.5);
    }
    const barY = ((timeSec * 48) % (height + 40)) - 20;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(0, barY, width, 6);

    const pad = Math.max(14, Math.min(width, height) * 0.05);
    const arm = Math.max(14, Math.min(width, height) * 0.06);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(pad, pad + arm);
    ctx.lineTo(pad, pad);
    ctx.lineTo(pad + arm, pad);
    // Top-right
    ctx.moveTo(width - pad - arm, pad);
    ctx.lineTo(width - pad, pad);
    ctx.lineTo(width - pad, pad + arm);
    // Bottom-left
    ctx.moveTo(pad, height - pad - arm);
    ctx.lineTo(pad, height - pad);
    ctx.lineTo(pad + arm, height - pad);
    // Bottom-right
    ctx.moveTo(width - pad - arm, height - pad);
    ctx.lineTo(width - pad, height - pad);
    ctx.lineTo(width - pad, height - pad - arm);
    ctx.stroke();
  } else if (filterId === 'dreamy') {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.4,
      width * 0.05,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, 'rgba(244, 114, 182, 0.12)');
    grad.addColorStop(1, 'rgba(168, 85, 247, 0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    for (let i = 0; i < 8; i++) {
      const x = ((i * 0.17 + Math.sin(timeSec * 0.4 + i) * 0.05) % 1) * width;
      const y = ((i * 0.23 + Math.cos(timeSec * 0.35 + i) * 0.05) % 1) * height;
      const r = Math.min(width, height) * (0.03 + (i % 3) * 0.015);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (filterId === 'cyber') {
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, 'rgba(6, 182, 212, 0.18)');
    grad.addColorStop(1, 'rgba(168, 85, 247, 0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }
}

export function renderCameraFilterFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  filterId: CameraFilterId,
  face: FaceBox,
  width: number,
  height: number,
  timeSec: number
) {
  ctx.save();
  try {
    if ('filter' in ctx) {
      ctx.filter = getCssFilterForPreset(filterId);
    }
  } catch {
    // Ignore unsupported ctx.filter on older browsers
  }
  ctx.drawImage(video, 0, 0, width, height);
  try {
    if ('filter' in ctx) {
      ctx.filter = 'none';
    }
  } catch {}
  ctx.restore();

  drawMoodPostEffects(ctx, filterId, width, height, timeSec);

  switch (filterId) {
    case 'dog':
      drawDogOverlay(ctx, face, timeSec);
      break;
    case 'cat':
      drawCatOverlay(ctx, face);
      break;
    case 'bunny':
      drawBunnyOverlay(ctx, face, timeSec);
      break;
    case 'shades':
      drawShadesOverlay(ctx, face);
      break;
    case 'crown':
      drawCrownOverlay(ctx, face, timeSec);
      break;
    case 'watermelon':
      drawWatermelonOverlay(ctx, face, timeSec);
      break;
    case 'hearts':
      drawHeartsOverlay(ctx, face, timeSec);
      break;
    default:
      break;
  }
}

/**
 * Live camera filter processor built around Canvas 2D + captureStream(24).
 * Uses browser FaceDetector when available (throttled ~110ms) and falls back
 * smoothly to a calibrated center-portrait anchor on Safari / iOS / iPadOS.
 */
export class CameraFilterProcessor {
  private sourceStream: MediaStream;
  private videoEl: HTMLVideoElement;
  private canvasEl: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private outputStream: MediaStream;
  private filterId: CameraFilterId;
  private rafId: number | null = null;
  private destroyed = false;
  private faceDetector: FaceDetectorLike | null = null;
  private detectBusy = false;
  private lastDetectMs = 0;
  private targetFace: FaceBox = { cx: 320, cy: 190, w: 170, h: 195 };
  private smoothFace: FaceBox = { cx: 320, cy: 190, w: 170, h: 195 };
  private startMs = performance.now();

  constructor(rawStream: MediaStream, initialFilter: CameraFilterId) {
    this.sourceStream = rawStream;
    this.filterId = initialFilter;

    this.videoEl = document.createElement('video');
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.autoplay = true;
    this.videoEl.srcObject = new MediaStream(rawStream.getVideoTracks());

    this.canvasEl = document.createElement('canvas');
    this.canvasEl.width = 640;
    this.canvasEl.height = 480;
    const context = this.canvasEl.getContext('2d');
    if (!context) {
      throw new Error('Could not initialize camera filter canvas.');
    }
    this.ctx = context;

    // Seed FaceDetector if browser natively supports it
    try {
      const DetectorCtor = (window as unknown as { FaceDetector?: FaceDetectorConstructor }).FaceDetector;
      if (DetectorCtor) {
        this.faceDetector = new DetectorCtor({ fastMode: true, maxDetectedFaces: 1 });
      }
    } catch {
      this.faceDetector = null;
    }

    const captured = this.canvasEl.captureStream(24);
    const outTracks: MediaStreamTrack[] = [...captured.getVideoTracks()];
    rawStream.getAudioTracks().forEach((t) => outTracks.push(t));
    this.outputStream = new MediaStream(outTracks);

    void this.videoEl.play().catch(() => {});
    this.scheduleNextFrame();
  }

  public setFilter(filterId: CameraFilterId) {
    this.filterId = filterId;
  }

  public getOutputStream(): MediaStream {
    return this.outputStream;
  }

  public getVideoTrack(): MediaStreamTrack | null {
    return this.outputStream.getVideoTracks()[0] || null;
  }

  private maybeUpdateCanvasSize() {
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (!vw || !vh) return;
    const targetW = Math.min(640, vw);
    const targetH = Math.max(240, Math.round((targetW * vh) / vw));
    if (this.canvasEl.width !== targetW || this.canvasEl.height !== targetH) {
      this.canvasEl.width = targetW;
      this.canvasEl.height = targetH;
      this.targetFace = {
        cx: targetW * 0.5,
        cy: targetH * 0.49,
        w: Math.min(targetW, targetH) * 0.44,
        h: Math.min(targetW, targetH) * 0.52
      };
      this.smoothFace = { ...this.targetFace };
    }
  }

  private maybeDetectFace(nowMs: number) {
    if (!this.faceDetector || this.detectBusy) return;
    if (nowMs - this.lastDetectMs < 110) return;
    if (this.videoEl.readyState < 2 || !this.videoEl.videoWidth) return;

    this.detectBusy = true;
    this.lastDetectMs = nowMs;
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;
    const scaleX = w / this.videoEl.videoWidth;
    const scaleY = h / this.videoEl.videoHeight;

    void this.faceDetector
      .detect(this.videoEl)
      .then((faces) => {
        if (this.destroyed || !faces || faces.length === 0) return;
        const box = faces[0].boundingBox;
        if (!box || box.width < 12 || box.height < 12) return;
        this.targetFace = {
          cx: (box.x + box.width * 0.5) * scaleX,
          cy: (box.y + box.height * 0.5) * scaleY,
          w: box.width * scaleX,
          h: box.height * scaleY
        };
      })
      .catch(() => {
        this.faceDetector = null;
      })
      .finally(() => {
        this.detectBusy = false;
      });
  }

  private scheduleNextFrame = () => {
    if (this.destroyed) return;
    this.rafId = window.requestAnimationFrame(this.renderLoop);
  };

  private renderLoop = (nowMs: number) => {
    if (this.destroyed) return;
    if (this.videoEl.readyState >= 2 && this.videoEl.videoWidth > 0) {
      this.maybeUpdateCanvasSize();
      this.maybeDetectFace(nowMs);

      this.smoothFace = {
        cx: lerp(this.smoothFace.cx, this.targetFace.cx, 0.25),
        cy: lerp(this.smoothFace.cy, this.targetFace.cy, 0.25),
        w: lerp(this.smoothFace.w, this.targetFace.w, 0.25),
        h: lerp(this.smoothFace.h, this.targetFace.h, 0.25)
      };

      const timeSec = (nowMs - this.startMs) / 1000;
      renderCameraFilterFrame(
        this.ctx,
        this.videoEl,
        this.filterId,
        this.smoothFace,
        this.canvasEl.width,
        this.canvasEl.height,
        timeSec
      );
    }
    this.scheduleNextFrame();
  };

  public destroy() {
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    // Stop ONLY our synthesized canvas video track — never touch rawStream's audio/video tracks
    this.outputStream.getVideoTracks().forEach((t) => {
      if (!this.sourceStream.getTracks().some((raw) => raw.id === t.id)) {
        try {
          t.stop();
        } catch {}
      }
    });
    try {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
    } catch {}
  }
}
