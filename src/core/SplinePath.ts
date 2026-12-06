import type { BridgeConfigItem, Vec2 } from './LevelData';

export interface SplineSample {
  dist: number;
  x: number;
  y: number;
  angle: number; // tangent angle in radians
}

/**
 * Centripetal/Uniform Catmull-Rom spline with Arc-Length Parameterization.
 * Ensures constant linear speed along the conveyor belt regardless of control point spacing.
 */
export interface SplineIntersection {
  x: number;
  y: number;
  distUnder: number;
  distOver: number;
  distStartOver: number;
  distEndOver: number;
  distStartUnder: number;
  distEndUnder: number;
  angleOver: number;
  bottomRange: [number, number];
  topRange: [number, number];
}

export class SplinePath {
  private readonly samples: SplineSample[] = [];
  private readonly totalLength: number;

  constructor(controlPoints: Vec2[], subdivisionsPerSegment = 48) {
    if (controlPoints.length < 2) {
      throw new Error('SplinePath requires at least 2 control points');
    }

    // Pad endpoints by reflecting so Catmull-Rom passes cleanly through first and last points
    const pts: Vec2[] = [
      {
        x: 2 * controlPoints[0].x - controlPoints[1].x,
        y: 2 * controlPoints[0].y - controlPoints[1].y,
      },
      ...controlPoints,
      {
        x: 2 * controlPoints[controlPoints.length - 1].x - controlPoints[controlPoints.length - 2].x,
        y: 2 * controlPoints[controlPoints.length - 1].y - controlPoints[controlPoints.length - 2].y,
      },
    ];

    const rawPoints: Vec2[] = [];
    const numSegments = pts.length - 3;

    for (let seg = 0; seg < numSegments; seg++) {
      const p0 = pts[seg];
      const p1 = pts[seg + 1];
      const p2 = pts[seg + 2];
      const p3 = pts[seg + 3];

      const steps = subdivisionsPerSegment;
      for (let i = 0; i < steps; i++) {
        const t = i / steps;
        rawPoints.push(SplinePath.catmullRom(p0, p1, p2, p3, t));
      }
    }
    rawPoints.push(controlPoints[controlPoints.length - 1]);

    // Build cumulative arc-length table
    let cumulative = 0;
    for (let i = 0; i < rawPoints.length; i++) {
      const curr = rawPoints[i];
      if (i > 0) {
        const prev = rawPoints[i - 1];
        cumulative += Math.hypot(curr.x - prev.x, curr.y - prev.y);
      }

      const prevForTan = rawPoints[Math.max(0, i - 1)];
      const nextForTan = rawPoints[Math.min(rawPoints.length - 1, i + 1)];
      const angle = Math.atan2(nextForTan.y - prevForTan.y, nextForTan.x - prevForTan.x);

      this.samples.push({
        dist: cumulative,
        x: curr.x,
        y: curr.y,
        angle,
      });
    }

    this.totalLength = cumulative;
  }

