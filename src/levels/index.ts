import type { LevelConfig } from '../core/LevelData';
import level01 from './level_01.json';
import level02 from './level_02.json';
import level03 from './level_03.json';
import level04 from './level_04.json';
import level05 from './level_05.json';
import level06 from './level_06.json';
import level07 from './level_07.json';
import level08 from './level_08.json';
import level09 from './level_09.json';
import level10 from './level_10.json';
import level11 from './level_11.json';
import level12 from './level_12.json';
import level13 from './level_13.json';
import level14 from './level_14.json';
import level15 from './level_15.json';
import level16 from './level_16.json';
import level17 from './level_17.json';
import level18 from './level_18.json';
import level19 from './level_19.json';
import level20 from './level_20.json';
import level21 from './level_21.json';
import level22 from './level_22.json';
import level23 from './level_23.json';
import level24 from './level_24.json';
import level25 from './level_25.json';

export interface ChapterMeta {
  id: number;
  title: string;
  subtitle: string;
  startLevel: number; // 1-based level id
  endLevel: number;   // 1-based level id
}

export const CHAPTERS: readonly ChapterMeta[] = [
  { id: 1, title: 'Уютный старт', subtitle: 'Классическая лента, 4 цвета', startLevel: 1, endLevel: 5 },
  { id: 2, title: 'Японские мостики', subtitle: 'Пересечения с мостами, 5 цветов', startLevel: 6, endLevel: 10 },
  { id: 3, title: 'За ширмой', subtitle: 'Стенки-ширмы и туннели', startLevel: 11, endLevel: 15 },
  { id: 4, title: 'Мастер рикошета', subtitle: 'Бортики-рикошеты и колокольчики', startLevel: 16, endLevel: 20 },
  { id: 5, title: 'Час пик', subtitle: 'Тарелки под крышкой, 6 цветов и все механики', startLevel: 21, endLevel: 25 },
];

export const LEVELS: LevelConfig[] = [
  level01 as unknown as LevelConfig,
  level02 as unknown as LevelConfig,
  level03 as unknown as LevelConfig,
  level04 as unknown as LevelConfig,
  level05 as unknown as LevelConfig,
  level06 as unknown as LevelConfig,
  level07 as unknown as LevelConfig,
  level08 as unknown as LevelConfig,
  level09 as unknown as LevelConfig,
  level10 as unknown as LevelConfig,
  level11 as unknown as LevelConfig,
  level12 as unknown as LevelConfig,
  level13 as unknown as LevelConfig,
  level14 as unknown as LevelConfig,
  level15 as unknown as LevelConfig,
  level16 as unknown as LevelConfig,
  level17 as unknown as LevelConfig,
  level18 as unknown as LevelConfig,
  level19 as unknown as LevelConfig,
  level20 as unknown as LevelConfig,
  level21 as unknown as LevelConfig,
  level22 as unknown as LevelConfig,
  level23 as unknown as LevelConfig,
  level24 as unknown as LevelConfig,
  level25 as unknown as LevelConfig,
];
