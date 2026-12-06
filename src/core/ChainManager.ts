import {
  BACKTRACK_SPEED,
  DANGER_THRESHOLD,
  INITIAL_ROLLOUT_SPEED,
  PLATE_DIAMETER,
  PLATE_SPECS,
  type PlateColor,
} from '../config/constants';
import {
  DEFAULT_MAX_EATEN_PLATES,
  type LevelConfig,
  type PlateBonus,
  type PlateEntity,
} from './LevelData';
import { SUMO_CONFIG, SumoManager } from './SumoManager';

const TOUCH_EPS = 0.5;
const BONUS_TYPES: readonly PlateBonus[] = ['wasabi', 'soy', 'ginger', 'chopsticks'];

export interface MatchEvent {
  removedIds: number[];
  color: PlateColor;
  combo: number;
  points: number;
  centerDistance: number;
  bonuses: PlateBonus[];
  wasabiBlastIds: number[];
}

export interface CapturedPlateEvent {
  id: number;
  color: PlateColor;
  distance: number;
}

export interface ChainStepResult {
  matches: MatchEvent[];
  capturedPlates: CapturedPlateEvent[];
  backtrackTriggered: boolean;
  gameOver: boolean;
  victory: boolean;
}

/**
 * Pure 1D Zuma chain logic (no Phaser dependency).
 * Plates are ordered from tail (index 0, closest to spawn at dist=0)
 * to head (index length-1, closest to louza at totalLength).
 */
export class ChainManager {
  public plates: PlateEntity[] = [];
  public spawnQueue: PlateColor[] = [];
  public currentColor: PlateColor;
  public currentSpriteKey: string;
  public nextColor: PlateColor;
  public nextSpriteKey: string;
  public score = 0;
  public maxCombo = 1;
  public readonly sumo: SumoManager;
  public status: 'playing' | 'won' | 'lost' = 'playing';

  // Active bonus timers (seconds)
  public soyTimer = 0;
  public gingerTimer = 0;
  public chopsticksTimer = 0;
  public bellSlowTimer = 0;

  private readonly totalLength: number;
  private readonly baseSpeed: number;
  private readonly initialRolloutCount: number;
  private readonly colorCount: number;
  private readonly coveredChance: number;
  private nextId = 1;
  private rngState: number;
  private spawnedTotal = 0;
  private consecutiveCovered = 0;
  private activeCombo = 0;
  private spawnBonusQueue: (PlateBonus | undefined)[] = [];

  // Set of plate IDs that are the right-side boundary of an attracting gap
  private attractingRightIds = new Set<number>();

  constructor(config: LevelConfig, totalLength: number) {
    this.totalLength = totalLength;
    this.baseSpeed = config.baseSpeed;
    this.initialRolloutCount = config.initialRolloutCount;
    this.colorCount = Math.max(2, Math.min(6, config.colorCount));
    const explicitCovered = config.coveredChance ?? 0;
    this.coveredChance =
      explicitCovered > 0
        ? Math.min(1, explicitCovered)
        : config.id >= 21
          ? Math.min(0.4, 0.15 + (config.id - 21) * 0.03)
          : 0;
    this.sumo = new SumoManager(config.maxEatenPlates ?? DEFAULT_MAX_EATEN_PLATES);
    this.rngState = (config.seed ?? Date.now()) >>> 0 || 1;

    this.spawnQueue = this.generateSpawnQueue(config.plateCount, config.id);
    this.spawnBonusQueue = this.generateBonusQueue(config.plateCount);
    this.currentColor = this.pickPlayableColor();
    this.currentSpriteKey = this.pickVariantKey(this.currentColor);
    this.nextColor = this.pickPlayableColor();
    this.nextSpriteKey = this.pickVariantKey(this.nextColor);
  }

  public pickVariantKey(color: PlateColor): string {
    const variants = PLATE_SPECS[color].variants;
    return variants[Math.floor(this.nextRandom() * variants.length)];
  }

  private generateBonusQueue(count: number): (PlateBonus | undefined)[] {
    const bonuses: (PlateBonus | undefined)[] = new Array(count).fill(undefined);
    for (let i = 6; i < count - 2; i += 8) {
      const idx = Math.floor(this.nextRandom() * BONUS_TYPES.length);
      bonuses[i] = BONUS_TYPES[idx];
    }
    return bonuses;
  }