  private static catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
    const t2 = t * t;
    const t3 = t2 * t;
    return {
      x:
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y:
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    };
  }

  getTotalLength(): number {
    return this.totalLength;
  }

  getSamples(): readonly SplineSample[] {
    return this.samples;
  }

  /**
   * Returns interpolated {x, y, angle} at exact arc-length distance using binary search.
   */
  getPointAt(distance: number): { x: number; y: number; angle: number } {
    const n = this.samples.length;
    if (distance <= 0) {
      const s = this.samples[0];
      return { x: s.x, y: s.y, angle: s.angle };
    }
    if (distance >= this.totalLength) {
      const s = this.samples[n - 1];
      return { x: s.x, y: s.y, angle: s.angle };
    }

    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.samples[mid].dist <= distance) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const a = this.samples[lo];
    const b = this.samples[hi];
    const span = b.dist - a.dist;
    const t = span > 1e-6 ? (distance - a.dist) / span : 0;

    // Shortest-angle interpolation
    let dAngle = b.angle - a.angle;
    while (dAngle > Math.PI) dAngle -= Math.PI * 2;
    while (dAngle < -Math.PI) dAngle += Math.PI * 2;

    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: a.angle + dAngle * t,
    };
  }

  /**
   * Finds the closest point on the spline to (x, y) and returns its arc-length distance.
   */
  getClosestDistance(x: number, y: number): { distance: number; distSq: number } {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    for (let i = 0; i < this.samples.length; i++) {
      const s = this.samples[i];
      const dx = s.x - x;
      const dy = s.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }

    // Local linear refinement against neighboring segments
    let bestArcDist = this.samples[bestIdx].dist;
    const checkSeg = (idxA: number, idxB: number) => {
      if (idxA < 0 || idxB >= this.samples.length) return;
      const a = this.samples[idxA];
      const b = this.samples[idxB];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const lenSq = vx * vx + vy * vy;
      if (lenSq < 1e-6) return;
      const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / lenSq));
      const px = a.x + vx * t;
      const py = a.y + vy * t;
      const d2 = (px - x) * (px - x) + (py - y) * (py - y);
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestArcDist = a.dist + (b.dist - a.dist) * t;
      }
    };

    checkSeg(bestIdx - 1, bestIdx);
    checkSeg(bestIdx, bestIdx + 1);

    return { distance: bestArcDist, distSq: bestDistSq };
  }

  /**
   * Splits the spline into ~8px segments and performs pairwise segment intersection tests.
   * Ignores adjacent segments (index difference <= 100 points).
   * Earlier segment (indexBottom) passes UNDER; later segment (indexTop) passes OVER on a bridge.
   */
  public findSelfIntersections(minIndexSeparation = 100): SplineIntersection[] {
    const stepPx = 8;
    const halfSpanIdx = 10; // ~80px before and after intersection center
    const pts: SplineSample[] = [];
    for (let d = 0; d <= this.totalLength; d += stepPx) {
      const p = this.getPointAt(d);
      pts.push({ dist: d, x: p.x, y: p.y, angle: p.angle });
    }
    if (pts.length < 2) return [];

    const intersections: SplineIntersection[] = [];

    for (let i = 0; i < pts.length - 1; i++) {
      const a1 = pts[i];
      const a2 = pts[i + 1];
      for (let j = i + minIndexSeparation + 1; j < pts.length - 1; j++) {
        const b1 = pts[j];
        const b2 = pts[j + 1];

        const denom = (a2.x - a1.x) * (b2.y - b1.y) - (a2.y - a1.y) * (b2.x - b1.x);
        if (Math.abs(denom) < 1e-6) continue;

        const t = ((b1.x - a1.x) * (b2.y - b1.y) - (b1.y - a1.y) * (b2.x - b1.x)) / denom;
        const u = ((b1.x - a1.x) * (a2.y - a1.y) - (b1.y - a1.y) * (a2.x - a1.x)) / denom;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;

        const ix = a1.x + t * (a2.x - a1.x);
        const iy = a1.y + t * (a2.y - a1.y);

        // Merge duplicate hits within 120px
        if (intersections.some((it) => Math.hypot(it.x - ix, it.y - iy) < 120)) {
          continue;
        }

        const distUnder = a1.dist + t * (a2.dist - a1.dist);
        const distOver = b1.dist + u * (b2.dist - b1.dist);
        const overSample = this.getPointAt(distOver);

        // Expand topRange along upper spline until clearance from ALL lower-branch points (index diff > 80) >= 116px
        const clearanceSq = 116 * 116;
        const minDistSqToLower = (idx: number): number => {
          const p = pts[idx];
          const maxLowerIdx = Math.min(idx - 80, j - 80);
          let best = Infinity;
          for (let k = 0; k <= maxLowerIdx; k++) {
            const q = pts[k];
            const d2 = (p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y);
            if (d2 < best) best = d2;
          }
          return best;
        };

        let topStart = j;
        while (topStart > i + 80 && minDistSqToLower(topStart - 1) < clearanceSq) {
          topStart--;
        }
        let topEnd = j;
        while (topEnd < pts.length - 1 && minDistSqToLower(topEnd + 1) < clearanceSq) {
          topEnd++;
        }

        // Ensure minimum span + gentle ramp margin (+3 segments = +24px each side)
        topStart = Math.max(i + 5, Math.min(topStart - 3, j - halfSpanIdx));
        topEnd = Math.min(pts.length - 1, Math.max(topEnd + 3, j + halfSpanIdx));

        // Synchronize bottomRange with the expanded bridge + 30px plate radius clearance (no artificial length cap)
        const botClearanceSq = (116 + 30) * (116 + 30);
        const minDistSqToBridge = (idx: number): number => {
          const p = pts[idx];
          let best = Infinity;
          for (let k = topStart; k <= topEnd; k++) {
            const q = pts[k];
            const d2 = (p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y);
            if (d2 < best) best = d2;
          }
          return best;
        };

        let botStart = i;
        while (botStart > 0 && minDistSqToBridge(botStart - 1) < botClearanceSq) {
          botStart--;
        }
        let botEnd = i;
        while (botEnd < topStart - 2 && minDistSqToBridge(botEnd + 1) < botClearanceSq) {
          botEnd++;
        }
        botStart = Math.max(0, Math.min(botStart, i - halfSpanIdx));
        botEnd = Math.min(topStart - 2, Math.max(botEnd, i + halfSpanIdx));

        intersections.push({
          x: Math.round(ix),
          y: Math.round(iy),
          distUnder,
          distOver,
          distStartOver: pts[topStart].dist,
          distEndOver: pts[topEnd].dist,
          distStartUnder: pts[botStart].dist,
          distEndUnder: pts[botEnd].dist,
          angleOver: overSample.angle,
          bottomRange: [botStart, botEnd],
          topRange: [topStart, topEnd],
        });
      }
    }

    return intersections;
  }

  /**
   * Exports detected bridges in LevelConfig JSON format.
   */
  public toBridgeConfigs(): BridgeConfigItem[] {
    return this.findSelfIntersections().map((it) => ({
      x: it.x,
      y: it.y,
      angle: Number(it.angleOver.toFixed(4)),
      bottomRange: it.bottomRange,
      topRange: it.topRange,
    }));
  }
}
