import Phaser from 'phaser';
import {
  GAME_HEIGHT,
  GAME_WIDTH,
  PLATE_RADIUS,
  PLATE_SPECS,
  PROJECTILE_SPEED,
  type PlateColor,
} from '../config/constants';
import { drawProceduralBridges, getElevationAtDistance } from '../core/BridgeRenderer';
import { ChainManager } from '../core/ChainManager';
import { LEVEL_01, type LevelConfig, type PlateBonus } from '../core/LevelData';
import {
  createMechanicContainer,
  isPointUnderTunnel,
  raycastMechanics,
  reflectVector,
} from '../core/MechanicsHelper';
import { SplinePath, type SplineIntersection } from '../core/SplinePath';
import { SUMO_CONFIG } from '../core/SumoManager';
import { TableDecorManager } from '../core/TableDecorManager';
import { LEVELS } from '../levels';
import {
  initPlatformRuntime,
  registerAdHooks,
  showInterstitialAd,
  showRewardedAd,
} from '../sdk';
import { AdminPanel } from '../ui/AdminPanel';
import { FlipCounter } from '../ui/FlipCounter';
import { DEFAULT_AUDIO_SETTINGS, GameUI, type AudioSettings } from '../ui/GameUI';

interface FlyingPlate {
  sprite: Phaser.GameObjects.Image;
  shadow: Phaser.GameObjects.Image;
  color: PlateColor;
  spriteKey: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bounces?: number;
  lastBounceIdx?: number;
  lastBounceCooldown?: number;
}

const SLAT_SPACING = 38;
const BELT_WIDTH = 66;
const PLATE_SPRITE_SCALE = 0.355; // 256 * 0.355 ≈ 91px (~138% of belt bed, +16% larger)
const CHEF_BASE_SCALE = 0.38; // 512 * 0.38 ≈ 195px top-down cat
const CHEF_HOLD_RADIUS = 96;
const SUMO_BASE_SCALE = 0.56;

export class GameScene extends Phaser.Scene {
  private level: LevelConfig = LEVEL_01;
  private levelIndex = 0;
  private spline!: SplinePath;
  private chain!: ChainManager;

  private plateSprites = new Map<number, Phaser.GameObjects.Image>();
  private plateShadows = new Map<number, Phaser.GameObjects.Ellipse>();
  private plateVisualDist = new Map<number, number>();
  private plateFlyOffset = new Map<number, { x: number; y: number }>();
  private bonusGlows = new Map<number, Phaser.GameObjects.Image>();
  private projectiles: FlyingPlate[] = [];

  private beltSlatGraphics!: Phaser.GameObjects.Graphics;
  private bridgeSlatGraphics!: Phaser.GameObjects.Graphics;
  private intersections: SplineIntersection[] = [];
  private beltAnimOffset = 0;
  private aimGraphics!: Phaser.GameObjects.Graphics;
  private mechanicContainers: Phaser.GameObjects.Container[] = [];
  private bellCooldowns: number[] = [];
  private plateCloches = new Map<number, Phaser.GameObjects.Container>();
  private gateX = 68;
  private gateSide: 'left' | 'right' | 'none' = 'none';

  // Shooter (Chef Cat)
  private shooterGroup!: Phaser.GameObjects.Container;
  private chefSprite!: Phaser.GameObjects.Image;
  private shooterCurrentPlate!: Phaser.GameObjects.Image;
  private shooterNextPlate!: Phaser.GameObjects.Image;
  private sweatDrop!: Phaser.GameObjects.Arc;
  private aimAngle = -Math.PI / 2;
  private shootCooldown = 0;
  private isReloading = false;

  // Louza (Sumo Cat)
  private sumoGroup!: Phaser.GameObjects.Container;
  private sumoSprite!: Phaser.GameObjects.Image;
  private sumoDangerIcon!: Phaser.GameObjects.Text;
  private sumoPos = { x: 0, y: 0 };
  private sumoState: 'IDLE' | 'ANTICIPATE' | 'EATING' | 'FULL' = 'IDLE';
  private sumoScale = 1;
  private sumoWarning = false;
  private sumoGaugeSlots: Phaser.GameObjects.Arc[] = [];
  private emptyStack!: Phaser.GameObjects.Container;
  private emptyStackCount = 0;
  private suctionInFlight = 0;