  private nextRandom(): number {
    // Mulberry32 PRNG
    let t = (this.rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private getPairChanceForLevel(levelId: number): number {
    if (levelId <= 5) return 0.55;
    if (levelId <= 10) return 0.5;
    if (levelId <= 15) return 0.45;
    if (levelId <= 20) return 0.4;
    return 0.38;
  }

  private generateSpawnQueue(count: number, levelId = 1): PlateColor[] {
    const queue: PlateColor[] = [];
    const pairChance = this.getPairChanceForLevel(levelId);

    for (let i = 0; i < count; i++) {
      let color: PlateColor;
      if (queue.length >= 2 && queue[i - 1] === queue[i - 2]) {
        // Never spawn 3 identical colors in a row
        const offset = 1 + Math.floor(this.nextRandom() * Math.max(1, this.colorCount - 1));
        color = ((queue[i - 1] + offset) % this.colorCount) as PlateColor;
      } else if (queue.length >= 1 && this.nextRandom() < pairChance) {
        // Cluster into pairs according to chapter pairChance
        color = queue[i - 1];
      } else {
        color = Math.floor(this.nextRandom() * this.colorCount) as PlateColor;
      }
      queue.push(color);
    }
    return queue;
  }

  public pickPlayableColor(): PlateColor {
    if (this.plates.length > 0) {
      const present = new Set<PlateColor>();
      for (const p of this.plates) present.add(p.color);
      const presentArr = Array.from(present);

      // In critical danger (>65% path), boost chance of matching an existing pair on the belt
      if (this.getDangerRatio() > 0.65) {
        const pairColors: PlateColor[] = [];
        for (let i = 0; i < this.plates.length - 1; i++) {
          const a = this.plates[i];
          const b = this.plates[i + 1];
          if (
            !a.covered &&
            !b.covered &&
            a.color === b.color &&
            b.distance - a.distance <= PLATE_DIAMETER + TOUCH_EPS
          ) {
            pairColors.push(a.color);
          }
        }
        if (pairColors.length > 0 && this.nextRandom() < 0.62) {
          return pairColors[Math.floor(this.nextRandom() * pairColors.length)];
        }
      }

      return presentArr[Math.floor(this.nextRandom() * presentArr.length)];
    }

    if (this.spawnQueue.length > 0) {
      const idx = Math.floor(this.nextRandom() * Math.min(8, this.spawnQueue.length));
      return this.spawnQueue[idx];
    }
    return Math.floor(this.nextRandom() * this.colorCount) as PlateColor;
  }

  /**
   * Smoothly slows the belt by up to 18% when the head plate enters the final 15% of the track.
   */
  public getEndSlowdownFactor(): number {
    const danger = this.getDangerRatio();
    if (danger <= 0.85) return 1;
    const t = Math.min(1, (danger - 0.85) / 0.15);
    return 1 - 0.18 * t;
  }

  public swapPlates(): void {
    if (this.status !== 'playing') return;
    const tmpColor = this.currentColor;
    const tmpKey = this.currentSpriteKey;
    this.currentColor = this.nextColor;
    this.currentSpriteKey = this.nextSpriteKey;
    this.nextColor = tmpColor;
    this.nextSpriteKey = tmpKey;
  }

  public consumeShooterPlate(): { color: PlateColor; spriteKey: string } {
    const firedColor = this.currentColor;
    const firedKey = this.currentSpriteKey;
    this.currentColor = this.nextColor;
    this.currentSpriteKey = this.nextSpriteKey;
    this.nextColor = this.pickPlayableColor();
    this.nextSpriteKey = this.pickVariantKey(this.nextColor);
    return { color: firedColor, spriteKey: firedKey };
  }

  public getDangerRatio(): number {
    if (this.plates.length === 0) return 0;
    const headDist = this.plates[this.plates.length - 1].distance;
    return Math.min(1, Math.max(0, headDist / this.totalLength));
  }

  public isDanger(): boolean {
    return this.getDangerRatio() >= DANGER_THRESHOLD;
  }

  public update(dtSeconds: number): ChainStepResult {
    const result: ChainStepResult = {
      matches: [],
      capturedPlates: [],
      backtrackTriggered: false,
      gameOver: false,
      victory: false,
    };

    if (this.status !== 'playing') return result;

    // Tick active bonus timers
    if (this.soyTimer > 0) this.soyTimer = Math.max(0, this.soyTimer - dtSeconds);
    if (this.gingerTimer > 0) this.gingerTimer = Math.max(0, this.gingerTimer - dtSeconds);
    if (this.chopsticksTimer > 0) this.chopsticksTimer = Math.max(0, this.chopsticksTimer - dtSeconds);
    if (this.bellSlowTimer > 0) this.bellSlowTimer = Math.max(0, this.bellSlowTimer - dtSeconds);

    // 1. Spawn new plates from queue when tail has room
    this.trySpawnPlate();

    // 2. Determine conveyor speed (initial rollout, ginger reverse, soy slow, bell slow, or normal)
    let speed =
      this.spawnedTotal < this.initialRolloutCount && this.spawnQueue.length > 0
        ? INITIAL_ROLLOUT_SPEED
        : this.baseSpeed;
    if (this.soyTimer > 0 || this.bellSlowTimer > 0) speed *= 0.38;
    if (this.gingerTimer > 0) {
      speed = -140;
    } else {
      speed *= this.getEndSlowdownFactor();
    }

    // 3. Advance (or reverse) the tail segment
    if (this.plates.length > 0) {
      const prevGapClosedIndices: number[] = [];
      const wasTouching = new Array<boolean>(this.plates.length).fill(false);
      for (let i = 0; i < this.plates.length - 1; i++) {
        wasTouching[i] = this.plates[i + 1].distance - this.plates[i].distance <= PLATE_DIAMETER + TOUCH_EPS;
      }

      if (speed >= 0) {
        // Move tail plate forward
        this.plates[0].distance += speed * dtSeconds;
        for (let i = 1; i < this.plates.length; i++) {
          const minDist = this.plates[i - 1].distance + PLATE_DIAMETER;
          if (this.plates[i].distance < minDist) {
            if (!wasTouching[i - 1]) {
              prevGapClosedIndices.push(i);
            }
            this.plates[i].distance = minDist;
          }
        }
      } else {
        // Ginger reverse: roll all plates back gently, clamped at 0
        const delta = speed * dtSeconds; // negative
        for (let i = 0; i < this.plates.length; i++) {
          this.plates[i].distance = Math.max(i * 2, this.plates[i].distance + delta);
        }
      }

      // 4. Process backtrack (reverse attraction) for segments whose left gap has matching colors
      for (let i = 1; i < this.plates.length; i++) {
        const rightPlate = this.plates[i];
        if (!this.attractingRightIds.has(rightPlate.id)) continue;

        const leftPlate = this.plates[i - 1];
        if (leftPlate.color !== rightPlate.color) {
          this.attractingRightIds.delete(rightPlate.id);
          continue;
        }

        const gap = rightPlate.distance - leftPlate.distance;
        if (gap > PLATE_DIAMETER + TOUCH_EPS) {
          // Pull this contiguous segment backward
          const step = Math.min(gap - PLATE_DIAMETER, BACKTRACK_SPEED * dtSeconds);
          let segEnd = i;
          while (
            segEnd + 1 < this.plates.length &&
            this.plates[segEnd + 1].distance - this.plates[segEnd].distance <= PLATE_DIAMETER + TOUCH_EPS
          ) {
            segEnd++;
          }
          for (let j = i; j <= segEnd; j++) {
            this.plates[j].distance -= step;
          }
        }

        // Check if gap just closed
        if (this.plates[i].distance - this.plates[i - 1].distance <= PLATE_DIAMETER + TOUCH_EPS) {
          this.plates[i].distance = this.plates[i - 1].distance + PLATE_DIAMETER;
          this.attractingRightIds.delete(rightPlate.id);
          prevGapClosedIndices.push(i);
        }
      }

      // 5. Check matches at any gaps that closed this frame (backtrack cascades)
      for (const idx of prevGapClosedIndices) {
        if (idx >= 0 && idx < this.plates.length) {
          const match = this.resolveMatchAt(idx, true);
          if (match) {
            result.matches.push(match);
            result.backtrackTriggered = true;
          }
        }
      }
    }

    // 6. Sumo Cat captures plates within eatDistanceThreshold of the belt end
    const captureDist = Math.max(0, this.totalLength - SUMO_CONFIG.eatDistanceThreshold);
    while (
      this.plates.length > 0 &&
      this.plates[this.plates.length - 1].distance >= captureDist
    ) {
      const captured = this.plates.pop()!;
      this.attractingRightIds.delete(captured.id);
      result.capturedPlates.push({
        id: captured.id,
        color: captured.color,
        distance: captured.distance,
      });
    }

    // 7. Try spawning again in case tail moved enough
    this.trySpawnPlate();

    // 8. Check win / lose conditions
    if (this.sumo.isFull()) {
      this.status = 'lost';
      result.gameOver = true;
    } else if (this.spawnQueue.length === 0 && this.plates.length === 0) {
      this.status = 'won';
      result.victory = true;
    }

    return result;
  }

  /**
   * Second chance (Rewarded Video - Green Tea):
   * Resets Sumo Cat satiety and rolls the entire chain back by 45% of path length.
   */
  public applySecondChance(rollbackRatio = 0.45): void {
    this.sumo.resetForTea();
    this.status = 'playing';

    const rollbackDist = this.totalLength * rollbackRatio;
    for (const plate of this.plates) {
      plate.distance -= rollbackDist;
    }

    // Return plates pushed behind spawn (distance < 0) back into spawnQueue
    const pushedBack: PlateColor[] = [];
    while (this.plates.length > 0 && this.plates[0].distance < 0) {
      const p = this.plates.shift()!;
      this.attractingRightIds.delete(p.id);
      pushedBack.push(p.color);
    }
    if (pushedBack.length > 0) {
      this.spawnQueue.unshift(...pushedBack);
    }
  }

  public activateBellSlow(durationSeconds = 4): void {
    this.bellSlowTimer = Math.max(this.bellSlowTimer, durationSeconds);
    this.score += 250;
  }

  private trySpawnPlate(): void {
    while (this.spawnQueue.length > 0) {
      if (this.plates.length === 0) {
        const color = this.spawnQueue.shift()!;
        const bonus = this.spawnBonusQueue.shift();
        const canCover =
          !bonus &&
          this.spawnedTotal >= 3 &&
          this.consecutiveCovered < 2 &&
          this.coveredChance > 0;
        const covered = canCover && this.nextRandom() < this.coveredChance;
        this.consecutiveCovered = covered ? this.consecutiveCovered + 1 : 0;
        this.plates.unshift({
          id: this.nextId++,
          color,
          spriteKey: this.pickVariantKey(color),
          distance: 0,
          bonus,
          covered,
        });
        this.spawnedTotal++;
      } else if (this.plates[0].distance >= PLATE_DIAMETER) {
        const color = this.spawnQueue.shift()!;
        const bonus = this.spawnBonusQueue.shift();
        const canCover =
          !bonus &&
          this.spawnedTotal >= 3 &&
          this.consecutiveCovered < 2 &&
          this.coveredChance > 0;
        const covered = canCover && this.nextRandom() < this.coveredChance;
        this.consecutiveCovered = covered ? this.consecutiveCovered + 1 : 0;
        this.plates.unshift({
          id: this.nextId++,
          color,
          spriteKey: this.pickVariantKey(color),
          distance: this.plates[0].distance - PLATE_DIAMETER,
          bonus,
          covered,
        });
        this.spawnedTotal++;
      } else {
        break;
      }
    }
  }

  /**
   * Uncovers a cloche-covered plate at `index`, awards +25 points,
   * and immediately checks if uncovering formed a 3+ match.
   */
  public uncoverPlateAt(index: number): MatchEvent | null {
    const plate = this.plates[index];
    if (!plate || !plate.covered) return null;
    plate.covered = false;
    this.score += 25;
    return this.resolveMatchAt(index, false);
  }

  /**
   * Inserts a projectile plate into the chain near hitIndex.
   * `insertAfter` should be determined by projecting (hitPos -> projPos) onto the spline tangent.
   * Returns any immediate MatchEvent triggered by the insertion.
   */
  public insertPlate(
    hitIndex: number,
    projectedDistance: number,
    color: PlateColor,
    insertAfterOverride?: boolean,
    spriteKey?: string
  ): { insertedId: number; match: MatchEvent | null } {
    const resolvedKey = spriteKey ?? this.pickVariantKey(color);
    if (this.plates.length === 0) {
      const entity: PlateEntity = {
        id: this.nextId++,
        color,
        spriteKey: resolvedKey,
        distance: Math.max(0, projectedDistance),
      };
      this.plates.push(entity);
      return { insertedId: entity.id, match: null };
    }

    const clampedHit = Math.max(0, Math.min(this.plates.length - 1, hitIndex));
    const targetPlate = this.plates[clampedHit];
    const insertAfter = insertAfterOverride ?? (projectedDistance >= targetPlate.distance);
    const insertIdx = insertAfter ? clampedHit + 1 : clampedHit;

    // Determine initial distance for the new plate
    let newDist: number;
    if (insertIdx === 0) {
      newDist = Math.max(0, this.plates[0].distance - PLATE_DIAMETER);
      // If tail is near 0, place at targetPlate.distance and push forward
      if (this.plates[0].distance < PLATE_DIAMETER) {
        newDist = this.plates[0].distance;
      }
    } else {
      newDist = this.plates[insertIdx - 1].distance + PLATE_DIAMETER;
      if (insertIdx < this.plates.length && this.plates[insertIdx].distance - newDist > PLATE_DIAMETER) {
        // Inserted into an existing gap
        newDist = Math.max(newDist, Math.min(projectedDistance, this.plates[insertIdx].distance - PLATE_DIAMETER));
      }
    }

    const entity: PlateEntity = {
      id: this.nextId++,
      color,
      spriteKey: resolvedKey,
      distance: newDist,
    };
    this.plates.splice(insertIdx, 0, entity);

    // Push forward any overlapping plates ahead of insertIdx
    for (let i = insertIdx + 1; i < this.plates.length; i++) {
      const minDist = this.plates[i - 1].distance + PLATE_DIAMETER;
      if (this.plates[i].distance < minDist) {
        this.plates[i].distance = minDist;
      } else {
        break;
      }
    }

    // Reset combo for a fresh player shot
    this.activeCombo = 0;
    const match = this.resolveMatchAt(insertIdx, false);

    // Ensure shooter colors remain valid if chain was nearly empty
    if (this.spawnQueue.length === 0 && this.plates.length > 0) {
      const present = new Set(this.plates.map((p) => p.color));
      if (!present.has(this.currentColor)) {
        this.currentColor = this.pickPlayableColor();
        this.currentSpriteKey = this.pickVariantKey(this.currentColor);
      }
      if (!present.has(this.nextColor)) {
        this.nextColor = this.pickPlayableColor();
        this.nextSpriteKey = this.pickVariantKey(this.nextColor);
      }
    }

    return { insertedId: entity.id, match };
  }

  private resolveMatchAt(index: number, isCascade: boolean): MatchEvent | null {
    if (index < 0 || index >= this.plates.length) return null;
    if (this.plates[index].covered) return null;
    const targetColor = this.plates[index].color;

    let left = index;
    while (
      left > 0 &&
      !this.plates[left - 1].covered &&
      this.plates[left - 1].color === targetColor &&
      this.plates[left].distance - this.plates[left - 1].distance <= PLATE_DIAMETER + TOUCH_EPS
    ) {
      left--;
    }

    let right = index;
    while (
      right + 1 < this.plates.length &&
      !this.plates[right + 1].covered &&
      this.plates[right + 1].color === targetColor &&
      this.plates[right + 1].distance - this.plates[right].distance <= PLATE_DIAMETER + TOUCH_EPS
    ) {
      right++;
    }

    const count = right - left + 1;
    if (count < 3) return null;

    this.activeCombo = isCascade ? this.activeCombo + 1 : 1;
    this.maxCombo = Math.max(this.maxCombo, this.activeCombo);

    const removed = this.plates.splice(left, count);
    const removedIds = removed.map((p) => p.id);
    const centerDistance =
      (removed[0].distance + removed[removed.length - 1].distance) * 0.5;

    const bonuses: PlateBonus[] = [];
    for (const p of removed) {
      if (p.bonus) bonuses.push(p.bonus);
    }

    // Apply bonus effects
    const wasabiBlastIds: number[] = [];
    if (bonuses.includes('wasabi')) {
      const blastRadius = PLATE_DIAMETER * 3.5;
      for (let i = this.plates.length - 1; i >= 0; i--) {
        if (Math.abs(this.plates[i].distance - centerDistance) <= blastRadius) {
          const blasted = this.plates.splice(i, 1)[0];
          wasabiBlastIds.push(blasted.id);
          this.attractingRightIds.delete(blasted.id);
          if (blasted.bonus && !bonuses.includes(blasted.bonus)) {
            bonuses.push(blasted.bonus);
          }
        }
      }
    }
    if (bonuses.includes('soy')) this.soyTimer = 6.0;
    if (bonuses.includes('ginger')) this.gingerTimer = 3.0;
    if (bonuses.includes('chopsticks')) this.chopsticksTimer = 8.0;

    const points = (count * 100 + wasabiBlastIds.length * 150) * this.activeCombo;
    this.score += points;

    // Check if the newly formed gap has matching colors on both sides -> trigger backtrack!
    if (left > 0 && left < this.plates.length) {
      const leftBoundary = this.plates[left - 1];
      const rightBoundary = this.plates[left];
      if (leftBoundary.color === rightBoundary.color) {
        this.attractingRightIds.add(rightBoundary.id);
      }
    }

    return {
      removedIds,
      color: targetColor,
      combo: this.activeCombo,
      points,
      centerDistance,
      bonuses,
      wasabiBlastIds,
    };
  }
}
