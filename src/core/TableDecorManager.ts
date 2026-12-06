import { GAME_HEIGHT, GAME_WIDTH } from '../config/constants';
import type { LevelConfig, Vec2 } from './LevelData';
import type { SplinePath } from './SplinePath';

export interface PropSpec {
  key: string;
  r: number;
  scale: number;
  allowRotation: boolean;
  maxAngleDeg?: number;
  hasSteam?: boolean;
  hasGlow?: boolean;
  isUnderlay?: boolean;
}

export const PROP_CATALOG: readonly PropSpec[] = [
  { key: 'prop_tea', r: 44, scale: 0.32, allowRotation: true, maxAngleDeg: 25, hasSteam: true },
  { key: 'prop_soy_bowl', r: 38, scale: 0.36, allowRotation: true, maxAngleDeg: 35 },
  { key: 'prop_chopsticks', r: 62, scale: 0.44, allowRotation: true, maxAngleDeg: 25 },
  { key: 'prop_mat', r: 92, scale: 0.56, allowRotation: true, maxAngleDeg: 15, isUnderlay: true },
  { key: 'prop_sake', r: 52, scale: 0.36, allowRotation: true, maxAngleDeg: 35 },
  { key: 'prop_ginger', r: 40, scale: 0.34, allowRotation: true, maxAngleDeg: 25 },
  { key: 'decor_bonsai', r: 64, scale: 0.62, allowRotation: true, maxAngleDeg: 25 },
  { key: 'decor_teapot', r: 50, scale: 0.48, allowRotation: true, maxAngleDeg: 35, hasSteam: true },
  { key: 'decor_fan', r: 56, scale: 0.56, allowRotation: true, maxAngleDeg: 30 },
  { key: 'decor_oshibori', r: 48, scale: 0.52, allowRotation: true, maxAngleDeg: 20 },
  { key: 'decor_lantern', r: 54, scale: 0.5, allowRotation: true, maxAngleDeg: 15, hasGlow: true },
  { key: 'decor_sakura_cup', r: 44, scale: 0.44, allowRotation: true, maxAngleDeg: 35 },
] as const;

export interface DecorPlacement {
  spec: PropSpec;
  x: number;
  y: number;
  angle: number; // radians
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    let t = (state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class TableDecorManager {
  public static generateDecor(
    level: LevelConfig,
    spline: SplinePath,
    sumoPos: Vec2,
    emptyStackPos: Vec2,
    trackHalfWidth = 42
  ): DecorPlacement[] {
    if (level.decor && level.decor.length > 0) {
      return level.decor.map((item) => {
        const spec = PROP_CATALOG.find((p) => p.key === item.key) ?? PROP_CATALOG[0];
        return {
          spec,
          x: item.x,
          y: item.y,
          angle: item.angle ?? 0,
        };
      });
    }

    const rng = mulberry32(level.id * 1337);
    const totalLen = spline.getTotalLength();
    const trackSamples: Vec2[] = [];
    for (let d = 0; d <= totalLen; d += 15) {
      const pt = spline.getPointAt(d);
      trackSamples.push({ x: pt.x, y: pt.y });
    }

    const placements: DecorPlacement[] = [];
    const usedKeys = new Set<string>();
    const targetCount = 6 + Math.floor(rng() * 3); // 6..8 items
    let matCount = 0;
    let sakeCount = 0;

    const isFreeSpot = (x: number, y: number, r: number): boolean => {
      // Corner exclusion zones (lanterns, sakura branches, bamboo, noren gate, HUD)
      if (x - r < 340 && y - r < 380) return false;
      if (x - r < 320 && y + r > GAME_HEIGHT - 260) return false;
      if (x + r > GAME_WIDTH - 340 && y - r < 280) return false;
      if (x + r > GAME_WIDTH - 260 && y + r > GAME_HEIGHT - 260) return false;

      if (Math.hypot(x - level.shooterPos.x, y - level.shooterPos.y) <= 145 + r) return false;
      if (Math.hypot(x - sumoPos.x, y - sumoPos.y) <= 160 + r) return false;
      if (Math.hypot(x - emptyStackPos.x, y - emptyStackPos.y) <= 160 + r) return false;

      const minTrackDistSq = (trackHalfWidth + r + 26) ** 2;
      for (let i = 0; i < trackSamples.length; i++) {
        const dx = x - trackSamples[i].x;
        const dy = y - trackSamples[i].y;
        if (dx * dx + dy * dy <= minTrackDistSq) return false;
      }

      for (const other of placements) {
        if (Math.hypot(x - other.x, y - other.y) <= other.spec.r + r + 28) return false;
      }
      return true;
    };

    const pickNextSpec = (): PropSpec => {
      // Guarantee at least 1 prop_tea on every level
      if (!usedKeys.has('prop_tea')) {
        return PROP_CATALOG.find((p) => p.key === 'prop_tea')!;
      }
      // Prefer unused prop types first to avoid duplicates
      const unused = PROP_CATALOG.filter(
        (p) =>
          !usedKeys.has(p.key) &&
          !(p.key === 'prop_mat' && matCount >= 1) &&
          !(p.key === 'prop_sake' && sakeCount >= 1)
      );
      if (unused.length > 0) {
        return unused[Math.floor(rng() * unused.length)];
      }
      const fallback = PROP_CATALOG.filter(
        (p) => p.key !== 'prop_mat' && p.key !== 'prop_sake'
      );
      return fallback[Math.floor(rng() * fallback.length)];
    };

    for (let attempt = 0; attempt < 140 && placements.length < targetCount; attempt++) {
      const spec = pickNextSpec();
      const x = 100 + rng() * (GAME_WIDTH - 200);
      const y = 115 + rng() * (GAME_HEIGHT - 215);

      if (!isFreeSpot(x, y, spec.r)) continue;

      const angle =
        spec.allowRotation && spec.maxAngleDeg
          ? ((rng() * 2 - 1) * spec.maxAngleDeg * Math.PI) / 180
          : 0;

      placements.push({ spec, x, y, angle });
      usedKeys.add(spec.key);

      if (spec.key === 'prop_mat') {
        matCount++;
        // Mini-composition on top of the bamboo mat (1-2 small props)
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const teaSpec = PROP_CATALOG.find((p) => p.key === 'prop_tea')!;
        const chopSpec = PROP_CATALOG.find((p) => p.key === 'prop_chopsticks')!;
        const soySpec = PROP_CATALOG.find((p) => p.key === 'prop_soy_bowl')!;

        if (!usedKeys.has('prop_tea') || rng() < 0.7) {
          const lx = -42;
          const ly = -16;
          placements.push({
            spec: teaSpec,
            x: x + lx * cos - ly * sin,
            y: y + lx * sin + ly * cos,
            angle: 0,
          });
          usedKeys.add('prop_tea');
        }

        const secondSpec = !usedKeys.has('prop_chopsticks') ? chopSpec : soySpec;
        const sx = 18;
        const sy = 36;
        placements.push({
          spec: secondSpec,
          x: x + sx * cos - sy * sin,
          y: y + sx * sin + sy * cos,
          angle: secondSpec.allowRotation ? angle : 0,
        });
        usedKeys.add(secondSpec.key);
      } else if (spec.key === 'prop_sake') {
        sakeCount++;
      }
    }

    return placements;
  }
}
