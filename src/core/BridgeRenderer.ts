import type Phaser from 'phaser';
import type { SplineIntersection, SplinePath } from './SplinePath';

export interface BridgeGraphicsLayers {
  shadowG: Phaser.GameObjects.Graphics;
  deckG: Phaser.GameObjects.Graphics;
  railingG: Phaser.GameObjects.Graphics;
}

export const BRIDGE_HALF_SPAN = 108; // ~84px core + 24px gentle entrance/exit ramps

/**
 * Smooth trapezoid elevation curve h(t) in [0, 1]:
 * 0 -> 1 on first 25% (ramp up), 1 in middle 50% (flat arch), 1 -> 0 on last 25% (ramp down).
 */
export function getBridgeElevation(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.25) {
    const s = clamped / 0.25;
    return s * s * (3 - 2 * s);
  }
  if (clamped > 0.75) {
    const s = (1 - clamped) / 0.25;
    return s * s * (3 - 2 * s);
  }
  return 1;
}

/**
 * Returns the [dStart, dEnd] arc-length span and elevation h in [0, 1] at arc distance `d`, or 0 if off-bridge.
 */
export function getElevationAtDistance(
  _spline: SplinePath,
  intersections: SplineIntersection[],
  d: number
): { onDeck: boolean; inDepthZone: boolean; h: number } {
  let maxH = 0;
  let onDeck = false;
  let inDepthZone = false;

  for (const it of intersections) {
    const dStart = it.distStartOver;
    const dEnd = it.distEndOver;
    if (d >= dStart - 36 && d <= dEnd + 36) {
      inDepthZone = true;
    }
    if (d >= dStart && d <= dEnd && dEnd > dStart) {
      onDeck = true;
      const t = (d - dStart) / (dEnd - dStart);
      maxH = Math.max(maxH, getBridgeElevation(t));
    }
  }

  return { onDeck, inDepthZone, h: maxH };
}

interface BridgePoint {
  d: number;
  t: number;
  h: number;
  x: number;
  y: number;
  nx: number;
  ny: number;
}

function fillRibbon(
  g: Phaser.GameObjects.Graphics,
  pts: BridgePoint[],
  halfWidthFn: (p: BridgePoint) => number,
  color: number,
  alpha: number,
  offsetFn?: (p: BridgePoint) => { x: number; y: number }
): void {
  const poly: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const hw = halfWidthFn(p);
    const off = offsetFn ? offsetFn(p) : { x: 0, y: 0 };
    poly.push({ x: p.x + p.nx * hw + off.x, y: p.y + p.ny * hw + off.y });
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    const hw = halfWidthFn(p);
    const off = offsetFn ? offsetFn(p) : { x: 0, y: 0 };
    poly.push({ x: p.x - p.nx * hw + off.x, y: p.y - p.ny * hw + off.y });
  }
  g.fillStyle(color, alpha);
  g.fillPoints(poly, true);
}

/**
 * Draws procedural 3D-elevated curved Japanese bridges along each intersection's `topRange` spline curve.
 */
