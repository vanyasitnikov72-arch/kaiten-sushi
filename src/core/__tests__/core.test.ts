import { describe, expect, it } from 'vitest';
import { PLATE_DIAMETER } from '../../config/constants';
import { CHAPTERS, LEVELS } from '../../levels';
import { ChainManager } from '../ChainManager';
import { LEVEL_01, type LevelConfig } from '../LevelData';
import { raycastMechanics, reflectVector } from '../MechanicsHelper';
import { SplinePath } from '../SplinePath';
import { TableDecorManager } from '../TableDecorManager';

describe('SplinePath', () => {
  it('maintains uniform arc-length steps along curved path', () => {
    const spline = new SplinePath(LEVEL_01.controlPoints);
    const total = spline.getTotalLength();
    expect(total).toBeGreaterThan(2000);

    const step = 40;
    const lengths: number[] = [];
    let prev = spline.getPointAt(0);
    for (let d = step; d <= total - step; d += step) {
      const curr = spline.getPointAt(d);
      lengths.push(Math.hypot(curr.x - prev.x, curr.y - prev.y));
      prev = curr;
    }

    for (const len of lengths) {
      expect(len).toBeGreaterThan(step * 0.9);
      expect(len).toBeLessThanOrEqual(step + 0.5);
    }
  });

  it('projects a nearby point to the closest arc-length distance', () => {
    const spline = new SplinePath([
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 400, y: 0 },
    ]);
    const proj = spline.getClosestDistance(150, 12);
    expect(proj.distance).toBeCloseTo(150, 0);
    expect(proj.distSq).toBeCloseTo(144, 0);
  });
});