  // HUD & HTML UI
  private scoreCounter!: FlipCounter;
  private remainingCounter!: FlipCounter;
  private hudLevel!: Phaser.GameObjects.Text;
  private hudBonuses!: Phaser.GameObjects.Text;
  private lastFlipSfxTime = 0;
  private ui!: GameUI;
  private adminPanel?: AdminPanel;
  private paused = false;
  private showMenuOnStart = false;
  private fastBelt = false;
  private teaUsedThisRun = false;
  private audioSettings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };
  private bgm: Phaser.Sound.WebAudioSound | Phaser.Sound.HTML5AudioSound | Phaser.Sound.NoAudioSound | null = null;

  constructor() {
    super('game');
  }

  init(data?: { level?: LevelConfig; levelIndex?: number; showMenu?: boolean }): void {
    if (data?.level) {
      this.level = data.level;
      this.levelIndex = data.levelIndex ?? 0;
    } else {
      this.levelIndex = data?.levelIndex ?? 0;
      this.level = LEVELS[this.levelIndex] ?? LEVEL_01;
    }
    this.showMenuOnStart = Boolean(data?.showMenu);
    this.spline = new SplinePath(this.level.controlPoints);
    this.intersections = this.spline.findSelfIntersections();
    this.chain = new ChainManager(this.level, this.spline.getTotalLength());
    this.plateSprites.clear();
    this.plateShadows.clear();
    this.plateVisualDist.clear();
    this.plateFlyOffset.clear();
    this.bonusGlows.clear();
    this.projectiles = [];
    this.shootCooldown = 0;
    this.isReloading = false;
    this.sumoScale = 1;
    this.sumoWarning = false;
    this.sumoState = 'IDLE';
    this.sumoGaugeSlots = [];
    this.emptyStackCount = 0;
    this.suctionInFlight = 0;
    this.teaUsedThisRun = false;
    this.paused = false;
    this.fastBelt = false;
    this.beltAnimOffset = 0;
  }

  create(): void {
    document.body.dataset.scene = 'game';
    this.add.image(GAME_WIDTH / 2, GAME_HEIGHT / 2, 'bg_table').setDepth(0);

    this.drawConveyorBelt();
    this.beltSlatGraphics = this.add.graphics().setDepth(3);
    this.bridgeSlatGraphics = this.add.graphics().setDepth(11.3);
    this.aimGraphics = this.add.graphics().setDepth(17);

    this.createSumoCat();
    this.createTableDecor();
    this.createMechanics();
    this.createNorenGate();
    this.createShooterCat();
    this.createLanternLights();
    this.createSakuraAmbience();
    this.createHud();
    this.bindInput();
    this.ensureBgm();

    this.ui = new GameUI({
      onSelectLevel: (idx) => this.scene.restart({ levelIndex: idx }),
      onRestart: () => this.scene.restart({ levelIndex: this.levelIndex, level: this.level }),
      onNextLevel: () => {
        void showInterstitialAd(() => {
          if (this.levelIndex + 1 < LEVELS.length) {
            this.scene.restart({ levelIndex: this.levelIndex + 1 });
          } else {
            this.scene.restart({ levelIndex: 0 });
          }
        });
      },
      onGreenTea: () => this.handleGreenTeaSecondChance(),
      onPauseToggle: (isPaused) => {
        this.paused = isPaused;
        this.applyBgmVolume();
      },
      onMuteToggle: (isMuted) => {
        this.sound.mute = isMuted;
      },
      onAudioSettingsChange: (settings) => {
        this.audioSettings = settings;
        this.applyBgmVolume();
      },
    });
    this.ui.onReturnToMenu = () => this.scene.start('menu');
    registerAdHooks({
      onPause: () => {
        this.paused = true;
        this.applyBgmVolume();
      },
      onResume: () => {
        this.paused = false;
        this.applyBgmVolume();
      },
      onMute: () => {
        this.sound.mute = true;
      },
      onUnmute: () => {
        this.sound.mute = this.ui.isMuted();
        this.applyBgmVolume();
      },
    });
    void initPlatformRuntime();

    // Pikabu Games requirement: auto-pause and mute when browser tab is hidden
    const onVisibilityChange = () => {
      if (document.hidden) {
        this.paused = true;
        this.sound.mute = true;
        this.applyBgmVolume();
      } else {
        this.sound.mute = this.ui.isMuted();
        this.applyBgmVolume();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    this.events.once('shutdown', () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    });
    this.audioSettings = this.ui.getAudioSettings();
    if (this.showMenuOnStart) {
      this.ui.showMainMenu();
    } else {
      this.ui.setCurrentLevel(this.level.id);
    }

    const showAdmin = new URLSearchParams(window.location.search).get('admin') === '1';
    if (showAdmin) {
      this.adminPanel = new AdminPanel({
      onFeedOne: () => this.adminFeedPlate(),
      onSetDanger: () => this.adminSetDanger(),
      onTriggerOvereat: () => this.adminTriggerOvereat(),
      onTriggerTea: () => {
        this.teaUsedThisRun = false;
        this.ui.hideModal();
        void this.handleGreenTeaSecondChance();
      },
      onTriggerWasabi: () => {
        const dist =
          this.chain.plates.length > 0
            ? this.chain.plates[Math.floor(this.chain.plates.length / 2)].distance
            : this.spline.getTotalLength() * 0.4;
        this.spawnMatchEffect(dist, 1, 1, 450, ['wasabi']);
      },
      onTriggerSoy: () => {
        this.chain.soyTimer = 6.0;
      },
      onTriggerGinger: () => {
        this.chain.gingerTimer = 3.0;
      },
      onTriggerChopsticks: () => {
        this.chain.chopsticksTimer = 8.0;
      },
      onTriggerCombo3: () => {
        const dist =
          this.chain.plates.length > 0
            ? this.chain.plates[Math.floor(this.chain.plates.length / 2)].distance
            : this.spline.getTotalLength() * 0.5;
        this.spawnMatchEffect(dist, 0, 3, 900, []);
      },
      onTriggerWin: () => {
        this.chain.spawnQueue = [];
        this.chain.plates = [];
        this.chain.status = 'won';
        this.playSafeSound('sfx-win', 0.8);
        const hasNext = this.levelIndex + 1 < LEVELS.length;
        this.ui.showWinModal(this.level.id, this.chain.score, this.chain.maxCombo, hasNext);
      },
        onToggleFastBelt: () => {
          this.fastBelt = !this.fastBelt;
          return this.fastBelt;
        },
      });
    }

    this.events.once('shutdown', () => {
      this.ui.destroy();
      this.adminPanel?.destroy();
    });

    this.input.setDefaultCursor('url("assets/sprites/cursor_chopsticks.png") 0 0, pointer');
    this.input.mouse?.disableContextMenu();
  }

  private drawConveyorBelt(): void {
    const g = this.add.graphics().setDepth(2);
    const samples = this.spline.getSamples();

    const strokeSpline = (width: number, color: number, alpha: number, ox = 0, oy = 0) => {
      g.lineStyle(width, color, alpha);
      g.beginPath();
      samples.forEach((s, idx) => (idx === 0 ? g.moveTo(s.x + ox, s.y + oy) : g.lineTo(s.x + ox, s.y + oy)));
      g.strokePath();
    };

    // Soft drop shadow onto wooden table (+6px down-right)
    strokeSpline(BELT_WIDTH + 24, 0x2b1408, 0.35, 6, 6);
    // Warm dark-brown ink outline (#3A1F0D)
    strokeSpline(BELT_WIDTH + 18, 0x3a1f0d, 1);
    // Warm wooden outer rail
    strokeSpline(BELT_WIDTH + 10, 0x9c6644, 1);
    // Light highlight along top/inner edge
    strokeSpline(BELT_WIDTH + 4, 0xd4a373, 0.72, 0, -2);
    // Deep warm wood belt bed
    strokeSpline(BELT_WIDTH, 0x5c3a21, 1);

    // Draw procedural curved Japanese bridges at any spline self-intersections
    if (this.intersections.length > 0) {
      drawProceduralBridges(
        {
          shadowG: this.add.graphics().setDepth(10.8),
          deckG: this.add.graphics().setDepth(11.2),
          railingG: this.add.graphics().setDepth(11.3),
        },
        this.spline,
        this.intersections,
        BELT_WIDTH
      );
    }

    // Rounded wooden end-cap bumper at the end of the belt
    const end = this.spline.getPointAt(this.spline.getTotalLength());
    const cap = this.add.container(end.x, end.y).setRotation(end.angle).setDepth(3);
    const capShadow = this.add.ellipse(4, 6, 36, BELT_WIDTH + 20, 0x2b1408, 0.35);
    const capBody = this.add
      .rectangle(0, 0, 26, BELT_WIDTH + 14, 0x8d5b34)
      .setStrokeStyle(3.5, 0x3a1f0d);
    const capHighlight = this.add.rectangle(-4, 0, 6, BELT_WIDTH - 4, 0xd4a373, 0.6);
    cap.add([capShadow, capBody, capHighlight]);
  }

  private drawAnimatedBeltSlats(): void {
    const g = this.beltSlatGraphics;
    g.clear();
    this.bridgeSlatGraphics.clear();
    const total = this.spline.getTotalLength();

    for (let d = this.beltAnimOffset; d < total; d += SLAT_SPACING) {
      const { onDeck } = getElevationAtDistance(this.spline, this.intersections, d);
      if (onDeck) continue;

      const pt = this.spline.getPointAt(d);
      const slatHalfW = BELT_WIDTH * 0.44;
      const nx = -Math.sin(pt.angle) * slatHalfW;
      const ny = Math.cos(pt.angle) * slatHalfW;

      g.lineStyle(2, 0xe6c38d, 0.55);
      g.lineBetween(pt.x - nx + 2, pt.y - ny + 2, pt.x + nx + 2, pt.y + ny + 2);

      g.lineStyle(3.5, 0x3a1f0d, 0.82);
      g.lineBetween(pt.x - nx, pt.y - ny, pt.x + nx, pt.y + ny);
    }
  }

  private createTableDecor(): void {
    const emptyPos = { x: this.emptyStack.x, y: this.emptyStack.y };
    const placements = TableDecorManager.generateDecor(
      this.level,
      this.spline,
      this.sumoPos,
      emptyPos,
      BELT_WIDTH * 0.5
    );

    for (const item of placements) {
      const depth = item.spec.isUnderlay ? 1.1 : 1.5;

      // Silhouette shadow using copy of the same sprite tinted dark brown
      this.add
        .image(item.x + 4, item.y + 5, item.spec.key)
        .setScale(item.spec.scale)
        .setRotation(item.angle)
        .setTintFill(0x2b1408)
        .setAlpha(0.26)
        .setDepth(depth - 1);

      this.add
        .image(item.x, item.y, item.spec.key)
        .setScale(item.spec.scale)
        .setRotation(item.angle)
        .setAlpha(0.92)
        .setDepth(depth);

      // Gentle steam over tea cups & teapots
      if (item.spec.hasSteam) {
        this.add
          .particles(item.x, item.y - 12, 'particle_dot', {
            x: { min: -10, max: 10 },
            speedY: { min: -22, max: -14 },
            speedX: { min: -6, max: 6 },
            scale: { start: 0.45, end: 1.1 },
            alpha: { start: 0.35, end: 0 },
            tint: 0xffffff,
            lifespan: 2200,
            frequency: 420,
          })
          .setDepth(1.8);
      }

      // Subtle warm pulsing glow on table lanterns
      if (item.spec.hasGlow) {
        const lanternGlow = this.add
          .image(item.x, item.y, 'lantern_glow')
          .setScale(0.68)
          .setAlpha(0.12)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(1.9);
        this.tweens.add({
          targets: lanternGlow,
          alpha: 0.22,
          scale: 0.74,
          duration: 1900,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.InOut',
        });
      }
    }
  }

  private createMechanics(): void {
    this.mechanicContainers = [];
    this.bellCooldowns = [];
    const items = this.level.mechanics ?? [];
    for (const item of items) {
      const depth = item.type === 'tunnel' ? 15.5 : 13;
      this.mechanicContainers.push(createMechanicContainer(this, item, depth));
      this.bellCooldowns.push(0);
    }
  }

  private createNorenGate(): void {
    const start = this.spline.getPointAt(0);
    if (start.x < 40) {
      this.gateSide = 'left';
      this.gateX = 68;
    } else if (start.x > GAME_WIDTH - 40) {
      this.gateSide = 'right';
      this.gateX = GAME_WIDTH - 68;
    } else {
      this.gateSide = 'none';
      this.gateX = start.x;
    }

    const gateY = Phaser.Math.Clamp(start.y, 90, GAME_HEIGHT - 90);

    // Soft shadow under noren gate
    this.add
      .ellipse(this.gateX + 5, gateY + 6, 125, 165, 0x2b1408, 0.32)
      .setRotation(start.angle)
      .setDepth(13.5);

    this.add
      .image(this.gateX, gateY, 'noren_gate')
      .setScale(0.52)
      .setRotation(start.angle)
      .setDepth(14); // Above plates (depth 10) so plates emerge from under the blue curtain
  }

  private createLanternLights(): void {
    const lanternPositions = [
      { x: 78, y: 135, scale: 1.5 },
      { x: 1842, y: 135, scale: 1.5 },
      { x: 78, y: 955, scale: 1.5 },
    ];

    lanternPositions.forEach((lp, idx) => {
      const glow = this.add
        .image(lp.x, lp.y, 'lantern_glow')
        .setScale(lp.scale)
        .setAlpha(0.18)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(39);

      this.tweens.add({
        targets: glow,
        alpha: 0.27,
        scale: lp.scale * 1.05,
        duration: 2400,
        delay: idx * 750,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.InOut',
      });
    });
  }

  private createSakuraAmbience(): void {
    this.add
      .particles(0, 0, 'sakura_petal', {
        x: { min: -80, max: GAME_WIDTH * 0.75 },
        y: -24,
        lifespan: 12000,
        speedY: { min: 38, max: 65 },
        speedX: { min: 28, max: 52 },
        scale: { start: 0.85, end: 0.45 },
        rotate: { min: 0, max: 360 },
        alpha: { start: 0.75, end: 0 },
        frequency: 2400,
        maxParticles: 5,
      })
      .setDepth(42);
  }

  private createSumoCat(): void {
    const end = this.spline.getPointAt(this.spline.getTotalLength());

    // Use explicit level.sumoPos when provided; fallback to free pocket beside belt end
    const offsetX = end.x > 960 ? -125 : 125;
    const sumoX = this.level.sumoPos
      ? this.level.sumoPos.x
      : Phaser.Math.Clamp(end.x + offsetX, 240, GAME_WIDTH - 240);
    const sumoY = this.level.sumoPos
      ? this.level.sumoPos.y
      : Phaser.Math.Clamp(end.y - 54, 200, GAME_HEIGHT - 240);
    this.sumoPos = { x: sumoX, y: sumoY };

    // Soft grounding shadow beneath Sumo Cat
    this.add
      .ellipse(sumoX + 6, sumoY + 115, 220, 68, 0x2b1408, 0.34)
      .setDepth(13);

    this.sumoGroup = this.add.container(sumoX, sumoY).setDepth(16);
    this.sumoSprite = this.add.image(0, 0, 'sumo_idle').setScale(SUMO_BASE_SCALE).setFlipX(false);

    this.sumoDangerIcon = this.add
      .text(85, -110, '!', {
        fontFamily: 'Neucha, cursive, sans-serif',
        fontSize: '46px',
        fontStyle: 'bold',
        color: '#e63946',
        stroke: '#fff8ee',
        strokeThickness: 6,
      })
      .setOrigin(0.5)
      .setVisible(false);

    this.sumoGroup.add([this.sumoSprite, this.sumoDangerIcon]);

    // 5 colored plate-circle slots attached to lower belly inside sumoGroup so they scale cleanly with him
    const maxEaten = this.chain.sumo.maxEaten;
    const slotSpacing = 22;
    const startX = -((maxEaten - 1) * slotSpacing) / 2;
    for (let i = 0; i < maxEaten; i++) {
      const slot = this.add
        .circle(startX + i * slotSpacing, 58, 8.5, 0xfff8ee, 0.45)
        .setStrokeStyle(2.5, 0x3a1f0d, 0.9);
      this.sumoGroup.add(slot);
      this.sumoGaugeSlots.push(slot);
    }

    // Empty plates stack beside Sumo Cat (shifted 45px further left so grown Sumo never overlaps it)
    this.emptyStack = this.add
      .container(sumoX - 175, sumoY + 72)
      .setDepth(17);
  }

  private createShooterCat(): void {
    const { x, y } = this.level.shooterPos;

    // Stationary bamboo mat (makisu) under Chef Cat with softer shadow & warmer thin outline
    const mat = this.add.graphics().setDepth(12);
    mat.fillStyle(0x2b1408, 0.22).fillRoundedRect(x - 166, y - 104, 300, 224, 18);
    mat.fillStyle(0xdfb87f, 1).fillRoundedRect(x - 170, y - 110, 300, 224, 18);
    mat.lineStyle(2, 0x5c3a21, 0.65).strokeRoundedRect(x - 170, y - 110, 300, 224, 18);
    for (let my = y - 92; my <= y + 96; my += 14) {
      mat.lineStyle(1.5, 0x9c6644, 0.45);
      mat.lineBetween(x - 158, my, x + 118, my);
    }
    mat.lineStyle(2.5, 0x9b2226, 0.75);
    mat.lineBetween(x - 95, y - 104, x - 95, y + 108);
    mat.lineBetween(x + 75, y - 104, x + 75, y + 108);

    this.shooterGroup = this.add.container(x, y).setDepth(20);

    this.chefSprite = this.add.image(0, 0, 'chef_cat').setScale(CHEF_BASE_SCALE);
    this.chefSprite.rotation = this.aimAngle - Math.PI / 2;
    this.sweatDrop = this.add.circle(64, -56, 7, 0x3a86ff).setVisible(false);

    // Reserve plate placed completely outside the 360° rotation sweep of Chef Cat & active plate
    this.shooterNextPlate = this.add
      .image(-132, 82, this.chain.nextSpriteKey)
      .setScale(PLATE_SPRITE_SCALE * 0.72);

    // Active plate held between Chef Cat's paws
    this.shooterCurrentPlate = this.add
      .image(
        Math.cos(this.aimAngle) * CHEF_HOLD_RADIUS,
        Math.sin(this.aimAngle) * CHEF_HOLD_RADIUS,
        this.chain.currentSpriteKey
      )
      .setScale(PLATE_SPRITE_SCALE);

    this.shooterGroup.add([
      this.chefSprite,
      this.sweatDrop,
      this.shooterNextPlate,
      this.shooterCurrentPlate,
    ]);
  }

  private createHud(): void {
    const drawWoodenPlaque = (x: number, y: number, w: number, h: number) => {
      const g = this.add.graphics().setDepth(29);
      g.lineStyle(3, 0x3a1f0d, 0.85);
      g.lineBetween(x + 26, 0, x + 26, y);
      g.lineBetween(x + w - 26, 0, x + w - 26, y);

      // Soft drop shadow beneath wooden plaque
      g.fillStyle(0x2b1408, 0.34).fillRoundedRect(x + 4, y + 6, w, h, 12);
      // Warm hinoki plaque with #3A1F0D border
      g.fillStyle(0xe8c48e, 1).fillRoundedRect(x, y, w, h, 12);
      g.lineStyle(3, 0x3a1f0d, 1).strokeRoundedRect(x, y, w, h, 12);
      g.lineStyle(2, 0xfff3db, 0.6).lineBetween(x + 12, y + 5, x + w - 12, y + 5);
    };

    drawWoodenPlaque(28, 16, 330, 58);
    drawWoodenPlaque(376, 16, 265, 58);
    drawWoodenPlaque(659, 16, 215, 58);

    const textStyle: Phaser.Types.GameObjects.Text.TextStyle = {
      fontFamily: 'Neucha, cursive, system-ui, sans-serif',
      fontSize: '26px',
      fontStyle: 'bold',
      color: '#3a1f0d',
    };

    const playFlipClick = () => {
      const now = this.time.now;
      if (now - this.lastFlipSfxTime < 80) return;
      this.lastFlipSfxTime = now;
      this.playSafeSound('sfx-clack', 0.14, 1.3);
    };

    this.hudLevel = this.add.text(193, 45, `Ур. ${this.level.id}: ${this.level.name}`, textStyle).setOrigin(0.5).setDepth(30);

    this.add.text(394, 45, 'Счёт:', textStyle).setOrigin(0, 0.5).setDepth(30);
    this.scoreCounter = new FlipCounter(this, 545, 45, 5, 0, true, playFlipClick).setDepth(30);
    this.add.existing(this.scoreCounter);

    this.add.text(676, 45, 'Тарелок:', textStyle).setOrigin(0, 0.5).setDepth(30);
    const initialLeft = this.chain.plates.length + this.chain.spawnQueue.length;
    this.remainingCounter = new FlipCounter(this, 825, 45, 2, initialLeft, false, playFlipClick).setDepth(30);
    this.add.existing(this.remainingCounter);

    this.hudBonuses = this.add
      .text(896, 25, '', {
        ...textStyle,
        fontSize: '22px',
        color: '#fefae0',
        backgroundColor: '#2b1408',
        padding: { x: 14, y: 6 },
      })
      .setDepth(30)
      .setVisible(false);
  }

  private async handleGreenTeaSecondChance(): Promise<boolean> {
    if (this.teaUsedThisRun) return false;
    let rewarded = false;
    await showRewardedAd(() => {
      rewarded = true;
    });
    if (!rewarded) return false;

    this.teaUsedThisRun = true;
    this.playSafeSound('sfx-tea', 0.85);
    this.chain.applySecondChance(0.45);
    this.sumoScale = 1;
    this.sumoWarning = false;
    this.sumoState = 'IDLE';
    this.sumoSprite.setTexture('sumo_idle').clearTint();
    this.sumoDangerIcon.setVisible(false);
    this.setBgmRate(1.0);

    for (const slot of this.sumoGaugeSlots) {
      slot.setFillStyle(0xfff8ee, 0.38);
    }
    this.emptyStack.removeAll(true);
    this.emptyStackCount = 0;
    for (const p of this.chain.plates) {
      this.plateVisualDist.set(p.id, p.distance);
    }

    this.tweens.add({
      targets: this.sumoGroup,
      scaleX: 1,
      scaleY: 1,
      duration: 400,
      ease: 'Back.Out',
    });

    return true;
  }

  private bindInput(): void {
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.paused) return;
      const { x, y } = this.level.shooterPos;
      this.aimAngle = Math.atan2(pointer.y - y, pointer.x - x);
    });

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.paused || this.chain.status !== 'playing') return;

      if (pointer.rightButtonDown()) {
        this.handleSwap();
        return;
      }

      const { x, y } = this.level.shooterPos;
      if (Phaser.Math.Distance.Between(pointer.x, pointer.y, x, y) <= 68) {
        this.handleSwap();
        return;
      }

      this.aimAngle = Math.atan2(pointer.y - y, pointer.x - x);
      this.fireProjectile();
    });

    this.input.keyboard?.on('keydown-SPACE', () => {
      if (!this.paused && this.chain.status === 'playing') this.handleSwap();
    });

    this.input.keyboard?.on('keydown-R', () => {
      this.scene.restart({ levelIndex: this.levelIndex, level: this.level });
    });
  }

  private handleSwap(): void {
    this.chain.swapPlates();
    this.refreshShooterPlates();
    this.playSafeSound('sfx-clack', 0.45);
    this.tweens.add({
      targets: this.shooterCurrentPlate,
      scaleX: PLATE_SPRITE_SCALE * 1.2,
      scaleY: PLATE_SPRITE_SCALE * 1.2,
      duration: 70,
      yoyo: true,
    });
    this.tweens.add({
      targets: this.shooterNextPlate,
      scaleX: PLATE_SPRITE_SCALE * 0.88,
      scaleY: PLATE_SPRITE_SCALE * 0.88,
      duration: 70,
      yoyo: true,
    });
  }

  private fireProjectile(): void {
    if (this.shootCooldown > 0) return;
    this.shootCooldown = this.chain.chopsticksTimer > 0 ? 0.14 : 0.2;

    const { color, spriteKey } = this.chain.consumeShooterPlate();
    this.playSafeSound('sfx-throw', 0.55);

    const { x, y } = this.level.shooterPos;
    const px = x + Math.cos(this.aimAngle) * CHEF_HOLD_RADIUS;
    const py = y + Math.sin(this.aimAngle) * CHEF_HOLD_RADIUS;

    const speed = this.chain.chopsticksTimer > 0 ? PROJECTILE_SPEED * 1.45 : PROJECTILE_SPEED;
    const shadow = this.add.image(px + 5, py + 6, 'plate_shadow').setScale(0.95).setAlpha(0.85).setDepth(17);
    const sprite = this.add.image(px, py, spriteKey).setScale(PLATE_SPRITE_SCALE).setDepth(18);
    this.projectiles.push({
      sprite,
      shadow,
      color,
      spriteKey,
      x: px,
      y: py,
      vx: Math.cos(this.aimAngle) * speed,
      vy: Math.sin(this.aimAngle) * speed,
    });

    // Chef Cat throw lunge (+10px forward with stretch, then elastic return)
    this.tweens.killTweensOf(this.chefSprite);
    const lungeX = Math.cos(this.aimAngle) * 10;
    const lungeY = Math.sin(this.aimAngle) * 10;
    this.tweens.add({
      targets: this.chefSprite,
      x: lungeX,
      y: lungeY,
      scaleX: CHEF_BASE_SCALE * 0.92,
      scaleY: CHEF_BASE_SCALE * 1.1,
      duration: 65,
      ease: 'Quad.Out',
      onComplete: () => {
        this.tweens.add({
          targets: this.chefSprite,
          x: 0,
          y: 0,
          scaleX: CHEF_BASE_SCALE,
          scaleY: CHEF_BASE_SCALE,
          duration: 140,
          ease: 'Back.Out',
        });
      },
    });

    // Reload animation: reserve plate flies by arc from mat edge into paws over 130ms
    this.isReloading = true;
    this.refreshShooterPlates();
    this.tweens.killTweensOf(this.shooterCurrentPlate);
    this.shooterCurrentPlate.setPosition(-132, 82);
    this.shooterCurrentPlate.setScale(PLATE_SPRITE_SCALE * 0.72);
    this.tweens.add({
      targets: this.shooterCurrentPlate,
      x: Math.cos(this.aimAngle) * CHEF_HOLD_RADIUS,
      y: Math.sin(this.aimAngle) * CHEF_HOLD_RADIUS,
      scaleX: PLATE_SPRITE_SCALE,
      scaleY: PLATE_SPRITE_SCALE,
      duration: 130,
      ease: 'Cubic.Out',
      onComplete: () => {
        this.isReloading = false;
      },
    });
  }

  private refreshShooterPlates(): void {
    this.shooterCurrentPlate.setTexture(this.chain.currentSpriteKey);
    this.shooterNextPlate.setTexture(this.chain.nextSpriteKey);
  }

  update(time: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    if (this.shootCooldown > 0) this.shootCooldown = Math.max(0, this.shootCooldown - dt);

    // Smooth 360° top-down rotation (chef_topdown faces DOWN, so targetRotation = aimAngle - PI/2)
    const targetRot = this.aimAngle - Math.PI / 2;
    this.chefSprite.rotation = Phaser.Math.Angle.RotateTo(this.chefSprite.rotation, targetRot, 0.22);

    // Hold active plate cleanly between paws with rotation = 0
    if (!this.isReloading) {
      this.shooterCurrentPlate.setPosition(
        this.chefSprite.x + Math.cos(this.aimAngle) * CHEF_HOLD_RADIUS,
        this.chefSprite.y + Math.sin(this.aimAngle) * CHEF_HOLD_RADIUS
      );
      this.shooterCurrentPlate.rotation = 0;
    }

    if (!this.paused && this.chain.status === 'playing') {
      const simDt = this.fastBelt ? dt * 3 : dt;
      const stepResult = this.chain.update(simDt);
      this.handleChainEvents(stepResult);
      this.updateProjectiles(dt);
      this.updateBellCooldowns(dt);

      let beltSpeed = this.level.baseSpeed * (this.fastBelt ? 3 : 1);
      if (this.chain.soyTimer > 0 || this.chain.bellSlowTimer > 0) beltSpeed *= 0.38;
      if (this.chain.gingerTimer > 0) {
        beltSpeed = -210;
      } else {
        beltSpeed *= this.chain.getEndSlowdownFactor();
      }
      this.beltAnimOffset = (this.beltAnimOffset + beltSpeed * dt + SLAT_SPACING * 10) % SLAT_SPACING;
    }

    this.drawAnimatedBeltSlats();
    this.drawAimGuide();
    this.syncPlateSprites(dt);
    this.updateCatsMood(time);
    this.updateHud();
  }

  private updateBellCooldowns(dt: number): void {
    for (let i = 0; i < this.bellCooldowns.length; i++) {
      if (this.bellCooldowns[i] > 0) {
        this.bellCooldowns[i] = Math.max(0, this.bellCooldowns[i] - dt);
        if (this.bellCooldowns[i] <= 0) {
          this.mechanicContainers[i]?.setAlpha(1);
        }
      }
    }
  }

  private drawAimGuide(): void {
    const g = this.aimGraphics;
    g.clear();
    if (this.paused || this.chain.status !== 'playing') return;

    const isLaser = this.chain.chopsticksTimer > 0;
    const baseMaxDist = isLaser ? 850 : 320;
    const step = isLaser ? 28 : 28;
    const baseColor = isLaser ? 0xffbe0b : 0x2b1408;
    const baseAlpha = isLaser ? 0.9 : 0.45;
    const dotR = isLaser ? 6 : 4;

    let ox = this.level.shooterPos.x;
    let oy = this.level.shooterPos.y;
    let dx = Math.cos(this.aimAngle);
    let dy = Math.sin(this.aimAngle);
    const mechanics = this.level.mechanics ?? [];

    let ignoreIdx = -1;
    const maxBounces = 2;

    for (let bounce = 0; bounce <= maxBounces; bounce++) {
      const segMaxDist = bounce === 0 ? baseMaxDist : 240;
      const startOffset = bounce === 0 ? 112 : 16;
      const segAlpha = bounce === 0 ? baseAlpha : Math.max(0.35, 0.72 - bounce * 0.18);
      const segColor = bounce === 0 ? baseColor : 0xe8b84b;

      const hit =
        mechanics.length > 0
          ? raycastMechanics(ox, oy, dx, dy, segMaxDist, mechanics, 8, ignoreIdx)
          : null;

      const endDist = hit ? hit.t : segMaxDist;
      g.fillStyle(segColor, segAlpha);
      for (let d = startOffset; d <= endDist; d += step) {
        g.fillCircle(ox + dx * d, oy + dy * d, dotR);
      }

      if (!hit) break;

      if (hit.item.type === 'wall') {
        // Small X marker where aim stops at wall
        g.lineStyle(2.5, 0x3a1f0d, 0.75);
        g.lineBetween(hit.x - 6, hit.y - 6, hit.x + 6, hit.y + 6);
        g.lineBetween(hit.x - 6, hit.y + 6, hit.x + 6, hit.y - 6);
        break;
      }

      if (hit.item.type === 'bell') {
        g.fillStyle(0xffd166, 0.9).fillCircle(hit.x, hit.y, 5.5);
        break;
      }

      if (hit.item.type === 'bumper') {
        g.fillStyle(0xe8b84b, 0.95).fillCircle(hit.x, hit.y, 5.5);
        const ref = reflectVector(dx, dy, hit.nx, hit.ny);
        dx = ref.vx;
        dy = ref.vy;
        ox = hit.x + hit.nx * 3;
        oy = hit.y + hit.ny * 3;
        ignoreIdx = hit.index;
      }
    }
  }

  private updateProjectiles(dt: number): void {
    const hitRadiusSq = (PLATE_RADIUS * 1.95) ** 2;
    const substeps = 4;
    const subDt = dt / substeps;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      let hit = false;

      const mechanics = this.level.mechanics ?? [];

      for (let s = 0; s < substeps; s++) {
        if (proj.lastBounceCooldown && proj.lastBounceCooldown > 0) {
          proj.lastBounceCooldown = Math.max(0, proj.lastBounceCooldown - subDt);
          if (proj.lastBounceCooldown <= 0) {
            proj.lastBounceIdx = undefined;
          }
        }

        const prevX = proj.x;
        const prevY = proj.y;
        const stepDx = proj.vx * subDt;
        const stepDy = proj.vy * subDt;
        const stepLen = Math.hypot(stepDx, stepDy);

        if (mechanics.length > 0 && stepLen > 1e-4) {
          const ignoreIdx =
            proj.lastBounceCooldown && proj.lastBounceCooldown > 0
              ? (proj.lastBounceIdx ?? -1)
              : -1;
          const mHit = raycastMechanics(
            prevX,
            prevY,
            stepDx / stepLen,
            stepDy / stepLen,
            stepLen,
            mechanics,
            PLATE_RADIUS * 0.72,
            ignoreIdx
          );

          if (mHit) {
            if (mHit.item.type === 'bell') {
              const bellC = this.mechanicContainers[mHit.index];
              if ((this.bellCooldowns[mHit.index] ?? 0) <= 0) {
                this.chain.activateBellSlow(4);
                this.bellCooldowns[mHit.index] = 8;
                bellC?.setAlpha(0.45);
                this.playSafeSound('sfx-bell', 0.8);
                const toast = this.add
                  .text(mHit.x, mHit.y - 36, '+250 Замедление!', {
                    fontFamily: 'Neucha, cursive, sans-serif',
                    fontSize: '26px',
                    fontStyle: 'bold',
                    color: '#ffd166',
                    stroke: '#3a1f0d',
                    strokeThickness: 5,
                  })
                  .setOrigin(0.5)
                  .setDepth(26);
                this.tweens.add({
                  targets: toast,
                  y: mHit.y - 78,
                  alpha: 0,
                  duration: 900,
                  ease: 'Cubic.Out',
                  onComplete: () => toast.destroy(),
                });
              } else {
                this.playSafeSound('sfx-clack', 0.35);
              }
              if (bellC) {
                this.tweens.add({
                  targets: bellC,
                  scale: 1.18,
                  duration: 110,
                  yoyo: true,
                });
              }
              const spark = this.add.circle(mHit.x, mHit.y, 22, 0xffd166, 0.85).setDepth(22);
              this.tweens.add({
                targets: spark,
                scale: 1.9,
                alpha: 0,
                duration: 240,
                onComplete: () => spark.destroy(),
              });
              proj.sprite.destroy();
              proj.shadow.destroy();
              this.projectiles.splice(i, 1);
              hit = true;
              break;
            } else if (mHit.item.type === 'wall' || (proj.bounces ?? 0) >= 3) {
              // Destroy projectile on wall impact with brief flash & wall shake
              const flash = this.add.circle(mHit.x, mHit.y, 18, 0xfff3d6, 0.8).setDepth(22);
              this.tweens.add({
                targets: flash,
                scale: 1.7,
                alpha: 0,
                duration: 180,
                onComplete: () => flash.destroy(),
              });
              const wallC = this.mechanicContainers[mHit.index];
              if (wallC) {
                const origX = mHit.item.x;
                const origY = mHit.item.y;
                this.tweens.add({
                  targets: wallC,
                  x: origX + mHit.nx * -4,
                  y: origY + mHit.ny * -4,
                  duration: 55,
                  yoyo: true,
                  onComplete: () => wallC.setPosition(origX, origY),
                });
              }
              this.playSafeSound('sfx-clack', 0.45);
              proj.sprite.destroy();
              proj.shadow.destroy();
              this.projectiles.splice(i, 1);
              hit = true;
              break;
            } else {
              // Ricochet off bumper: push 3px out along normal + 45ms cooldown on same bumper
              const ref = reflectVector(proj.vx, proj.vy, mHit.nx, mHit.ny);
              proj.vx = ref.vx;
              proj.vy = ref.vy;
              proj.x = mHit.x + mHit.nx * 3;
              proj.y = mHit.y + mHit.ny * 3;
              proj.bounces = (proj.bounces ?? 0) + 1;
              proj.lastBounceIdx = mHit.index;
              proj.lastBounceCooldown = 0.045;

              const spark = this.add.circle(mHit.x, mHit.y, 16, 0xe8b84b, 0.9).setDepth(22);
              this.tweens.add({
                targets: spark,
                scale: 1.8,
                alpha: 0,
                duration: 200,
                onComplete: () => spark.destroy(),
              });
              this.playSafeSound('sfx-clack', 0.55);
              continue;
            }
          }
        }

        proj.x += stepDx;
        proj.y += stepDy;

        // If projectile itself is over a tunnel roof, skip plate collisions so it flies over
        const projOverTunnel =
          mechanics.length > 0 && isPointUnderTunnel(proj.x, proj.y, mechanics);

        let bestIdx = -1;
        let bestDistSq = hitRadiusSq;
        const activeBridge = this.intersections.find((it) => {
          const zoneRadius = Math.max(85, (it.distEndOver - it.distStartOver) * 0.52);
          return Math.hypot(proj.x - it.x, proj.y - it.y) <= zoneRadius;
        });

        for (let j = 0; !projOverTunnel && j < this.chain.plates.length; j++) {
          const p = this.chain.plates[j];
          const vDist = this.plateVisualDist.get(p.id) ?? p.distance;
          const segIdx = Math.round(vDist / 8);

          if (activeBridge) {
            // Inside a bridge zone, only collide with plates on the upper track (topRange)
            if (segIdx < activeBridge.topRange[0] || segIdx > activeBridge.topRange[1]) {
              continue;
            }
          } else if (
            this.intersections.some(
              (it) => segIdx >= it.bottomRange[0] && segIdx <= it.bottomRange[1]
            )
          ) {
            // Plates passing underneath a bridge cannot be hit directly
            continue;
          }
          const pt = this.spline.getPointAt(vDist);
          if (mechanics.length > 0 && isPointUnderTunnel(pt.x, pt.y, mechanics)) {
            continue;
          }
          const dx = pt.x - proj.x;
          const dy = pt.y - proj.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = j;
          }
        }

        if (bestIdx !== -1) {
          const targetPlate = this.chain.plates[bestIdx];

          // First hit on a covered plate knocks off its cloche (+25 pts) and checks for match
          if (targetPlate.covered) {
            const uncoverMatch = this.chain.uncoverPlateAt(bestIdx);
            const cloche = this.plateCloches.get(targetPlate.id);
            if (cloche) {
              this.plateCloches.delete(targetPlate.id);
              const dir = Math.random() > 0.5 ? 1 : -1;
              this.tweens.add({
                targets: cloche,
                y: cloche.y - 76,
                x: cloche.x + dir * (36 + Math.random() * 24),
                angle: dir * 145,
                alpha: 0,
                scale: 1.15,
                duration: 320,
                ease: 'Cubic.Out',
                onComplete: () => cloche.destroy(),
              });
            }
            const plusText = this.add
              .text(proj.x, proj.y - 16, '+25', {
                fontFamily: 'Neucha, cursive, sans-serif',
                fontSize: '22px',
                fontStyle: 'bold',
                color: '#fff3d6',
                stroke: '#3a1f0d',
                strokeThickness: 4,
              })
              .setOrigin(0.5)
              .setDepth(25);
            this.tweens.add({
              targets: plusText,
              y: proj.y - 52,
              alpha: 0,
              duration: 550,
              onComplete: () => plusText.destroy(),
            });

            proj.sprite.destroy();
            proj.shadow.destroy();
            this.projectiles.splice(i, 1);
            this.playClochePop();

            if (uncoverMatch) {
              this.spawnMatchEffect(
                uncoverMatch.centerDistance,
                uncoverMatch.color,
                uncoverMatch.combo,
                uncoverMatch.points,
                uncoverMatch.bonuses
              );
            }
            hit = true;
            break;
          }

          const hitPos = this.spline.getPointAt(targetPlate.distance);
          const dot =
            (proj.x - hitPos.x) * Math.cos(hitPos.angle) +
            (proj.y - hitPos.y) * Math.sin(hitPos.angle);

          const projection = this.spline.getClosestDistance(proj.x, proj.y);
          const { insertedId, match } = this.chain.insertPlate(
            bestIdx,
            projection.distance,
            proj.color,
            dot >= 0,
            proj.spriteKey
          );

          const insertedPlate = this.chain.plates.find((p) => p.id === insertedId);
          if (insertedPlate) {
            const slotPos = this.spline.getPointAt(insertedPlate.distance);
            this.plateVisualDist.set(insertedId, insertedPlate.distance);
            this.plateFlyOffset.set(insertedId, {
              x: proj.x - slotPos.x,
              y: proj.y - slotPos.y,
            });
          }

          proj.sprite.destroy();
          proj.shadow.destroy();
          this.projectiles.splice(i, 1);
          this.playSafeSound('sfx-clack', 0.6);

          if (match) {
            this.spawnMatchEffect(
              match.centerDistance,
              match.color,
              match.combo,
              match.points,
              match.bonuses
            );
          }
          this.refreshShooterPlates();
          hit = true;
          break;
        }
      }

      if (hit) continue;

      proj.sprite.setPosition(proj.x, proj.y);
      proj.shadow.setPosition(proj.x + 3, proj.y + 6);
      if (proj.x < -80 || proj.x > GAME_WIDTH + 80 || proj.y < -80 || proj.y > GAME_HEIGHT + 80) {
        proj.sprite.destroy();
        proj.shadow.destroy();
        this.projectiles.splice(i, 1);
      }
    }
  }

  private handleChainEvents(stepResult: ReturnType<ChainManager['update']>): void {
    for (const m of stepResult.matches) {
      this.spawnMatchEffect(m.centerDistance, m.color, m.combo, m.points, m.bonuses);
    }

    for (const captured of stepResult.capturedPlates) {
      this.suctionInFlight++;
      const startPos = this.spline.getPointAt(captured.distance);
      const tempSprite = this.add
        .image(startPos.x, startPos.y, `plate_${captured.color}`)
        .setScale(PLATE_SPRITE_SCALE)
        .setDepth(19);

      // Phase 1: Fly by curved arc into Sumo Cat's mouth over 180ms
      const mouthX = this.sumoPos.x - 12;
      const mouthY = this.sumoPos.y - 48;
      this.tweens.add({
        targets: tempSprite,
        x: mouthX,
        y: mouthY,
        scale: 0.2 * PLATE_SPRITE_SCALE,
        rotation: 0.5,
        duration: 180,
        ease: 'Quad.In',
        onComplete: () => {
          tempSprite.destroy();
          this.suctionInFlight = Math.max(0, this.suctionInFlight - 1);
          this.onSumoEatPlate(captured.color);
        },
      });
    }

    if (stepResult.victory && this.suctionInFlight === 0 && !this.chain.sumo.isFull()) {
      this.playSafeSound('sfx-win', 0.8);
      const hasNext = this.levelIndex + 1 < LEVELS.length;
      this.ui.showWinModal(this.level.id, this.chain.score, this.chain.maxCombo, hasNext);
    }
  }

  private onSumoEatPlate(color: PlateColor): void {
    if (this.chain.status === 'lost' || this.sumoState === 'FULL') return;
    const res = this.chain.sumo.eatPlate(color);

    this.sumoState = 'EATING';
    this.sumoGroup.rotation = 0;
    this.sumoScale = res.targetScale;

    const slot = this.sumoGaugeSlots[res.eatenCount - 1];
    if (slot) {
      slot.setFillStyle(PLATE_SPECS[color].colorNum, 1);
    }

    // 0ms: Bite frame (sumo_eat_2), crumbs & "ХРУМ!" / "НЯМ!"
    this.sumoSprite.setTexture('sumo_eat_2');
    this.playSafeSound('sumo-eat', 0.75);

    const crumbs = this.add
      .particles(this.sumoPos.x + 12, this.sumoPos.y - 36, 'particle_dot', {
        speed: { min: 65, max: 190 },
        scale: { start: 0.8, end: 0 },
        tint: [0xfff8ee, PLATE_SPECS[color].colorNum, 0xffd166],
        lifespan: 340,
        emitting: false,
      })
      .setDepth(27);
    crumbs.explode(10);
    this.time.delayedCall(380, () => crumbs.destroy());

    const yumText = this.add
      .text(
        this.sumoPos.x,
        this.sumoPos.y - 115,
        res.eatenCount % 2 === 1 ? 'ХРУМ!' : 'НЯМ!',
        {
          fontFamily: 'Neucha, cursive, sans-serif',
          fontSize: '32px',
          fontStyle: 'bold',
          color: '#fefae0',
          stroke: '#3a1f0d',
          strokeThickness: 6,
        }
      )
      .setOrigin(0.5)
      .setDepth(35);
    this.tweens.add({
      targets: yumText,
      y: this.sumoPos.y - 170,
      alpha: 0,
      duration: 620,
      onComplete: () => yumText.destroy(),
    });

    if (res.isPenultimate) {
      this.sumoWarning = true;
      this.sumoSprite.setTint(0xffb3c1);
      this.sumoDangerIcon.setVisible(true);
      this.playSafeSound('sumo-taiko', 0.9);
      this.setBgmRate(1.08);
    }

    // 140ms: Active chewing (sumo_eat_3 <-> sumo_eat_2 every 110ms with ±6% squash & stretch)
    const base = this.sumoGroup.scaleX;
    this.time.delayedCall(140, () => {
      if (this.sumoState !== 'EATING') return;
      this.sumoSprite.setTexture('sumo_eat_3');
      this.tweens.killTweensOf(this.sumoGroup);
      this.sumoGroup.setScale(base * 1.06, base * 0.94);

      this.time.delayedCall(110, () => {
        if (this.sumoState !== 'EATING') return;
        this.sumoSprite.setTexture('sumo_eat_2');
        this.sumoGroup.setScale(base * 0.94, base * 1.06);
      });
      this.time.delayedCall(220, () => {
        if (this.sumoState !== 'EATING') return;
        this.sumoSprite.setTexture('sumo_eat_3');
        this.sumoGroup.setScale(base * 1.06, base * 0.94);
      });
      this.time.delayedCall(330, () => {
        if (this.sumoState !== 'EATING') return;
        this.sumoSprite.setTexture('sumo_eat_2');
        this.sumoGroup.setScale(base * 0.95, base * 1.05);
      });
    });

    // 520ms: Swallowed & satisfied (sumo_eat_4), grow to targetScale & toss empty plate to stack
    this.time.delayedCall(520, () => {
      if (this.sumoState !== 'EATING') return;
      this.sumoSprite.setTexture('sumo_eat_4');
      this.playSafeSound('sumo-inflate', 0.7);
      this.spawnEmptyPlateToStack(color);

      this.tweens.killTweensOf(this.sumoGroup);
      this.tweens.add({
        targets: this.sumoGroup,
        scaleX: this.sumoScale,
        scaleY: this.sumoScale,
        duration: 280,
        ease: 'Back.Out',
      });
    });

    // 850ms: Transition to FULL (Game Over) or back to IDLE
    this.time.delayedCall(850, () => {
      if (res.isGameOver) {
        this.sumoState = 'FULL';
        this.chain.status = 'lost';
        this.sumoSprite.setTexture('sumo_full').clearTint();
        this.sumoDangerIcon.setVisible(false);
        this.playSafeSound('sumo-gameover', 0.85);
        this.cameras.main.shake(320, 0.014);
        this.tweens.add({
          targets: this.sumoGroup,
          scaleX: this.sumoScale * 1.24,
          scaleY: this.sumoScale * 0.84,
          duration: 180,
          yoyo: true,
          ease: 'Bounce.Out',
        });
        const totalPlates = Math.max(1, this.level.plateCount);
        const remainingPlates = this.chain.plates.length + this.chain.spawnQueue.length;
        const progressPct = Math.max(
          0,
          Math.min(100, Math.round(((totalPlates - remainingPlates) / totalPlates) * 100))
        );
        this.ui.showLoseModal(
          this.chain.score,
          this.chain.sumo.eatenCount,
          this.chain.sumo.maxEaten,
          !this.teaUsedThisRun,
          progressPct
        );
      } else {
        this.sumoState = 'IDLE';
        this.sumoSprite.setTexture('sumo_idle');
        if (this.suctionInFlight === 0 && this.chain.spawnQueue.length === 0 && this.chain.plates.length === 0) {
          this.chain.status = 'won';
          this.playSafeSound('sfx-win', 0.8);
          const hasNext = this.levelIndex + 1 < LEVELS.length;
          this.ui.showWinModal(this.level.id, this.chain.score, this.chain.maxCombo, hasNext);
        }
      }
    });
  }

  private spawnEmptyPlateToStack(color: PlateColor): void {
    const idx = this.emptyStackCount++;
    const scaleX = PLATE_SPRITE_SCALE * 0.85;
    const scaleY = scaleX * 0.68; // vertical perspective squish
    const targetX = (Math.random() - 0.5) * 4;
    const targetY = -idx * 9;

    // Start from Sumo's side and arc onto the top of emptyStack
    const plate = this.add
      .image(80, -90, `empty_${color}`)
      .setScale(scaleX * 0.6, scaleY * 0.6);
    this.emptyStack.add(plate);

    this.tweens.add({
      targets: plate,
      x: targetX,
      y: targetY,
      scaleX,
      scaleY,
      duration: 210,
      ease: 'Quad.Out',
      onComplete: () => {
        this.tweens.killTweensOf(this.emptyStack);
        this.emptyStack.angle = idx % 2 === 0 ? 3 : -3;
        this.tweens.add({
          targets: this.emptyStack,
          angle: 0,
          duration: 280,
          ease: 'Bounce.Out',
        });
      },
    });
  }

  private playSafeSound(key: string, volume = 0.75, rate = 1): void {
    if (!this.cache.audio.exists(key)) return;
    const isSumo = key.startsWith('sumo-');
    const channelMul = isSumo
      ? (this.audioSettings.sumoMuted ? 0 : this.audioSettings.sumoVolume)
      : (this.audioSettings.sfxMuted ? 0 : this.audioSettings.sfxVolume);
    const finalVol = volume * channelMul;
    if (finalVol <= 0.005) return;
    this.sound.play(key, { volume: finalVol, rate });
  }

  /**
   * Synthesizes a crisp metallic cloche "click-ding + pop" using Web Audio API.
   */
  private playClochePop(): void {
    if (this.sound.mute || this.audioSettings.sfxMuted) return;
    const vol = this.audioSettings.sfxVolume;
    if (vol <= 0.005) return;

    const ctx = (this.sound as Phaser.Sound.WebAudioSoundManager).context;
    if (!ctx) return;

    const now = ctx.currentTime;
    const jitter = 0.94 + Math.random() * 0.12; // ±6% pitch variation

    // 1. Two high metallic overtones (~1400 Hz & ~2350 Hz)
    const playTone = (freq: number, type: OscillatorType, peakGain: number, decaySec: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq * jitter, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peakGain * vol, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + decaySec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + decaySec + 0.02);
    };

    playTone(1400, 'sine', 0.24, 0.15);
    playTone(2350, 'triangle', 0.15, 0.175);

    // 2. Short bandpass-filtered noise transient (~3000 Hz, 30ms) for crisp pop impact
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 0.03));
    const noiseBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3000, now);
    filter.Q.setValueAtTime(2.4, now);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.18 * vol, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    noiseSrc.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noiseSrc.start(now);
  }

  private spawnMatchEffect(
    centerDistance: number,
    color: PlateColor,
    combo: number,
    points: number,
    bonuses: PlateBonus[] = []
  ): void {
    const pos = this.spline.getPointAt(centerDistance);
    const hex = PLATE_SPECS[color].hex;
    const isWasabi = bonuses.includes('wasabi');

    this.playSafeSound('sfx-bell', 0.65, 1 + Math.min(combo - 1, 5) * 0.14);
    if (isWasabi) {
      this.playSafeSound('sfx-wasabi', 0.85);
      this.cameras.main.shake(180, 0.009);
    }

    const emitter = this.add.particles(pos.x, pos.y, 'particle_dot', {
      speed: { min: 90, max: isWasabi ? 340 : 240 },
      scale: { start: isWasabi ? 1.3 : 0.85, end: 0 },
      alpha: { start: 0.95, end: 0 },
      tint: isWasabi ? [0x52b788, 0x95d5b2, 0xd8f3dc] : [PLATE_SPECS[color].colorNum, 0xffffff],
      lifespan: isWasabi ? 500 : 360,
      emitting: false,
    }).setDepth(28);
    emitter.explode(isWasabi ? 32 : 16);
    this.time.delayedCall(540, () => emitter.destroy());

    const comboTag = combo > 1 ? `x${combo} ` : '';
    const bonusTag = isWasabi ? 'ВАСАБИ! ' : '';
    const text = this.add
      .text(pos.x, pos.y - 16, `${bonusTag}${comboTag}+${points}`, {
        fontFamily: 'Neucha, cursive, sans-serif',
        fontSize: combo > 1 || isWasabi ? '38px' : '28px',
        color: isWasabi ? '#80ed99' : hex,
        stroke: '#2b1408',
        strokeThickness: 6,
      })
      .setOrigin(0.5)
      .setDepth(35);

    this.tweens.add({
      targets: text,
      y: pos.y - 80,
      alpha: 0,
      duration: 700,
      ease: 'Cubic.Out',
      onComplete: () => text.destroy(),
    });

    if (combo > 1) {
      this.cameras.main.shake(110, 0.004 * Math.min(combo, 4));
    }
  }

  private syncPlateSprites(dt = 0.016): void {
    const activeIds = new Set<number>();
    const distLerp = 1 - Math.exp(-26 * dt);
    const flyDecay = Math.exp(-24 * dt);

    for (const plate of this.chain.plates) {
      activeIds.add(plate.id);

      let vDist = this.plateVisualDist.get(plate.id);
      if (vDist === undefined) {
        vDist = plate.distance;
      } else {
        vDist += (plate.distance - vDist) * distLerp;
      }
      this.plateVisualDist.set(plate.id, vDist);

      const pt = this.spline.getPointAt(vDist);
      let drawX = pt.x;
      let drawY = pt.y;

      const fly = this.plateFlyOffset.get(plate.id);
      if (fly) {
        fly.x *= flyDecay;
        fly.y *= flyDecay;
        drawX += fly.x;
        drawY += fly.y;
        if (Math.hypot(fly.x, fly.y) < 0.5) {
          this.plateFlyOffset.delete(plate.id);
        }
      }

      const { inDepthZone, h: bridgeH } = getElevationAtDistance(
        this.spline,
        this.intersections,
        vDist
      );
      // Expand bottomRange by +30px (1 plate radius) on both ends for depth switching
      const inBottomDepthZone =
        !inDepthZone &&
        this.intersections.some(
          (it) => vDist >= it.distStartUnder - 30 && vDist <= it.distEndUnder + 30
        );

      // Apply tint ONLY when the lower plate center is physically within the bridge projection
      let underBridgeFactor = 0;
      if (inBottomDepthZone) {
        const projHalfW = BELT_WIDTH * 0.5 + 12;
        let minBridgeDistSq = Infinity;
        for (const it of this.intersections) {
          for (let d = it.distStartOver; d <= it.distEndOver; d += 12) {
            const bp = this.spline.getPointAt(d);
            const dx = drawX - bp.x;
            const dy = drawY - bp.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < minBridgeDistSq) minBridgeDistSq = d2;
          }
        }
        const minBridgeDist = Math.sqrt(minBridgeDistSq);
        if (minBridgeDist <= projHalfW - 14) {
          underBridgeFactor = 1;
        } else if (minBridgeDist <= projHalfW) {
          underBridgeFactor = (projHalfW - minBridgeDist) / 14;
        }
      }

      const plateDrawY = drawY - 5 * bridgeH;
      const plateScale = PLATE_SPRITE_SCALE * (1 + 0.11 * bridgeH);

      let shadow = this.plateShadows.get(plate.id);
      if (!shadow) {
        shadow = this.add.ellipse(drawX + 5, plateDrawY + 6, 86, 76, 0x2b1408, 0.38).setDepth(8);
        this.plateShadows.set(plate.id, shadow);
      } else {
        shadow.setPosition(drawX + 5 + 3 * bridgeH, plateDrawY + 6 + 6 * bridgeH);
      }
      shadow.setScale(1 + 0.08 * bridgeH);
      shadow.setDepth(inDepthZone ? 11.4 : inBottomDepthZone ? 7.5 : 8);

      let sprite = this.plateSprites.get(plate.id);
      const texKey = plate.bonus
        ? `special_${plate.bonus}`
        : (plate.spriteKey ?? PLATE_SPECS[plate.color].key);

      if (!sprite) {
        sprite = this.add.image(drawX, plateDrawY, texKey).setScale(plateScale).setDepth(10);
        this.plateSprites.set(plate.id, sprite);
      } else {
        if (sprite.texture.key !== texKey) sprite.setTexture(texKey);
        sprite.setPosition(drawX, plateDrawY);
        sprite.setScale(plateScale);
      }
      sprite.setDepth(inDepthZone ? 11.6 : inBottomDepthZone ? 9 : 10);
      if (underBridgeFactor > 0.01) {
        const ch = Math.round(255 - (255 - 0x7a) * underBridgeFactor);
        sprite.setTint((ch << 16) | (ch << 8) | ch);
      } else {
        sprite.clearTint();
      }
      sprite.rotation = 0;

      // Mask plates behind noren gate until they emerge past the curtain
      const hiddenBehindGate =
        (this.gateSide === 'left' && drawX < this.gateX - 10) ||
        (this.gateSide === 'right' && drawX > this.gateX + 10);
      sprite.setVisible(!hiddenBehindGate);
      shadow.setVisible(!hiddenBehindGate);

      // Covered plate metallic dome (cloche)
      if (plate.covered) {
        let cloche = this.plateCloches.get(plate.id);
        if (!cloche) {
          cloche = this.add.container(drawX, plateDrawY);
          const dome = this.add
            .ellipse(0, -2, 78, 72, 0xcfd8dc, 0.94)
            .setStrokeStyle(2.5, 0x37474f, 0.95);
          const rim = this.add.ellipse(0, 6, 74, 56, 0x90a4ae, 0.35);
          const highlight = this.add.arc(-9, -12, 23, Phaser.Math.DegToRad(195), Phaser.Math.DegToRad(295), false, 0xffffff, 0.7);
          const knob = this.add.circle(0, -14, 7, 0xe8b84b, 1).setStrokeStyle(1.8, 0x3a1f0d);
          cloche.add([dome, rim, highlight, knob]);
          this.plateCloches.set(plate.id, cloche);
        } else {
          cloche.setPosition(drawX, plateDrawY);
        }
        cloche.setScale(1 + 0.11 * bridgeH);
        cloche.setDepth(sprite.depth + 0.05);
        cloche.setVisible(!hiddenBehindGate);
      } else {
        const oldCloche = this.plateCloches.get(plate.id);
        if (oldCloche) {
          oldCloche.destroy();
          this.plateCloches.delete(plate.id);
        }
      }

      if (plate.bonus) {
        let glow = this.bonusGlows.get(plate.id);
        if (!glow) {
          glow = this.add
            .image(drawX, drawY, 'lantern_glow')
            .setScale(0.32)
            .setAlpha(0.25)
            .setBlendMode(Phaser.BlendModes.ADD)
            .setDepth(9);
          this.tweens.add({
            targets: glow,
            scale: 0.38,
            alpha: 0.35,
            duration: 650,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.InOut',
          });
          this.bonusGlows.set(plate.id, glow);
        } else {
          glow.setPosition(drawX, drawY);
        }
      }
    }

    for (const [id, sprite] of this.plateSprites) {
      if (!activeIds.has(id)) {
        sprite.destroy();
        this.plateSprites.delete(id);
        this.plateShadows.get(id)?.destroy();
        this.plateShadows.delete(id);
        this.plateVisualDist.delete(id);
        this.plateFlyOffset.delete(id);
      }
    }
    for (const [id, glow] of this.bonusGlows) {
      if (!activeIds.has(id)) {
        glow.destroy();
        this.bonusGlows.delete(id);
      }
    }
    for (const [id, cloche] of this.plateCloches) {
      if (!activeIds.has(id)) {
        cloche.destroy();
        this.plateCloches.delete(id);
      }
    }
  }

  private updateCatsMood(time: number): void {
    // Strict Sumo State Machine: IDLE | ANTICIPATE | EATING | FULL
    if (this.chain.status === 'playing' && (this.sumoState === 'IDLE' || this.sumoState === 'ANTICIPATE')) {
      let nearCapture = false;
      if (this.chain.plates.length > 0) {
        const headDist = this.chain.plates[this.chain.plates.length - 1].distance;
        const captureDist = this.spline.getTotalLength() - SUMO_CONFIG.eatDistanceThreshold;
        nearCapture = captureDist - headDist < 75;
      }

      if (this.sumoState === 'IDLE' && nearCapture) {
        this.sumoState = 'ANTICIPATE';
        this.sumoSprite.setTexture('sumo_eat_1');
        this.sumoGroup.rotation = -0.06;
      } else if (this.sumoState === 'ANTICIPATE' && !nearCapture) {
        this.sumoState = 'IDLE';
        this.sumoSprite.setTexture('sumo_idle');
        this.sumoGroup.rotation = 0;
      }
    }

    if (this.sumoWarning && !this.paused && this.chain.status === 'playing' && this.sumoState !== 'EATING') {
      const pulse = 1 + Math.sin(time * 0.015) * 0.06;
      const jx = (Math.random() - 0.5) * 4.5;
      const jy = (Math.random() - 0.5) * 4.5;
      this.sumoGroup.setPosition(this.sumoPos.x + jx, this.sumoPos.y + jy);
      this.sumoGroup.setScale(this.sumoScale * pulse);
    } else {
      this.sumoGroup.setPosition(this.sumoPos.x, this.sumoPos.y);
    }

    const danger = this.chain.isDanger() && !this.paused && this.chain.status === 'playing';
    this.sweatDrop.setVisible(danger);
    if (danger) {
      const jitterX = (Math.random() - 0.5) * 4;
      const jitterY = (Math.random() - 0.5) * 4;
      this.shooterGroup.setPosition(
        this.level.shooterPos.x + jitterX,
        this.level.shooterPos.y + jitterY
      );
    } else {
      this.shooterGroup.setPosition(this.level.shooterPos.x, this.level.shooterPos.y);
    }
  }

  private updateHud(): void {
    this.hudLevel.setText(`Ур. ${this.level.id}: ${this.level.name}`);
    this.scoreCounter.setValue(this.chain.score);
    const left = this.chain.plates.length + this.chain.spawnQueue.length;
    this.remainingCounter.setValue(left);

    const active: string[] = [];
    if (this.chain.soyTimer > 0) active.push(`Соус ${this.chain.soyTimer.toFixed(1)}с`);
    if (this.chain.gingerTimer > 0) active.push(`Имбирь ${this.chain.gingerTimer.toFixed(1)}с`);
    if (this.chain.chopsticksTimer > 0) active.push(`Палочки ${this.chain.chopsticksTimer.toFixed(1)}с`);
    if (active.length > 0) {
      this.hudBonuses.setText(active.join(' | ')).setVisible(true);
    } else {
      this.hudBonuses.setVisible(false);
    }
  }

  private adminFeedPlate(): void {
    if (this.chain.status !== 'playing' || this.sumoState === 'FULL') return;
    const color =
      this.chain.plates.length > 0
        ? this.chain.plates.pop()!.color
        : ((this.chain.sumo.eatenCount % 6) as PlateColor);

    const endPos = this.spline.getPointAt(this.spline.getTotalLength() - SUMO_CONFIG.eatDistanceThreshold);
    const tempSprite = this.add
      .image(endPos.x, endPos.y, `plate_${color}`)
      .setScale(PLATE_SPRITE_SCALE)
      .setDepth(19);
    this.suctionInFlight++;
    this.tweens.add({
      targets: tempSprite,
      x: this.sumoPos.x - 12,
      y: this.sumoPos.y - 48,
      scale: 0.2 * PLATE_SPRITE_SCALE,
      duration: 180,
      ease: 'Quad.In',
      onComplete: () => {
        tempSprite.destroy();
        this.suctionInFlight = Math.max(0, this.suctionInFlight - 1);
        this.onSumoEatPlate(color);
      },
    });
  }

  private adminSetDanger(): void {
    if (this.chain.status !== 'playing') return;
    const target = this.chain.sumo.maxEaten - 1;
    while (this.chain.sumo.eatenCount < target) {
      const c = (this.chain.sumo.eatenCount % 6) as PlateColor;
      const res = this.chain.sumo.eatPlate(c);
      this.sumoScale = res.targetScale;
      this.sumoGaugeSlots[res.eatenCount - 1]?.setFillStyle(PLATE_SPECS[c].colorNum, 1);
      this.spawnEmptyPlateToStack(c);
    }
    this.sumoGroup.setScale(this.sumoScale);
    this.sumoWarning = true;
    this.sumoSprite.setTint(0xffb3c1);
    this.sumoDangerIcon.setVisible(true);
    this.playSafeSound('sumo-taiko', 0.9);
    this.setBgmRate(1.08);
  }

  private ensureBgm(): void {
    if (!this.cache.audio.exists('bgm_ambient')) return;

    const existing = this.sound.get('bgm_ambient');
    if (existing) {
      this.bgm = existing as typeof this.bgm;
      if (this.bgm && 'setRate' in this.bgm) {
        this.bgm.setRate(1.0);
      }
      if (this.bgm?.isPlaying) {
        this.setBgmVolume(0.28);
        return;
      }
    } else {
      this.bgm = this.sound.add('bgm_ambient', { loop: true, volume: 0 }) as typeof this.bgm;
    }

    const startWithFade = () => {
      if (!this.bgm || this.bgm.isPlaying) return;
      this.bgm.play();
      const target = this.getTargetBgmVolume();
      this.tweens.add({
        targets: this.bgm,
        volume: target,
        duration: 800,
        ease: 'Sine.Out',
      });
    };

    if (this.sound.locked) {
      this.sound.once('unlocked', startWithFade);
      this.events.once('shutdown', () => this.sound.off('unlocked', startWithFade));
    } else {
      startWithFade();
    }
  }

  private getTargetBgmVolume(): number {
    if (this.audioSettings.bgmMuted) return 0;
    return this.paused ? this.audioSettings.bgmVolume * 0.42 : this.audioSettings.bgmVolume;
  }

  private applyBgmVolume(): void {
    this.setBgmVolume(this.getTargetBgmVolume());
  }

  private setBgmVolume(targetVol: number): void {
    if (!this.bgm) return;
    this.tweens.add({
      targets: this.bgm,
      volume: targetVol,
      duration: 250,
    });
  }

  private setBgmRate(targetRate: number): void {
    if (!this.bgm) return;
    this.tweens.add({
      targets: this.bgm,
      rate: targetRate,
      duration: 500,
    });
  }

  private adminTriggerOvereat(): void {
    if (this.chain.status === 'lost') return;
    while (this.chain.sumo.eatenCount < this.chain.sumo.maxEaten - 1) {
      const c = (this.chain.sumo.eatenCount % 6) as PlateColor;
      const res = this.chain.sumo.eatPlate(c);
      this.sumoScale = res.targetScale;
      this.sumoGaugeSlots[res.eatenCount - 1]?.setFillStyle(PLATE_SPECS[c].colorNum, 1);
      this.spawnEmptyPlateToStack(c);
    }
    this.onSumoEatPlate(0);
  }
}
