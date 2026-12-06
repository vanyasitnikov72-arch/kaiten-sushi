export const GAME_WIDTH = 1920;
export const GAME_HEIGHT = 1080;

export const PLATE_RADIUS = 36;
export const PLATE_DIAMETER = PLATE_RADIUS * 2; // 72px (~112% of 64px belt width)

export const PROJECTILE_SPEED = 1380; // px/s
export const DEFAULT_CHAIN_SPEED = 80; // px/s
export const INITIAL_ROLLOUT_SPEED = 360; // px/s during initial fill
export const BACKTRACK_SPEED = 540; // px/s when attracting matching gap ends

export const DANGER_THRESHOLD = 0.8; // 80% of spline length

export type PlateColor = 0 | 1 | 2 | 3 | 4 | 5;

export interface PlateVisualSpec {
  id: PlateColor;
  key: string;
  variants: readonly [string, string, string];
  name: string;
  dish: string;
  hex: string;
  colorNum: number;
}

export const PLATE_SPECS: readonly PlateVisualSpec[] = [
  {
    id: 0,
    key: 'plate_red',
    variants: ['plate_red', 'plate_red_2', 'plate_red_3'],
    name: 'Красный',
    dish: 'Нигири с лососем / Эби',
    hex: '#E63946',
    colorNum: 0xe63946,
  },
  {
    id: 1,
    key: 'plate_green',
    variants: ['plate_green', 'plate_green_2', 'plate_green_3'],
    name: 'Зеленый',
    dish: 'Каппа-маки / Эдамаме',
    hex: '#55A630',
    colorNum: 0x55a630,
  },
  {
    id: 2,
    key: 'plate_yellow',
    variants: ['plate_yellow', 'plate_yellow_2', 'plate_yellow_3'],
    name: 'Желтый',
    dish: 'Тамаго',
    hex: '#F4C430',
    colorNum: 0xf4c430,
  },
  {
    id: 3,
    key: 'plate_blue',
    variants: ['plate_blue', 'plate_blue_2', 'plate_blue_3'],
    name: 'Синий',
    dish: 'Чай маття / Моти',
    hex: '#3A86FF',
    colorNum: 0x3a86ff,
  },
  {
    id: 4,
    key: 'plate_orange',
    variants: ['plate_orange', 'plate_orange_2', 'plate_orange_3'],
    name: 'Оранжевый',
    dish: 'Икура гункан',
    hex: '#F77F00',
    colorNum: 0xf77f00,
  },
  {
    id: 5,
    key: 'plate_purple',
    variants: ['plate_purple', 'plate_purple_2', 'plate_purple_3'],
    name: 'Фиолетовый',
    dish: 'Онигири / Унаги',
    hex: '#9D4EDD',
    colorNum: 0x9d4edd,
  },
] as const;

export const COLORS = {
  woodBg: 0xd8c3a5,
  woodDark: 0xb89f7d,
  beltDark: 0x2b1408,
  beltSlats: 0x4a2c18,
} as const;