export function drawProceduralBridges(
  layers: BridgeGraphicsLayers,
  spline: SplinePath,
  intersections: SplineIntersection[],
  beltWidth: number
): void {
  const { shadowG, deckG, railingG } = layers;
  shadowG.clear();
  deckG.clear();
  railingG.clear();

  if (intersections.length === 0) return;

  for (const it of intersections) {
    const dStart = it.distStartOver;
    const dEnd = it.distEndOver;
    const span = dEnd - dStart;
    if (span < 16) continue;

    const pts: BridgePoint[] = [];
    for (let d = dStart; d < dEnd; d += 6) {
      const p = spline.getPointAt(d);
      const t = (d - dStart) / span;
      pts.push({ d, t, h: getBridgeElevation(t), x: p.x, y: p.y, nx: -Math.sin(p.angle), ny: Math.cos(p.angle) });
    }
    const pEnd = spline.getPointAt(dEnd);
    pts.push({
      d: dEnd,
      t: 1,
      h: 0,
      x: pEnd.x,
      y: pEnd.y,
      nx: -Math.sin(pEnd.angle),
      ny: Math.cos(pEnd.angle),
    });

    // 1. Compact arch shadow: offset (4*h, 10*h), alpha 0.35
    fillRibbon(
      shadowG,
      pts,
      (p) => (beltWidth * 0.5 + 8) * (1 + 0.05 * p.h) * (0.65 + 0.35 * p.h),
      0x1e0d04,
      0.35,
      (p) => ({ x: 4 * p.h, y: 10 * p.h })
    );

    // 2. Smooth volumetric deck: single closed polygons (no segment-by-segment stroke artifacts)
    fillRibbon(deckG, pts, (p) => (beltWidth * 0.5 + 9) * (1 + 0.09 * p.h), 0x3a1f0d, 1);
    fillRibbon(deckG, pts, (p) => (beltWidth * 0.5 + 5) * (1 + 0.09 * p.h), 0xa46c46, 1);
    fillRibbon(
      deckG,
      pts,
      (p) => (beltWidth * 0.5 + 2) * (1 + 0.09 * p.h),
      0xdeb080,
      0.75,
      () => ({ x: 0, y: -2 })
    );
    fillRibbon(deckG, pts, (p) => beltWidth * 0.5 * (1 + 0.09 * p.h), 0x664026, 1);

    // Sparse, soft plank seams: ~19px on top, ~13px on outer 25% ramps (dark line only, inset 4px)
    let seamD = dStart + 12;
    while (seamD < dEnd - 8) {
      const t = (seamD - dStart) / span;
      const h = getBridgeElevation(t);
      const isRamp = t < 0.25 || t > 0.75;
      const step = isRamp ? 13 : 19;
      const p = spline.getPointAt(seamD);
      const nx = -Math.sin(p.angle);
      const ny = Math.cos(p.angle);
      const seamHalfW = beltWidth * 0.5 * (1 + 0.09 * h) - 4;

      deckG.lineStyle(1.5, 0x2e180b, 0.35);
      deckG.lineBetween(
        p.x - nx * seamHalfW,
        p.y - ny * seamHalfW,
        p.x + nx * seamHalfW,
        p.y + ny * seamHalfW
      );

      seamD += step;
    }

    // 3. Smooth red lacquer railings (+5px outward) with tapered ends on first/last 15%
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const tMid = (a.t + b.t) * 0.5;
      const endTaper = tMid < 0.15 ? tMid / 0.15 : tMid > 0.85 ? (1 - tMid) / 0.15 : 1;
      const thickScale = 0.45 + 0.55 * endTaper;
      const railAlpha = Math.min(1, 0.25 + 0.75 * endTaper);

      const offA = beltWidth * 0.5 * (1 + 0.09 * a.h) + 5;
      const offB = beltWidth * 0.5 * (1 + 0.09 * b.h) + 5;

      for (const side of [-1, 1] as const) {
        const ax = a.x + a.nx * offA * side;
        const ay = a.y + a.ny * offA * side;
        const bx = b.x + b.nx * offB * side;
        const by = b.y + b.ny * offB * side;

        railingG.lineStyle(10 * thickScale, 0x2b1408, railAlpha);
        railingG.lineBetween(ax, ay, bx, by);

        railingG.lineStyle(6 * thickScale, 0xb83227, railAlpha);
        railingG.lineBetween(ax, ay, bx, by);

        railingG.lineStyle(1.5 * thickScale, 0xe06452, 0.9 * railAlpha);
        railingG.lineBetween(ax, ay - 1.5, bx, by - 1.5);
      }
    }

    // Giboshi posts at start, end, and every ~35px along both rails (tapered at ends)
    const postCount = Math.max(2, Math.round(span / 35) + 1);
    for (let k = 0; k < postCount; k++) {
      const d = dStart + (span * k) / (postCount - 1);
      const t = (d - dStart) / span;
      const h = getBridgeElevation(t);
      const endTaper = t < 0.15 ? t / 0.15 : t > 0.85 ? (1 - t) / 0.15 : 1;
      const postScale = 0.6 + 0.4 * endTaper;

      const p = spline.getPointAt(d);
      const nx = -Math.sin(p.angle);
      const ny = Math.cos(p.angle);
      const off = beltWidth * 0.5 * (1 + 0.09 * h) + 5;

      for (const side of [-1, 1] as const) {
        const px = p.x + nx * off * side;
        const py = p.y + ny * off * side;
        railingG.fillStyle(0x2b1408, 1).fillCircle(px, py, 6 * postScale);
        railingG.fillStyle(0xb83227, 1).fillCircle(px, py, 4.5 * postScale);
        railingG.fillStyle(0xe8b84b, 1).fillCircle(px, py, 2.5 * postScale);
      }
    }
  }
}