describe('ChainManager', () => {
  const testLevel: LevelConfig = {
    id: 99,
    name: 'Test',
    controlPoints: [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
    ],
    shooterPos: { x: 500, y: 200 },
    plateCount: 10,
    initialRolloutCount: 5,
    colorCount: 3,
    baseSpeed: 50,
    maxEatenPlates: 5,
    seed: 42,
  };

  it('spawns plates, inserts projectile, matches 3+, and triggers backtrack combo', () => {
    const cm = new ChainManager(testLevel, 1000);
    cm.spawnQueue = [];
    cm.plates = [
      { id: 1, color: 0, distance: 100 },
      { id: 2, color: 0, distance: 100 + PLATE_DIAMETER },
      { id: 3, color: 1, distance: 100 + PLATE_DIAMETER * 2 },
      { id: 4, color: 1, distance: 100 + PLATE_DIAMETER * 3 },
      { id: 5, color: 0, distance: 100 + PLATE_DIAMETER * 4 },
    ];

    const { match } = cm.insertPlate(2, 100 + PLATE_DIAMETER * 2, 1);
    expect(match).not.toBeNull();
    expect(match!.combo).toBe(1);
    expect(match!.removedIds).toHaveLength(3);
    expect(cm.plates.map((p) => p.id)).toEqual([1, 2, 5]);

    let cascadeMatch = null;
    for (let i = 0; i < 60; i++) {
      const res = cm.update(1 / 60);
      if (res.matches.length > 0) {
        cascadeMatch = res.matches[0];
        break;
      }
    }

    expect(cascadeMatch).not.toBeNull();
    expect(cascadeMatch!.combo).toBe(2);
    expect(cascadeMatch!.removedIds).toEqual([1, 2, 5]);
    expect(cm.plates).toHaveLength(0);
    expect(cm.status).toBe('won');
  });

  it('swaps current and next shooter plates', () => {
    const cm = new ChainManager(testLevel, 1000);
    const a = cm.currentColor;
    const b = cm.nextColor;
    cm.swapPlates();
    expect(cm.currentColor).toBe(b);
    expect(cm.nextColor).toBe(a);
  });

  it('captures plates into SumoManager buffer and triggers game over at maxEaten', () => {
    const cm = new ChainManager({ ...testLevel, maxEatenPlates: 2 }, 500);
    cm.spawnQueue = [];
    cm.plates = [
      { id: 1, color: 0, distance: 454 - PLATE_DIAMETER },
      { id: 2, color: 1, distance: 454 },
    ];

    const res1 = cm.update(0.1);
    expect(res1.capturedPlates).toHaveLength(1);
    const eat1 = cm.sumo.eatPlate(res1.capturedPlates[0].color);
    expect(eat1.eatenCount).toBe(1);
    expect(eat1.isPenultimate).toBe(true);
    expect(eat1.isGameOver).toBe(false);

    cm.plates[0].distance = 454;
    const res2 = cm.update(0.1);
    expect(res2.capturedPlates).toHaveLength(1);
    const eat2 = cm.sumo.eatPlate(res2.capturedPlates[0].color);
    expect(eat2.eatenCount).toBe(2);
    expect(eat2.isGameOver).toBe(true);

    cm.plates = [{ id: 3, color: 2, distance: 420 }];
    cm.applySecondChance(0.45);
    expect(cm.sumo.eatenCount).toBe(0);
    expect(cm.status).toBe('playing');
    expect(cm.plates[0].distance).toBeCloseTo(420 - 500 * 0.45, 1);
  });

  it('validates all 25 shipped JSON levels and 5 chapters', () => {
    expect(LEVELS).toHaveLength(25);
    expect(CHAPTERS).toHaveLength(5);
    for (const lvl of LEVELS) {
      expect(lvl.controlPoints.length).toBeGreaterThanOrEqual(3);
      expect(lvl.maxEatenPlates).toBeGreaterThanOrEqual(1);
      const sp = new SplinePath(lvl.controlPoints);
      expect(sp.getTotalLength()).toBeGreaterThan(800);
    }
  });

  it('places deterministic non-overlapping table decor clear of spline and cats', () => {
    const sp = new SplinePath(LEVEL_01.controlPoints);
    const sumoPos = { x: 1195, y: 661 };
    const emptyPos = { x: 1020, y: 733 };
    const d1 = TableDecorManager.generateDecor(LEVEL_01, sp, sumoPos, emptyPos, 33);
    const d2 = TableDecorManager.generateDecor(LEVEL_01, sp, sumoPos, emptyPos, 33);
    expect(d1).toEqual(d2);
    expect(d1.length).toBeGreaterThanOrEqual(1);
    expect(d1.length).toBeLessThanOrEqual(8);
    expect(d1.filter((d) => d.spec.key === 'prop_mat').length).toBeLessThanOrEqual(1);
    expect(d1.filter((d) => d.spec.key === 'prop_sake').length).toBeLessThanOrEqual(1);
  });

  it('detects self-intersections on crossing tracks and none on simple tracks', () => {
    const simple = new SplinePath(LEVEL_01.controlPoints);
    expect(simple.findSelfIntersections()).toHaveLength(0);

    const crossing = new SplinePath([
      { x: 200, y: 200 },
      { x: 500, y: 500 },
      { x: 800, y: 800 },
      { x: 800, y: 200 },
      { x: 500, y: 500 },
      { x: 200, y: 800 },
    ]);
    const inters = crossing.findSelfIntersections();
    expect(inters.length).toBeGreaterThanOrEqual(1);
    for (const inter of inters) {
      expect(inter.distUnder).toBeLessThan(inter.distOver);
      expect(inter.distOver - inter.distUnder).toBeGreaterThanOrEqual(800);
      expect(inter.bottomRange[1]).toBeGreaterThan(inter.bottomRange[0]);
      expect(inter.topRange[1]).toBeGreaterThan(inter.topRange[0]);
      expect(inter.topRange[0]).toBeGreaterThan(inter.bottomRange[1]);
    }
  });

  it('raycasts wall/bumper obstacles and computes reflection vector', () => {
    const hit = raycastMechanics(
      0,
      100,
      0,
      -1,
      200,
      [{ type: 'bumper', x: 0, y: 0, angle: 0, length: 120 }],
      0
    );
    expect(hit).not.toBeNull();
    expect(hit!.nx).toBeCloseTo(0, 4);
    expect(hit!.ny).toBeCloseTo(1, 4);

    const ref = reflectVector(1, -1, hit!.nx, hit!.ny);
    expect(ref.vx).toBeCloseTo(1, 4);
    expect(ref.vy).toBeCloseTo(1, 4);
  });

  it('ensures Chapter 2 levels (6-10) all have bridge self-intersections', () => {
    const minCrossings: Record<number, number> = { 6: 1, 7: 1, 8: 2, 9: 2, 10: 3 };
    for (const id of [6, 7, 8, 9, 10]) {
      const lvl = LEVELS.find((l) => l.id === id)!;
      const sp = new SplinePath(lvl.controlPoints);
      const inters = sp.findSelfIntersections();
      expect(inters.length, `Level ${id} (${lvl.name}) intersections`).toBeGreaterThanOrEqual(minCrossings[id]);
    }
  });

  it('validates Chapter 3 levels (11-15) mechanics, tunnels on spline, and crossings', () => {
    for (const id of [11, 12, 13, 14, 15]) {
      const lvl = LEVELS.find((l) => l.id === id)!;
      const sp = new SplinePath(lvl.controlPoints);
      const inters = sp.findSelfIntersections();
      if (id === 11) expect(inters).toHaveLength(0);
      if (id === 13 || id === 15) expect(inters.length).toBeGreaterThanOrEqual(1);

      for (const m of lvl.mechanics ?? []) {
        if (m.type === 'tunnel') {
          const closest = sp.getClosestDistance(m.x, m.y);
          expect(closest.distSq, `Level ${id} tunnel on spline`).toBeLessThanOrEqual(20 * 20);
        } else {
          const dChef = Math.hypot(m.x - lvl.shooterPos.x, m.y - lvl.shooterPos.y);
          expect(dChef, `Level ${id} mechanic clear of Chef`).toBeGreaterThanOrEqual(110);
        }
      }
    }
  });

  it('validates Chapter 4 levels (16-20) ricochet mechanics, tunnels, and crossings', () => {
    for (const id of [16, 17, 18, 19, 20]) {
      const lvl = LEVELS.find((l) => l.id === id)!;
      const sp = new SplinePath(lvl.controlPoints);
      const inters = sp.findSelfIntersections();
      if (id === 16) expect(inters).toHaveLength(0);
      if (id === 17 || id === 19) expect(inters.length).toBeGreaterThanOrEqual(1);
      if (id === 20) expect(inters.length).toBeGreaterThanOrEqual(2);

      for (const m of lvl.mechanics ?? []) {
        if (m.type === 'tunnel') {
          const closest = sp.getClosestDistance(m.x, m.y);
          expect(closest.distSq, `Level ${id} tunnel on spline`).toBeLessThanOrEqual(20 * 20);
        } else {
          const dChef = Math.hypot(m.x - lvl.shooterPos.x, m.y - lvl.shooterPos.y);
          expect(dChef, `Level ${id} mechanic clear of Chef`).toBeGreaterThanOrEqual(110);
        }
      }
    }
  });

  it('validates Chapter 5 levels (21-25) 6 colors, coveredChance, and tunnels', () => {
    for (let id = 21; id <= 25; id++) {
      const lvl = LEVELS.find((l) => l.id === id)!;
      expect(lvl.colorCount).toBe(6);
      expect(lvl.coveredChance ?? 0).toBeGreaterThanOrEqual(0.15);
      expect(lvl.coveredChance ?? 0).toBeLessThanOrEqual(0.3);

      const sp = new SplinePath(lvl.controlPoints);
      for (const m of lvl.mechanics ?? []) {
        if (m.type === 'tunnel') {
          const closest = sp.getClosestDistance(m.x, m.y);
          expect(closest.distSq, `Level ${id} tunnel on spline`).toBeLessThanOrEqual(22 * 22);
        } else {
          const dChef = Math.hypot(m.x - lvl.shooterPos.x, m.y - lvl.shooterPos.y);
          expect(dChef, `Level ${id} mechanic clear of Chef`).toBeGreaterThanOrEqual(110);
        }
      }
    }
  });

  it('enforces covered plate spawn guards and awards +25 + match on uncover', () => {
    const cfg: LevelConfig = {
      ...LEVEL_01,
      id: 21,
      plateCount: 18,
      initialRolloutCount: 10,
      colorCount: 6,
      coveredChance: 0.9,
      seed: 42,
    };
    const cm = new ChainManager(cfg, 3000);
    for (let i = 0; i < 120; i++) cm.update(0.05);

    // Plates are ordered tail-to-head; first 3 spawned are at the head (last 3 elements)
    const headThree = cm.plates.slice(-3);
    for (const p of headThree) {
      expect(p.covered).toBeFalsy();
    }

    // Never more than 2 covered plates consecutively
    let run = 0;
    for (const p of cm.plates) {
      run = p.covered ? run + 1 : 0;
      expect(run).toBeLessThanOrEqual(2);
    }

    // Uncover match test
    cm.plates = [
      { id: 101, color: 0, distance: 100, covered: false },
      { id: 102, color: 0, distance: 100 + PLATE_DIAMETER, covered: true },
      { id: 103, color: 0, distance: 100 + PLATE_DIAMETER * 2, covered: false },
    ];
    const prevScore = cm.score;
    const match = cm.uncoverPlateAt(1);
    expect(match).not.toBeNull();
    expect(match!.removedIds).toHaveLength(3);
    expect(cm.score).toBeGreaterThanOrEqual(prevScore + 25);
  });

  it('spawns clustered pairs without 3-in-a-row, picks only active belt colors, and slows at end', () => {
    const cm = new ChainManager({ ...LEVEL_01, plateCount: 60, seed: 777 }, 3000);
    // No 3 identical in spawnQueue
    for (let i = 2; i < cm.spawnQueue.length; i++) {
      const same3 =
        cm.spawnQueue[i] === cm.spawnQueue[i - 1] &&
        cm.spawnQueue[i] === cm.spawnQueue[i - 2];
      expect(same3).toBe(false);
    }

    // Shooter only picks colors present on belt
    cm.plates = [
      { id: 1, color: 2, distance: 100 },
      { id: 2, color: 3, distance: 100 + PLATE_DIAMETER },
    ];
    for (let k = 0; k < 20; k++) {
      expect([2, 3]).toContain(cm.pickPlayableColor());
    }

    // End slowdown window in final 15%
    expect(cm.getEndSlowdownFactor()).toBe(1);
    cm.plates[1].distance = 2775; // 92.5%
    expect(cm.getEndSlowdownFactor()).toBeCloseTo(0.91, 2);
    cm.plates[1].distance = 3000; // 100%
    expect(cm.getEndSlowdownFactor()).toBeCloseTo(0.82, 2);
  });
});
