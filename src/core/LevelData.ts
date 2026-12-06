import type { PlateColor } from '../config/constants';

export interface Vec2 {
  x: number;
  y: number;
}

export interface DecorConfigItem {
  key: string;
  x: number;
  y: number;
  angle?: number;
}

export interface BridgeConfigItem {
  x: number;
  y: number;
  angle: number;
  bottomRange: [number, number];
  topRange: [number, number];
}

export type MechanicType = 'wall' | 'bumper' | 'tunnel' | 'bell';

export interface MechanicConfigItem {
  type: MechanicType;
  x: number;
  y: number;
  angle: number; // radians
  length: number; // 60..240px (wall/bumper/tunnel)
}

export interface LevelConfig {
  id: number;
  name: string;
  controlPoints: Vec2[];
  shooterPos: Vec2;
  sumoPos?: Vec2;
  plateCount: number;
  initialRolloutCount: number;
  colorCount: number; // 3..6
  baseSpeed: number; // px/s
  maxEatenPlates: number; // Sumo Cat satiety buffer (default 5)
  coveredChance?: number; // 0..1 probability of covered cloche plate
  seed?: number;
  decor?: DecorConfigItem[];
  bridges?: BridgeConfigItem[];
  mechanics?: MechanicConfigItem[];
}

export const DEFAULT_MAX_EATEN_PLATES = 5;

export const LEVEL_01: LevelConfig = {
  id: 1,
  name: 'Уютный старт',
  shooterPos: { x: 930, y: 575 },
  plateCount: 45,
  initialRolloutCount: 16,
  colorCount: 4,
  baseSpeed: 78,
  maxEatenPlates: 5,
  seed: 101,
  controlPoints: [
    { x: -60, y: 270 },
    { x: 300, y: 250 },
    { x: 780, y: 195 },
    { x: 1380, y: 195 },
    { x: 1680, y: 325 },
    { x: 1710, y: 615 },
    { x: 1530, y: 870 },
    { x: 960, y: 922 },
    { x: 390, y: 870 },
    { x: 225, y: 630 },
    { x: 310, y: 405 },
    { x: 645, y: 355 },
    { x: 1185, y: 370 },
    { x: 1385, y: 530 },
    { x: 1320, y: 715 },
  ],
};

export type PlateBonus = 'wasabi' | 'soy' | 'ginger' | 'chopsticks';

export interface PlateEntity {
  id: number;
  color: PlateColor;
  spriteKey?: string;
  distance: number;
  bonus?: PlateBonus;
  covered?: boolean;
}
