import type { PlateColor } from '../config/constants';

export const SUMO_CONFIG = {
  maxEaten: 5,
  baseScale: 1.0,
  scaleStep: 0.12,
  eatDistanceThreshold: 68,
} as const;

export type SumoState = 'idle' | 'mouth_open' | 'chewing' | 'danger' | 'overeat';

export class SumoManager {
  public eatenCount = 0;
  public readonly maxEaten: number;
  public readonly eatenColors: PlateColor[] = [];
  public state: SumoState = 'idle';

  constructor(maxEaten: number = SUMO_CONFIG.maxEaten) {
    this.maxEaten = Math.max(1, maxEaten);
  }

  public getTargetScale(): number {
    return SUMO_CONFIG.baseScale + this.eatenCount * SUMO_CONFIG.scaleStep;
  }

  public isPenultimate(): boolean {
    return this.eatenCount === this.maxEaten - 1;
  }

  public isFull(): boolean {
    return this.eatenCount >= this.maxEaten;
  }

  public eatPlate(color: PlateColor): {
    eatenCount: number;
    targetScale: number;
    isPenultimate: boolean;
    isGameOver: boolean;
  } {
    this.eatenCount++;
    this.eatenColors.push(color);
    this.state = this.isFull() ? 'overeat' : 'chewing';

    return {
      eatenCount: this.eatenCount,
      targetScale: this.getTargetScale(),
      isPenultimate: this.isPenultimate(),
      isGameOver: this.isFull(),
    };
  }

  public resetForTea(): void {
    this.eatenCount = 0;
    this.eatenColors.length = 0;
    this.state = 'idle';
  }
}
