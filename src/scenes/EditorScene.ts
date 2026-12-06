import Phaser from 'phaser';
import { COLORS, GAME_HEIGHT, GAME_WIDTH, PLATE_DIAMETER } from '../config/constants';
import { drawProceduralBridges, type BridgeGraphicsLayers } from '../core/BridgeRenderer';
import {
  LEVEL_01,
  type DecorConfigItem,
  type LevelConfig,
  type MechanicConfigItem,
  type MechanicType,
  type Vec2,
} from '../core/LevelData';
import {
  BELL_RADIUS,
  createMechanicContainer,
  MECHANIC_THICKNESS,
  raycastMechanics,
  reflectVector,
  TUNNEL_WIDTH,
} from '../core/MechanicsHelper';
import { SplinePath } from '../core/SplinePath';
import { PROP_CATALOG, TableDecorManager } from '../core/TableDecorManager';
import { CHAPTERS, LEVELS } from '../levels';

type EditorMode = 'track' | 'decor' | 'mechanics';

interface EditorSnapshot {
  controlPoints: Vec2[];
  shooterPos: Vec2;
  sumoPos: Vec2;
  decor: DecorConfigItem[];
  mechanics: MechanicConfigItem[];
}

const MAX_HISTORY = 20;
const BELT_WIDTH = 66;
const CHEF_BASE_SCALE = 0.38;
const SUMO_BASE_SCALE = 0.56;

const PROP_LABELS: Record<string, string> = {
  prop_tea: 'Чай',
  prop_soy_bowl: 'Соевый соус',
  prop_chopsticks: 'Палочки',
  prop_mat: 'Циновка',
  prop_sake: 'Саке',
  prop_ginger: 'Имбирь',
  decor_bonsai: 'Бонсай',
  decor_teapot: 'Чайник',
  decor_fan: 'Веер',
  decor_oshibori: 'Ошибори',
  decor_lantern: 'Фонарик',
  decor_sakura_cup: 'Сакура',
};

export class EditorScene extends Phaser.Scene {
  private level!: LevelConfig;
  private spline!: SplinePath;
  private beltGraphics!: Phaser.GameObjects.Graphics;
  private bridgeLayers!: BridgeGraphicsLayers;
  private decorSelectionGraphics!: Phaser.GameObjects.Graphics;
  private hoverOutlineGraphics!: Phaser.GameObjects.Graphics;
  private handles: Phaser.GameObjects.Container[] = [];

  // WYSIWYG level objects
  private shooterHandle!: Phaser.GameObjects.Container;
  private sumoHandle!: Phaser.GameObjects.Container;
  private gateShadow!: Phaser.GameObjects.Ellipse;
  private gateSprite!: Phaser.GameObjects.Image;

  private decorSprites: Phaser.GameObjects.Image[] = [];
  private decorShadows: Phaser.GameObjects.Image[] = [];
  private mechanicContainers: Phaser.GameObjects.Container[] = [];
  private previewSprites: Phaser.GameObjects.Image[] = [];
  private previewRunning = false;
  private previewOffset = 0;

  private mode: EditorMode = 'track';
  private selectedPropKey: string | null = null; // null = Выбор / Двигать
  private selectedDecorIdx: number | null = null;
  private draggingDecorIdx: number | null = null;
  private decorAngleDeg = 0;

  private selectedMechanicType: MechanicType | null = null; // null = Выбор / Двигать
  private selectedMechanicIdx: number | null = null;
  private draggingMechanicIdx: number | null = null;
  private mechanicAngleDeg = 0;
  private mechanicLength = 120;

  private panelEl: HTMLDivElement | null = null;
  private draggingPointIdx: number | null = null;
  private draggingShooter = false;
  private draggingSumo = false;
  private history: EditorSnapshot[] = [];
  private windowMouseUpHandler: (() => void) | null = null;
  private panelCleanup: (() => void) | null = null;

  constructor() {
    super('editor');
  }

  init(data?: { level?: LevelConfig }): void {
    const base = data?.level ?? LEVELS[0] ?? LEVEL_01;
    this.level = JSON.parse(JSON.stringify(base)) as LevelConfig;

    // Initialize independent sumoPos once from end of spline if not present
    if (!this.level.sumoPos) {
      const tempSpline = new SplinePath(this.level.controlPoints);
      const end = tempSpline.getPointAt(tempSpline.getTotalLength());
      const offsetX = end.x > 960 ? -125 : 125;
      this.level.sumoPos = {
        x: Math.round(Phaser.Math.Clamp(end.x + offsetX, 240, GAME_WIDTH - 240)),
        y: Math.round(Phaser.Math.Clamp(end.y - 54, 200, GAME_HEIGHT - 240)),
      };
    }

    this.previewRunning = false;
    this.previewOffset = 0;
    this.mode = 'track';
    this.selectedPropKey = null;
    this.selectedDecorIdx = null;
    this.selectedMechanicType = null;
    this.selectedMechanicIdx = null;
    this.clearDragState();
    this.history = [];
  }

  create(): void {
    this.input.mouse?.disableContextMenu();
    this.drawBackground();
    this.beltGraphics = this.add.graphics().setDepth(2);
    this.bridgeLayers = {
      shadowG: this.add.graphics().setDepth(10.8),
      deckG: this.add.graphics().setDepth(11.2),
      railingG: this.add.graphics().setDepth(11.3),
    };
    this.decorSelectionGraphics = this.add.graphics().setDepth(14);
    this.hoverOutlineGraphics = this.add.graphics().setDepth(24);

    this.createShooterHandle();
    this.createSumoHandle();
    this.createGateObject();
    this.rebuildSplineAndHandles();

    // Auto-populate default decor if preset has none, matching GameScene 1:1
    if (!this.level.decor || this.level.decor.length === 0) {
      this.populateDefaultDecor();
    }

    this.rebuildDecor();
    this.rebuildMechanics();
    this.createDomToolbar();
    this.bindPointerEvents();
    this.bindKeyboardEvents();

    this.events.once('shutdown', () => {
      if (this.windowMouseUpHandler) {
        window.removeEventListener('mouseup', this.windowMouseUpHandler);
        this.windowMouseUpHandler = null;
      }
      this.panelCleanup?.();
      this.panelCleanup = null;
      this.input.setDefaultCursor('default');
      this.panelEl?.remove();
      this.panelEl = null;
    });
  }

  private drawBackground(): void {
    this.add
      .image(GAME_WIDTH / 2, GAME_HEIGHT / 2, 'bg_table')
      .setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      .setDepth(0);

    const grid = this.add.graphics().setDepth(0.5);
    grid.lineStyle(1, COLORS.woodDark, 0.14);
    for (let x = 0; x <= GAME_WIDTH; x += 40) grid.lineBetween(x, 0, x, GAME_HEIGHT);
    for (let y = 0; y <= GAME_HEIGHT; y += 40) grid.lineBetween(0, y, GAME_WIDTH, y);
  }

  private showHoverCircle(x: number, y: number, radius: number): void {
    const g = this.hoverOutlineGraphics;
    g.clear();
    g.lineStyle(2.5, 0xfff3d6, 0.92);
    g.strokeCircle(x, y, radius);
  }

  private clearHoverOutline(): void {
    this.hoverOutlineGraphics?.clear();
  }

  private createShooterHandle(): void {
    const { x, y } = this.level.shooterPos;
    this.shooterHandle = this.add.container(x, y).setDepth(20);

    const mat = this.add.graphics();
    mat.fillStyle(0x2b1408, 0.22).fillRoundedRect(-166, -104, 300, 224, 18);
    mat.fillStyle(0xdfb87f, 1).fillRoundedRect(-170, -110, 300, 224, 18);
    mat.lineStyle(2, 0x5c3a21, 0.65).strokeRoundedRect(-170, -110, 300, 224, 18);
    for (let my = -92; my <= 96; my += 14) {
      mat.lineStyle(1.5, 0x9c6644, 0.45);
      mat.lineBetween(-158, my, 118, my);
    }
    mat.lineStyle(2.5, 0x9b2226, 0.75);
    mat.lineBetween(-95, -104, -95, 108);
    mat.lineBetween(75, -104, 75, 108);

    const chef = this.add.image(0, 0, 'chef_cat').setScale(CHEF_BASE_SCALE);
    this.shooterHandle.add([mat, chef]);
    this.shooterHandle.setSize(200, 180).setInteractive({ cursor: 'grab' });

    this.shooterHandle.on('pointerover', () => {
      if (this.mode === 'track' && !this.isDraggingAnything()) {
        this.showHoverCircle(this.shooterHandle.x, this.shooterHandle.y, 94);
      }
    });
    this.shooterHandle.on('pointerout', () => {
      if (!this.draggingShooter) this.clearHoverOutline();
    });
    this.shooterHandle.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.mode === 'track' && pointer.leftButtonDown()) {
        this.pushHistory();
        this.draggingShooter = true;
        this.input.setDefaultCursor('grabbing');
      }
    });
  }

  private createSumoHandle(): void {
    const pos = this.level.sumoPos ?? { x: 1195, y: 661 };
    this.sumoHandle = this.add.container(pos.x, pos.y).setDepth(16);

    const shadow = this.add.ellipse(6, 115, 220, 68, 0x2b1408, 0.34);
    const sumo = this.add.image(0, 0, 'sumo_idle').setScale(SUMO_BASE_SCALE);
    this.sumoHandle.add([shadow, sumo]);
    this.sumoHandle.setSize(200, 220).setInteractive({ cursor: 'grab' });

    this.sumoHandle.on('pointerover', () => {
      if (this.mode === 'track' && !this.isDraggingAnything()) {
        this.showHoverCircle(this.sumoHandle.x, this.sumoHandle.y, 108);
      }
    });
    this.sumoHandle.on('pointerout', () => {
      if (!this.draggingSumo) this.clearHoverOutline();
    });
    this.sumoHandle.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.mode === 'track' && pointer.leftButtonDown()) {
        this.pushHistory();
        this.draggingSumo = true;
        this.input.setDefaultCursor('grabbing');
      }
    });
  }

  private createGateObject(): void {
    this.gateShadow = this.add.ellipse(0, 0, 125, 165, 0x2b1408, 0.32).setDepth(13.5);
    this.gateSprite = this.add
      .image(0, 0, 'noren_gate')
      .setScale(0.52)
      .setDepth(14)
      .setInteractive({ cursor: 'grab' });

    this.gateSprite.on('pointerover', () => {
      if (this.mode === 'track' && !this.isDraggingAnything()) {
        this.showHoverCircle(this.gateSprite.x, this.gateSprite.y, 76);
      }
    });
    this.gateSprite.on('pointerout', () => {
      if (this.draggingPointIdx !== 0) this.clearHoverOutline();
    });
    this.gateSprite.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.mode !== 'track' || !pointer.leftButtonDown()) return;
      this.pushHistory();
      this.draggingPointIdx = 0;
      this.input.setDefaultCursor('grabbing');
    });
  }

  private updateGatePosition(): void {
    const start = this.spline.getPointAt(0);
    let gateX = start.x;
    if (start.x < 40) gateX = 68;
    else if (start.x > GAME_WIDTH - 40) gateX = GAME_WIDTH - 68;
    const gateY = Phaser.Math.Clamp(start.y, 90, GAME_HEIGHT - 90);

    this.gateShadow.setPosition(gateX + 5, gateY + 6).setRotation(start.angle);
    this.gateSprite.setPosition(gateX, gateY).setRotation(start.angle);
  }

  private populateDefaultDecor(): void {
    const sumoPos = this.level.sumoPos ?? { x: 1195, y: 661 };
    const emptyStackPos = { x: sumoPos.x - 175, y: sumoPos.y + 72 };
    const generated = TableDecorManager.generateDecor(
      { ...this.level, decor: undefined },
      this.spline,
      sumoPos,
      emptyStackPos,
      BELT_WIDTH * 0.5
    );
    this.level.decor = generated.map((d) => ({
      key: d.spec.key,
      x: Math.round(d.x),
      y: Math.round(d.y),
      angle: Number(d.angle.toFixed(4)),
    }));
  }

  private rebuildSplineAndHandles(): void {
    this.spline = new SplinePath(this.level.controlPoints);

    const g = this.beltGraphics;
    g.clear();
    const samples = this.spline.getSamples();

    g.lineStyle(BELT_WIDTH + 18, 0x3a1f0d, 0.95);
    g.beginPath();
    samples.forEach((s, idx) => {
      if (idx === 0) g.moveTo(s.x, s.y);
      else g.lineTo(s.x, s.y);
    });
    g.strokePath();

    g.lineStyle(BELT_WIDTH, 0x5c3a21, 0.95);
    g.beginPath();
    samples.forEach((s, idx) => {
      if (idx === 0) g.moveTo(s.x, s.y);
      else g.lineTo(s.x, s.y);
    });
    g.strokePath();

    g.lineStyle(2, 0xf4a261, 0.65);
    g.beginPath();
    samples.forEach((s, idx) => {
      if (idx === 0) g.moveTo(s.x, s.y);
      else g.lineTo(s.x, s.y);
    });
    g.strokePath();

    const start = this.spline.getPointAt(0);
    const end = this.spline.getPointAt(this.spline.getTotalLength());
    g.fillStyle(0x2a9d8f, 1).fillCircle(start.x, start.y, 12);
    g.fillStyle(0xe63946, 1).fillCircle(end.x, end.y, 14);

    // Gate follows start point; Sumo Cat stays completely independent
    this.updateGatePosition();

    // Live-detect intersections and render procedural curved bridges
    const intersections = this.spline.findSelfIntersections();
    this.level.bridges = intersections.map((it) => ({
      x: it.x,
      y: it.y,
      angle: Number(it.angleOver.toFixed(4)),
      bottomRange: it.bottomRange,
      topRange: it.topRange,
    }));
    drawProceduralBridges(this.bridgeLayers, this.spline, intersections, BELT_WIDTH);

    for (const h of this.handles) h.destroy();
    this.handles = [];

    this.level.controlPoints.forEach((pt, idx) => {
      const c = this.add.container(pt.x, pt.y).setDepth(idx === 0 ? 23 : 22);
      const dot = this.add.circle(0, 0, 11, 0x3a86ff, 0.9).setStrokeStyle(2, 0xffffff);
      const num = this.add
        .text(0, 0, String(idx + 1), { fontSize: '11px', fontStyle: 'bold', color: '#ffffff' })
        .setOrigin(0.5);
      c.add([dot, num]);
      c.setSize(24, 24).setInteractive({ cursor: 'grab' });

      c.on('pointerover', () => {
        if (this.mode === 'track' && !this.isDraggingAnything()) {
          this.showHoverCircle(c.x, c.y, 16);
        }
      });
      c.on('pointerout', () => {
        if (this.draggingPointIdx !== idx) this.clearHoverOutline();
      });
      c.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        if (this.mode !== 'track') return;
        if (pointer.rightButtonDown()) {
          if (this.level.controlPoints.length > 3) {
            this.pushHistory();
            this.level.controlPoints.splice(idx, 1);
            this.clearHoverOutline();
            this.rebuildSplineAndHandles();
          }
        } else if (pointer.leftButtonDown()) {
          this.pushHistory();
          this.draggingPointIdx = idx;
          this.input.setDefaultCursor('grabbing');
        }
      });

      this.handles.push(c);
    });

    this.syncModeInteractivity();
  }

  private rebuildDecor(): void {
    for (const s of this.decorSprites) s.destroy();
    for (const sh of this.decorShadows) sh.destroy();
    this.decorSprites = [];
    this.decorShadows = [];

    const items = this.level.decor ?? [];
    items.forEach((item, idx) => {
      const spec = PROP_CATALOG.find((p) => p.key === item.key);
      const depth = spec?.isUnderlay ? 1.1 : 1.5;
      const scale = spec?.scale ?? 0.5;
      const rot = item.angle ?? 0;

      const shadow = this.add
        .image(item.x + 4, item.y + 5, item.key)
        .setScale(scale)
        .setRotation(rot)
        .setTintFill(0x2b1408)
        .setAlpha(0.26)
        .setDepth(depth - 1);

      const img = this.add
        .image(item.x, item.y, item.key)
        .setScale(scale)
        .setRotation(rot)
        .setAlpha(0.92)
        .setDepth(depth)
        .setInteractive({ cursor: 'grab' });

      img.on('pointerover', () => {
        if (this.mode === 'decor' && !this.isDraggingAnything()) {
          const r = Math.max(24, Math.max(img.displayWidth, img.displayHeight) * 0.55);
          this.showHoverCircle(img.x, img.y, r);
        }
      });
      img.on('pointerout', () => {
        if (this.draggingDecorIdx !== idx) this.clearHoverOutline();
      });
      img.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        if (this.mode !== 'decor') return;
        if (pointer.rightButtonDown()) {
          this.pushHistory();
          this.level.decor?.splice(idx, 1);
          if (this.selectedDecorIdx === idx) {
            this.selectedDecorIdx = null;
          } else if (this.selectedDecorIdx !== null && this.selectedDecorIdx > idx) {
            this.selectedDecorIdx -= 1;
          }
          this.clearHoverOutline();
          this.rebuildDecor();
          this.syncDecorUi();
        } else if (pointer.leftButtonDown()) {
          this.pushHistory();
          this.selectedDecorIdx = idx;
          this.draggingDecorIdx = idx;
          this.decorAngleDeg = Math.round(Phaser.Math.RadToDeg(item.angle ?? 0));
          this.input.setDefaultCursor('grabbing');
          this.drawDecorSelection();
          this.syncDecorUi();
        }
      });

      this.decorShadows.push(shadow);
      this.decorSprites.push(img);
    });

    this.drawDecorSelection();
    this.syncModeInteractivity();
  }

  private drawDecorSelection(): void {
    const g = this.decorSelectionGraphics;
    g.clear();
    if (this.mode === 'decor' && this.selectedDecorIdx !== null) {
      const item = this.level.decor?.[this.selectedDecorIdx];
      const sprite = this.decorSprites[this.selectedDecorIdx];
      if (!item || !sprite) return;

      const radius = Math.max(24, Math.max(sprite.displayWidth, sprite.displayHeight) * 0.55);
      g.lineStyle(2.5, 0xf4a261, 0.95);
      g.strokeCircle(item.x, item.y, radius);
    } else if (this.mode === 'mechanics' && this.selectedMechanicIdx !== null) {
      const item = this.level.mechanics?.[this.selectedMechanicIdx];
      if (!item) return;
      if (item.type === 'bell') {
        g.lineStyle(2.5, 0xf4a261, 0.95);
        g.strokeCircle(item.x, item.y, BELL_RADIUS + 6);
        return;
      }
      const hw = (item.length || (item.type === 'tunnel' ? 160 : 120)) * 0.5 + 6;
      const hh = (item.type === 'tunnel' ? TUNNEL_WIDTH : MECHANIC_THICKNESS) * 0.5 + 6;
      const cos = Math.cos(item.angle);
      const sin = Math.sin(item.angle);
      const corners = [
        { x: -hw, y: -hh },
        { x: hw, y: -hh },
        { x: hw, y: hh },
        { x: -hw, y: hh },
      ].map((c) => ({
        x: item.x + c.x * cos - c.y * sin,
        y: item.y + c.x * sin + c.y * cos,
      }));
      g.lineStyle(2.5, 0xf4a261, 0.95);
      g.strokePoints(corners, true);

      // Ricochet trajectory preview when a bumper is selected/dragged/rotated
      if (item.type === 'bumper') {
        const chef = this.level.shooterPos;
        const dx = item.x - chef.x;
        const dy = item.y - chef.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 10) {
          const ux = dx / dist;
          const uy = dy / dist;
          // Compute bumper normal facing toward Chef Cat
          let nx = -Math.sin(item.angle);
          let ny = Math.cos(item.angle);
          if (ux * nx + uy * ny > 0) {
            nx = -nx;
            ny = -ny;
          }
          const ref = reflectVector(ux, uy, nx, ny);
          const mechanics = this.level.mechanics ?? [];
          const wallHit = raycastMechanics(
            item.x + nx * 4,
            item.y + ny * 4,
            ref.vx,
            ref.vy,
            350,
            mechanics,
            4,
            this.selectedMechanicIdx
          );
          const refLen = wallHit ? wallHit.t : 350;

          // Incident line from Chef Cat to bumper center
          g.lineStyle(2, 0xf4d35e, 0.55);
          g.lineBetween(chef.x, chef.y, item.x, item.y);
          // Hit point dot
          g.fillStyle(0xf4d35e, 0.9).fillCircle(item.x, item.y, 5.5);
          // Reflected ray
          g.lineStyle(2.5, 0xffd166, 0.8);
          g.lineBetween(item.x, item.y, item.x + ref.vx * refLen, item.y + ref.vy * refLen);
          g.fillStyle(0xffd166, 0.85).fillCircle(
            item.x + ref.vx * refLen,
            item.y + ref.vy * refLen,
            4
          );
        }
      }
    }
  }

  private rebuildMechanics(): void {
    for (const mc of this.mechanicContainers) mc.destroy();
    this.mechanicContainers = [];

    const items = this.level.mechanics ?? [];
    items.forEach((item, idx) => {
      const depth = item.type === 'tunnel' ? 15.5 : 13;
      const c = createMechanicContainer(this, item, depth);
      const len = Math.max(60, Math.min(260, item.length || (item.type === 'tunnel' ? 160 : 120)));
      const hitW = item.type === 'bell' ? 82 : len + 12;
      const hitH = item.type === 'bell' ? 82 : item.type === 'tunnel' ? TUNNEL_WIDTH + 10 : MECHANIC_THICKNESS + 14;
      c.setSize(hitW, hitH).setInteractive({ cursor: 'grab' });

      c.on('pointerover', () => {
        if (this.mode === 'mechanics' && !this.isDraggingAnything()) {
          this.showHoverCircle(c.x, c.y, Math.max(36, len * 0.52));
        }
      });
      c.on('pointerout', () => {
        if (this.draggingMechanicIdx !== idx) this.clearHoverOutline();
      });
      c.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        if (this.mode !== 'mechanics') return;
        if (pointer.rightButtonDown()) {
          this.pushHistory();
          this.level.mechanics?.splice(idx, 1);
          if (this.selectedMechanicIdx === idx) {
            this.selectedMechanicIdx = null;
          } else if (this.selectedMechanicIdx !== null && this.selectedMechanicIdx > idx) {
            this.selectedMechanicIdx -= 1;
          }
          this.clearHoverOutline();
          this.rebuildMechanics();
          this.syncMechanicUi();
        } else if (pointer.leftButtonDown()) {
          this.pushHistory();
          this.selectedMechanicIdx = idx;
          this.draggingMechanicIdx = idx;
          this.mechanicAngleDeg = Math.round(Phaser.Math.RadToDeg(item.angle));
          this.mechanicLength = item.length || 120;
          this.input.setDefaultCursor('grabbing');
          this.drawDecorSelection();
          this.syncMechanicUi();
        }
      });

      this.mechanicContainers.push(c);
    });

    this.drawDecorSelection();
    this.syncModeInteractivity();
  }

  private isDraggingAnything(): boolean {
    return (
      this.draggingPointIdx !== null ||
      this.draggingShooter ||
      this.draggingSumo ||
      this.draggingDecorIdx !== null ||
      this.draggingMechanicIdx !== null
    );
  }

  private clearDragState(): void {
    this.draggingPointIdx = null;
    this.draggingShooter = false;
    this.draggingSumo = false;
    this.draggingDecorIdx = null;
    this.draggingMechanicIdx = null;
    this.clearHoverOutline();
    this.input?.setDefaultCursor('default');
  }

  private pushHistory(): void {
    const snap: EditorSnapshot = {
      controlPoints: this.level.controlPoints.map((p) => ({ x: p.x, y: p.y })),
      shooterPos: { x: this.level.shooterPos.x, y: this.level.shooterPos.y },
      sumoPos: {
        x: this.level.sumoPos?.x ?? this.sumoHandle?.x ?? 1195,
        y: this.level.sumoPos?.y ?? this.sumoHandle?.y ?? 661,
      },
      decor: (this.level.decor ?? []).map((d) => ({ ...d })),
      mechanics: (this.level.mechanics ?? []).map((m) => ({ ...m })),
    };
    this.history.push(snap);
    if (this.history.length > MAX_HISTORY) {
      this.history.shift();
    }
    this.syncUndoUi();
  }

  private undo(): void {
    const snap = this.history.pop();
    if (!snap) return;
    this.clearDragState();
    this.level.controlPoints = snap.controlPoints;
    this.level.shooterPos = snap.shooterPos;
    this.level.sumoPos = snap.sumoPos;
    this.level.decor = snap.decor;
    this.level.mechanics = snap.mechanics;
    this.shooterHandle.setPosition(snap.shooterPos.x, snap.shooterPos.y);
    this.sumoHandle.setPosition(snap.sumoPos.x, snap.sumoPos.y);
    this.selectedDecorIdx = null;
    this.selectedMechanicIdx = null;
    this.rebuildSplineAndHandles();
    this.rebuildDecor();
    this.rebuildMechanics();
    this.syncDecorUi();
    this.syncMechanicUi();
    this.syncUndoUi();
  }

  private syncUndoUi(): void {
    if (!this.panelEl) return;
    const btn = this.panelEl.querySelector('#ed-undo') as HTMLButtonElement | null;
    if (!btn) return;
    btn.disabled = this.history.length === 0;
    btn.style.opacity = this.history.length === 0 ? '0.45' : '1';
    btn.textContent = `Отменить (Ctrl+Z)${this.history.length > 0 ? ` [${this.history.length}]` : ''}`;
  }

  private syncModeInteractivity(): void {
    const isTrack = this.mode === 'track';
    const isDecor = this.mode === 'decor';
    const isMechanics = this.mode === 'mechanics';

    this.shooterHandle?.setAlpha(isTrack ? 1 : 0.65);
    this.sumoHandle?.setAlpha(isTrack ? 1 : 0.65);
    this.gateSprite?.setAlpha(isTrack ? 1 : 0.65);

    if (this.shooterHandle?.input) this.shooterHandle.input.enabled = isTrack;
    if (this.sumoHandle?.input) this.sumoHandle.input.enabled = isTrack;
    if (this.gateSprite?.input) this.gateSprite.input.enabled = isTrack;

    for (const h of this.handles) {
      h.setAlpha(isTrack ? 1 : 0.2);
      if (h.input) h.input.enabled = isTrack;
    }
    for (const s of this.decorSprites) {
      if (s.input) s.input.enabled = isDecor;
    }
    for (const mc of this.mechanicContainers) {
      mc.setAlpha(isMechanics ? 1 : 0.78);
      if (mc.input) mc.input.enabled = isMechanics;
    }
    this.drawDecorSelection();
  }

  private insertPointOnBelt(x: number, y: number, clickArcDist: number): void {
    const pts = this.level.controlPoints;
    const cpDists = pts.map((pt) => this.spline.getClosestDistance(pt.x, pt.y).distance);

    let insertIdx = pts.length;
    for (let k = 0; k < cpDists.length - 1; k++) {
      if (clickArcDist >= cpDists[k] && clickArcDist <= cpDists[k + 1]) {
        insertIdx = k + 1;
        break;
      }
    }

    this.pushHistory();
    pts.splice(insertIdx, 0, { x: Math.round(x), y: Math.round(y) });
    this.draggingPointIdx = insertIdx;
    this.input.setDefaultCursor('grabbing');
    this.rebuildSplineAndHandles();
  }

  private deleteSelectedItem(): void {
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'SELECT') return;

    if (this.mode === 'decor' && this.selectedDecorIdx !== null) {
      this.pushHistory();
      this.level.decor?.splice(this.selectedDecorIdx, 1);
      this.selectedDecorIdx = null;
      this.draggingDecorIdx = null;
      this.clearHoverOutline();
      this.rebuildDecor();
      this.syncDecorUi();
    } else if (this.mode === 'mechanics' && this.selectedMechanicIdx !== null) {
      this.pushHistory();
      this.level.mechanics?.splice(this.selectedMechanicIdx, 1);
      this.selectedMechanicIdx = null;
      this.draggingMechanicIdx = null;
      this.clearHoverOutline();
      this.rebuildMechanics();
      this.syncMechanicUi();
    }
  }

  private bindPointerEvents(): void {
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer, currentlyOver: Phaser.GameObjects.GameObject[]) => {
      if (currentlyOver.length > 0) return;
      if (!pointer.leftButtonDown()) return;

      if (this.mode === 'track') {
        const closest = this.spline.getClosestDistance(pointer.x, pointer.y);
        if (closest.distSq <= 38 * 38) {
          // Click on conveyor belt line -> insert new point between adjacent control points
          this.insertPointOnBelt(pointer.x, pointer.y, closest.distance);
        } else if (pointer.event.shiftKey) {
          // Shift + LMB on empty space -> append point at end of track
          this.pushHistory();
          const pt: Vec2 = { x: Math.round(pointer.x), y: Math.round(pointer.y) };
          this.level.controlPoints.push(pt);
          this.draggingPointIdx = this.level.controlPoints.length - 1;
          this.input.setDefaultCursor('grabbing');
          this.rebuildSplineAndHandles();
        } else {
          this.clearDragState();
        }
      } else if (this.mode === 'decor') {
        // Decor mode: place only if an add-prop tool is selected (not "Выбор / Двигать")
        if (this.selectedPropKey !== null) {
          this.pushHistory();
          if (!this.level.decor) this.level.decor = [];
          const newItem: DecorConfigItem = {
            key: this.selectedPropKey,
            x: Math.round(pointer.x),
            y: Math.round(pointer.y),
            angle: Number(Phaser.Math.DegToRad(this.decorAngleDeg).toFixed(4)),
          };
          this.level.decor.push(newItem);
          this.selectedDecorIdx = this.level.decor.length - 1;
          this.draggingDecorIdx = this.selectedDecorIdx;
          this.input.setDefaultCursor('grabbing');
          this.rebuildDecor();
          this.syncDecorUi();
        } else {
          this.selectedDecorIdx = null;
          this.drawDecorSelection();
        }
      } else if (this.mode === 'mechanics') {
        if (this.selectedMechanicType !== null) {
          this.pushHistory();
          if (!this.level.mechanics) this.level.mechanics = [];
          const newItem: MechanicConfigItem = {
            type: this.selectedMechanicType,
            x: Math.round(pointer.x),
            y: Math.round(pointer.y),
            angle: Number(Phaser.Math.DegToRad(this.mechanicAngleDeg).toFixed(4)),
            length: this.mechanicLength,
          };
          this.level.mechanics.push(newItem);
          this.selectedMechanicIdx = this.level.mechanics.length - 1;
          this.draggingMechanicIdx = this.selectedMechanicIdx;
          this.input.setDefaultCursor('grabbing');
          this.rebuildMechanics();
          this.syncMechanicUi();
        } else {
          this.selectedMechanicIdx = null;
          this.drawDecorSelection();
        }
      }
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.isDown) {
        if (this.isDraggingAnything()) this.clearDragState();
        return;
      }
      if (this.mode === 'track') {
        if (this.draggingShooter) {
          this.level.shooterPos.x = Math.round(pointer.x);
          this.level.shooterPos.y = Math.round(pointer.y);
          this.shooterHandle.setPosition(this.level.shooterPos.x, this.level.shooterPos.y);
          this.showHoverCircle(this.shooterHandle.x, this.shooterHandle.y, 94);
        } else if (this.draggingSumo) {
          if (!this.level.sumoPos) this.level.sumoPos = { x: 0, y: 0 };
          this.level.sumoPos.x = Math.round(pointer.x);
          this.level.sumoPos.y = Math.round(pointer.y);
          this.sumoHandle.setPosition(this.level.sumoPos.x, this.level.sumoPos.y);
          this.showHoverCircle(this.sumoHandle.x, this.sumoHandle.y, 108);
        } else if (this.draggingPointIdx !== null) {
          const pt = this.level.controlPoints[this.draggingPointIdx];
          if (pt) {
            pt.x = Math.round(pointer.x);
            pt.y = Math.round(pointer.y);
            this.rebuildSplineAndHandles();
            this.showHoverCircle(pt.x, pt.y, 16);
          }
        }
      } else if (this.mode === 'decor' && this.draggingDecorIdx !== null) {
        const item = this.level.decor?.[this.draggingDecorIdx];
        const sprite = this.decorSprites[this.draggingDecorIdx];
        const shadow = this.decorShadows[this.draggingDecorIdx];
        if (item && sprite) {
          item.x = Math.round(pointer.x);
          item.y = Math.round(pointer.y);
          sprite.setPosition(item.x, item.y);
          shadow?.setPosition(item.x + 4, item.y + 5);
          this.drawDecorSelection();
        }
      } else if (this.mode === 'mechanics' && this.draggingMechanicIdx !== null) {
        const item = this.level.mechanics?.[this.draggingMechanicIdx];
        const container = this.mechanicContainers[this.draggingMechanicIdx];
        if (item && container) {
          item.x = Math.round(pointer.x);
          item.y = Math.round(pointer.y);
          container.setPosition(item.x, item.y);
          this.drawDecorSelection();
        }
      }
    });

    const releaseDrag = () => this.clearDragState();
    this.input.on('pointerup', releaseDrag);
    this.input.on('pointerupoutside', releaseDrag);
    this.input.on('gameout', releaseDrag);
    this.windowMouseUpHandler = releaseDrag;
    window.addEventListener('mouseup', releaseDrag);

    this.input.on('wheel', (_p: Phaser.Input.Pointer, _over: unknown[], _dx: number, dy: number) => {
      if (this.mode === 'decor' && this.selectedDecorIdx !== null) {
        this.rotateSelectedDecor(dy > 0 ? 10 : -10);
      } else if (this.mode === 'mechanics' && this.selectedMechanicIdx !== null) {
        this.rotateSelectedMechanic(dy > 0 ? 10 : -10);
      }
    });
  }

  private bindKeyboardEvents(): void {
    this.input.keyboard?.on('keydown-Q', () => {
      if (this.mode === 'decor') this.rotateSelectedDecor(-15);
      else if (this.mode === 'mechanics') this.rotateSelectedMechanic(-15);
    });
    this.input.keyboard?.on('keydown-E', () => {
      if (this.mode === 'decor') this.rotateSelectedDecor(15);
      else if (this.mode === 'mechanics') this.rotateSelectedMechanic(15);
    });
    this.input.keyboard?.on('keydown-DELETE', () => this.deleteSelectedItem());
    this.input.keyboard?.on('keydown-BACKSPACE', () => this.deleteSelectedItem());
    this.input.keyboard?.on('keydown-ESC', () => this.clearDragState());
    this.input.keyboard?.on('keydown-Z', (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        this.undo();
      }
    });
  }

  private rotateSelectedMechanic(deltaDeg: number): void {
    if (this.mode !== 'mechanics') return;
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'SELECT') return;

    this.mechanicAngleDeg = ((this.mechanicAngleDeg + deltaDeg + 180) % 360) - 180;
    const rad = Number(Phaser.Math.DegToRad(this.mechanicAngleDeg).toFixed(4));
    if (this.selectedMechanicIdx !== null) {
      const item = this.level.mechanics?.[this.selectedMechanicIdx];
      const container = this.mechanicContainers[this.selectedMechanicIdx];
      if (item && container) {
        item.angle = rad;
        container.setRotation(rad);
        this.drawDecorSelection();
      }
    }
    this.syncMechanicUi();
  }

  private syncMechanicUi(): void {
    if (!this.panelEl) return;
    const angleSlider = this.panelEl.querySelector('#ed-mech-angle') as HTMLInputElement | null;
    const angleVal = this.panelEl.querySelector('#ed-mech-angle-val');
    const lenSlider = this.panelEl.querySelector('#ed-mech-len') as HTMLInputElement | null;
    const lenVal = this.panelEl.querySelector('#ed-mech-len-val');
    if (angleSlider) angleSlider.value = String(this.mechanicAngleDeg);
    if (angleVal) angleVal.textContent = `${this.mechanicAngleDeg}°`;
    if (lenSlider) lenSlider.value = String(this.mechanicLength);
    if (lenVal) lenVal.textContent = `${this.mechanicLength}px`;
  }

  private rotateSelectedDecor(deltaDeg: number): void {
    if (this.mode !== 'decor') return;
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'SELECT') return;

    this.decorAngleDeg = ((this.decorAngleDeg + deltaDeg + 180) % 360) - 180;
    const rad = Number(Phaser.Math.DegToRad(this.decorAngleDeg).toFixed(4));
    if (this.selectedDecorIdx !== null) {
      const item = this.level.decor?.[this.selectedDecorIdx];
      const sprite = this.decorSprites[this.selectedDecorIdx];
      const shadow = this.decorShadows[this.selectedDecorIdx];
      if (item && sprite) {
        item.angle = rad;
        sprite.setRotation(rad);
        shadow?.setRotation(rad);
      }
    }
    this.syncDecorUi();
  }

  private syncDecorUi(): void {
    if (!this.panelEl) return;
    const angleSlider = this.panelEl.querySelector('#ed-decor-angle') as HTMLInputElement | null;
    const angleVal = this.panelEl.querySelector('#ed-decor-angle-val');
    if (angleSlider) angleSlider.value = String(this.decorAngleDeg);
    if (angleVal) angleVal.textContent = `${this.decorAngleDeg}°`;
  }

  update(_time: number, deltaMs: number): void {
    if (!this.previewRunning) {
      for (const s of this.previewSprites) s.setVisible(false);
      return;
    }

    const dt = Math.min(0.05, deltaMs / 1000);
    const total = this.spline.getTotalLength();
    this.previewOffset = (this.previewOffset + this.level.baseSpeed * dt) % total;

    const previewCount = 12;
    while (this.previewSprites.length < previewCount) {
      const idx = this.previewSprites.length;
      const img = this.add.image(0, 0, `plate_${idx % this.level.colorCount}`).setScale(0.355).setDepth(10);
      this.previewSprites.push(img);
    }

    for (let i = 0; i < previewCount; i++) {
      const d = (this.previewOffset + i * PLATE_DIAMETER) % total;
      const pt = this.spline.getPointAt(d);
      const s = this.previewSprites[i];
      s.setVisible(true).setPosition(pt.x, pt.y).setRotation(0);
    }
  }

  private createDomToolbar(): void {
    const el = document.createElement('div');
    el.id = 'editor-panel';
    Object.assign(el.style, {
      position: 'fixed',
      top: '12px',
      right: '12px',
      width: '274px',
      boxSizing: 'border-box',
      maxHeight: 'calc(100vh - 24px)',
      overflowY: 'auto',
      background: 'rgba(28, 28, 34, 0.93)',
      color: '#f8f9fa',
      padding: '12px',
      borderRadius: '10px',
      fontSize: '13px',
      zIndex: '100',
      boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
    });

    const presetOpts = CHAPTERS.map((ch) => {
      const opts = LEVELS.filter((l) => l.id >= ch.startLevel && l.id <= ch.endLevel)
        .map(
          (l) =>
            `<option value="${LEVELS.indexOf(l)}" ${l.id === this.level.id ? 'selected' : ''}>Ур.${l.id}: ${l.name}</option>`
        )
        .join('');
      return `<optgroup label="Глава ${ch.id}. ${ch.title}">${opts}</optgroup>`;
    }).join('');

    const propBtns = PROP_CATALOG.map(
      (p) =>
        `<button type="button" class="ed-prop-btn" data-key="${p.key}" style="padding:5px 6px;border-radius:5px;border:1px solid #495057;background:#343a40;color:#fff;cursor:pointer;font-size:12px;">${PROP_LABELS[p.key] ?? p.key}</button>`
    ).join('');

    el.innerHTML = `
      <div id="ed-header" style="display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:move;user-select:none;padding-bottom:4px;border-bottom:1px solid rgba(255,255,255,0.12);">
        <span style="font-weight:700;font-size:14px;">⋮⋮ Редактор (?editor=1)</span>
        <button id="ed-collapse" type="button" title="Свернуть/развернуть" style="padding:2px 8px;border:1px solid #495057;border-radius:4px;background:#343a40;color:#fff;cursor:pointer;font-size:12px;">—</button>
      </div>
      <div id="ed-body" style="display:flex;flex-direction:column;gap:8px;">
      <div style="display:flex;gap:4px;">
        <button id="ed-mode-track" type="button" style="flex:1;padding:6px 4px;border:none;border-radius:5px;background:#3a86ff;color:#fff;font-weight:600;cursor:pointer;font-size:12px;">Трасса</button>
        <button id="ed-mode-decor" type="button" style="flex:1;padding:6px 4px;border:none;border-radius:5px;background:#495057;color:#fff;font-weight:600;cursor:pointer;font-size:12px;">Декор</button>
        <button id="ed-mode-mechanics" type="button" style="flex:1;padding:6px 4px;border:none;border-radius:5px;background:#495057;color:#fff;font-weight:600;cursor:pointer;font-size:12px;">Механики</button>
      </div>
      <button id="ed-undo" type="button" disabled style="padding:5px;border:1px solid #495057;border-radius:5px;background:#343a40;color:#fff;cursor:pointer;font-size:12px;opacity:0.45;">Отменить (Ctrl+Z)</button>
      <div id="ed-hint" style="font-size:11px;color:#adb5bd;">ЛКМ по объекту: перетащить<br/>ЛКМ по ленте: вставить точку<br/>Shift+ЛКМ: добавить в конец, ПКМ: удалить</div>

      <div id="ed-mechanics-section" style="display:none;flex-direction:column;gap:8px;padding:8px;background:rgba(255,255,255,0.06);border-radius:6px;">
        <button type="button" id="ed-mech-select" class="ed-mech-btn" data-type="" style="padding:6px;border-radius:5px;border:1px solid #f4a261;background:#2a9d8f;color:#fff;font-weight:600;cursor:pointer;font-size:12px;">Выбор / Двигать</button>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
          <button type="button" class="ed-mech-btn" data-type="wall" style="padding:6px 4px;border-radius:5px;border:1px solid #495057;background:#343a40;color:#fff;cursor:pointer;font-size:12px;">Стенка-ширма</button>
          <button type="button" class="ed-mech-btn" data-type="bumper" style="padding:6px 4px;border-radius:5px;border:1px solid #495057;background:#343a40;color:#fff;cursor:pointer;font-size:12px;">Бортик-рикошет</button>
          <button type="button" class="ed-mech-btn" data-type="tunnel" style="padding:6px 4px;border-radius:5px;border:1px solid #495057;background:#343a40;color:#fff;cursor:pointer;font-size:12px;">Туннель</button>
          <button type="button" class="ed-mech-btn" data-type="bell" style="padding:6px 4px;border-radius:5px;border:1px solid #495057;background:#343a40;color:#fff;cursor:pointer;font-size:12px;">Колокольчик</button>
        </div>
        <label style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;">
          <span>Угол (Q/E): <strong id="ed-mech-angle-val">0°</strong></span>
          <input id="ed-mech-angle" type="range" min="-180" max="180" step="5" value="0" style="width:115px;" />
        </label>
        <label style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;">
          <span>Длина: <strong id="ed-mech-len-val">120px</strong></span>
          <input id="ed-mech-len" type="range" min="60" max="240" step="10" value="120" style="width:115px;" />
        </label>
        <button id="ed-mech-clear" type="button" style="padding:5px;border:none;border-radius:4px;background:#6c757d;color:#fff;cursor:pointer;font-size:12px;">Очистить механики</button>
      </div>

      <div id="ed-decor-section" style="display:none;flex-direction:column;gap:8px;padding:8px;background:rgba(255,255,255,0.06);border-radius:6px;">
        <button type="button" id="ed-decor-select" class="ed-prop-btn" data-key="" style="padding:6px;border-radius:5px;border:1px solid #f4a261;background:#2a9d8f;color:#fff;font-weight:600;cursor:pointer;font-size:12px;">Выбор / Двигать</button>
        <div style="font-weight:600;font-size:12px;">Добавить предмет:</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">${propBtns}</div>
        <label style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;">
          <span>Угол (Q/E): <strong id="ed-decor-angle-val">0°</strong></span>
          <input id="ed-decor-angle" type="range" min="-180" max="180" step="5" value="0" style="width:120px;" />
        </label>
        <div style="display:flex;gap:6px;">
          <button id="ed-decor-auto" type="button" style="flex:1;padding:5px;border:none;border-radius:4px;background:#e9c46a;color:#1d1d22;font-weight:600;cursor:pointer;font-size:12px;">Авто-декор</button>
          <button id="ed-decor-clear" type="button" style="flex:1;padding:5px;border:none;border-radius:4px;background:#6c757d;color:#fff;cursor:pointer;font-size:12px;">Очистить декор</button>
        </div>
      </div>

      <label>Пресет: <select id="ed-preset" style="width:100%;padding:3px;">${presetOpts}</select></label>
      <label>ID: <input id="ed-id" type="number" value="${this.level.id}" style="width:60px;" />
             Имя: <input id="ed-name" type="text" value="${this.level.name}" style="width:115px;" /></label>
      <label>Тарелок: <input id="ed-count" type="number" value="${this.level.plateCount}" style="width:55px;" />
             Цветов: <input id="ed-colors" type="number" min="3" max="6" value="${this.level.colorCount}" style="width:45px;" /></label>
      <label>Скорость: <input id="ed-speed" type="number" value="${this.level.baseSpeed}" style="width:55px;" />
             Сытость: <input id="ed-eaten" type="number" min="1" max="10" value="${this.level.maxEatenPlates}" style="width:45px;" /></label>
      <label>Крышки %: <input id="ed-covered" type="number" min="0" max="100" step="5" value="${Math.round((this.level.coveredChance ?? 0) * 100)}" style="width:55px;" /></label>
      <button id="ed-preview" type="button" style="padding:6px;cursor:pointer;">Тест движения</button>
      <button id="ed-play" type="button" style="padding:6px;background:#2a9d8f;color:#fff;border:none;border-radius:4px;cursor:pointer;">Играть уровень</button>
      <div style="display:flex;gap:6px;">
        <button id="ed-save-project" type="button" style="flex:1;padding:6px;background:#3a86ff;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:600;font-size:12px;">Сохранить в проект</button>
        <button id="ed-export" type="button" style="flex:1;padding:6px;background:#e63946;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:12px;">Экспорт JSON</button>
      </div>
      <div id="ed-msg" style="font-size:11px;color:#80ed99;min-height:14px;"></div>
      </div>
    `;

    document.body.appendChild(el);
    this.panelEl = el;

    // Make #editor-panel draggable by its header and collapsible
    const headerEl = el.querySelector('#ed-header') as HTMLDivElement;
    const bodyEl = el.querySelector('#ed-body') as HTMLDivElement;
    const collapseBtn = el.querySelector('#ed-collapse') as HTMLButtonElement;
    let collapsed = false;
    collapseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      collapsed = !collapsed;
      bodyEl.style.display = collapsed ? 'none' : 'flex';
      collapseBtn.textContent = collapsed ? '+' : '—';
    });

    let draggingPanel = false;
    let dragOffX = 0;
    let dragOffY = 0;
    headerEl.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('#ed-collapse')) return;
      draggingPanel = true;
      const rect = el.getBoundingClientRect();
      el.style.left = `${rect.left}px`;
      el.style.top = `${rect.top}px`;
      el.style.right = 'auto';
      dragOffX = e.clientX - rect.left;
      dragOffY = e.clientY - rect.top;
      e.preventDefault();
    });
    const onPanelMove = (e: MouseEvent) => {
      if (!draggingPanel) return;
      const maxX = Math.max(0, window.innerWidth - el.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - 40);
      const nx = Math.max(0, Math.min(maxX, e.clientX - dragOffX));
      const ny = Math.max(0, Math.min(maxY, e.clientY - dragOffY));
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
    };
    const onPanelUp = () => {
      draggingPanel = false;
    };
    window.addEventListener('mousemove', onPanelMove);
    window.addEventListener('mouseup', onPanelUp);
    this.panelCleanup = () => {
      window.removeEventListener('mousemove', onPanelMove);
      window.removeEventListener('mouseup', onPanelUp);
    };

    const modeTrackBtn = el.querySelector('#ed-mode-track') as HTMLButtonElement;
    const modeDecorBtn = el.querySelector('#ed-mode-decor') as HTMLButtonElement;
    const modeMechBtn = el.querySelector('#ed-mode-mechanics') as HTMLButtonElement;
    const decorSection = el.querySelector('#ed-decor-section') as HTMLDivElement;
    const mechSection = el.querySelector('#ed-mechanics-section') as HTMLDivElement;
    const hintEl = el.querySelector('#ed-hint') as HTMLDivElement;

    const setMode = (next: EditorMode) => {
      this.clearDragState();
      this.mode = next;
      const isTrack = next === 'track';
      const isDecor = next === 'decor';
      const isMech = next === 'mechanics';
      modeTrackBtn.style.background = isTrack ? '#3a86ff' : '#495057';
      modeDecorBtn.style.background = isDecor ? '#e76f51' : '#495057';
      modeMechBtn.style.background = isMech ? '#b83227' : '#495057';
      decorSection.style.display = isDecor ? 'flex' : 'none';
      mechSection.style.display = isMech ? 'flex' : 'none';
      hintEl.innerHTML = isTrack
        ? 'ЛКМ по объекту: перетащить<br/>ЛКМ по ленте: вставить точку<br/>Shift+ЛКМ: добавить в конец, ПКМ: удалить'
        : 'Выделяй и двигай ЛКМ<br/>Q/E или колесо: поворот<br/>Delete или ПКМ: удалить';
      this.syncModeInteractivity();
    };

    modeTrackBtn.addEventListener('click', () => setMode('track'));
    modeDecorBtn.addEventListener('click', () => setMode('decor'));
    modeMechBtn.addEventListener('click', () => setMode('mechanics'));
    el.querySelector('#ed-undo')?.addEventListener('click', () => this.undo());

    const updateMechButtons = () => {
      el.querySelectorAll<HTMLButtonElement>('.ed-mech-btn').forEach((b) => {
        const t = (b.dataset.type || null) as MechanicType | null;
        if (t === null) {
          b.style.background = this.selectedMechanicType === null ? '#2a9d8f' : '#343a40';
        } else {
          b.style.background = this.selectedMechanicType === t ? '#b83227' : '#343a40';
        }
      });
    };

    el.querySelectorAll<HTMLButtonElement>('.ed-mech-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedMechanicType = (btn.dataset.type || null) as MechanicType | null;
        updateMechButtons();
      });
    });

    el.querySelector('#ed-mech-angle')?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value) || 0;
      this.mechanicAngleDeg = val;
      const rad = Number(Phaser.Math.DegToRad(val).toFixed(4));
      if (this.selectedMechanicIdx !== null) {
        const item = this.level.mechanics?.[this.selectedMechanicIdx];
        const container = this.mechanicContainers[this.selectedMechanicIdx];
        if (item && container) {
          item.angle = rad;
          container.setRotation(rad);
          this.drawDecorSelection();
        }
      }
      this.syncMechanicUi();
    });

    el.querySelector('#ed-mech-len')?.addEventListener('input', (e) => {
      const val = Math.max(60, Math.min(240, Number((e.target as HTMLInputElement).value) || 120));
      this.mechanicLength = val;
      if (this.selectedMechanicIdx !== null) {
        const item = this.level.mechanics?.[this.selectedMechanicIdx];
        if (item) {
          item.length = val;
          this.rebuildMechanics();
        }
      }
      this.syncMechanicUi();
    });

    el.querySelector('#ed-mech-clear')?.addEventListener('click', () => {
      this.pushHistory();
      this.level.mechanics = [];
      this.selectedMechanicIdx = null;
      this.rebuildMechanics();
    });

    const updatePropButtons = () => {
      el.querySelectorAll<HTMLButtonElement>('.ed-prop-btn').forEach((b) => {
        const key = b.dataset.key || null;
        if (key === null) {
          b.style.background = this.selectedPropKey === null ? '#2a9d8f' : '#343a40';
        } else {
          b.style.background = this.selectedPropKey === key ? '#e76f51' : '#343a40';
        }
      });
    };

    el.querySelectorAll<HTMLButtonElement>('.ed-prop-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedPropKey = btn.dataset.key || null;
        updatePropButtons();
      });
    });

    el.querySelector('#ed-decor-angle')?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value) || 0;
      this.decorAngleDeg = val;
      const rad = Number(Phaser.Math.DegToRad(val).toFixed(4));
      if (this.selectedDecorIdx !== null) {
        const item = this.level.decor?.[this.selectedDecorIdx];
        const sprite = this.decorSprites[this.selectedDecorIdx];
        const shadow = this.decorShadows[this.selectedDecorIdx];
        if (item && sprite) {
          item.angle = rad;
          sprite.setRotation(rad);
          shadow?.setRotation(rad);
        }
      }
      this.syncDecorUi();
    });

    el.querySelector('#ed-decor-auto')?.addEventListener('click', () => {
      this.pushHistory();
      this.populateDefaultDecor();
      this.selectedDecorIdx = null;
      this.rebuildDecor();
    });

    el.querySelector('#ed-decor-clear')?.addEventListener('click', () => {
      this.pushHistory();
      this.level.decor = [];
      this.selectedDecorIdx = null;
      this.rebuildDecor();
    });

    const syncFromInputs = () => {
      this.level.id = Number((el.querySelector('#ed-id') as HTMLInputElement).value) || 1;
      this.level.name = (el.querySelector('#ed-name') as HTMLInputElement).value || 'Уровень';
      this.level.plateCount = Number((el.querySelector('#ed-count') as HTMLInputElement).value) || 45;
      this.level.colorCount = Math.max(3, Math.min(6, Number((el.querySelector('#ed-colors') as HTMLInputElement).value) || 4));
      this.level.baseSpeed = Number((el.querySelector('#ed-speed') as HTMLInputElement).value) || 55;
      this.level.maxEatenPlates = Number((el.querySelector('#ed-eaten') as HTMLInputElement).value) || 5;
      const covPct = Math.max(0, Math.min(100, Number((el.querySelector('#ed-covered') as HTMLInputElement).value) || 0));
      this.level.coveredChance = Number((covPct / 100).toFixed(2));
    };

    el.querySelector('#ed-preset')?.addEventListener('change', (e) => {
      const idx = Number((e.target as HTMLSelectElement).value);
      const picked = LEVELS[idx];
      if (picked) {
        this.clearDragState();
        this.scene.restart({ level: picked });
      }
    });

    el.querySelector('#ed-preview')?.addEventListener('click', () => {
      syncFromInputs();
      this.previewRunning = !this.previewRunning;
    });

    el.querySelector('#ed-play')?.addEventListener('click', () => {
      syncFromInputs();
      this.scene.start('game', { level: this.level });
    });

    const buildLevelPayload = () => ({
      ...this.level,
      chefPos: { ...this.level.shooterPos },
      sumoPos: this.level.sumoPos
        ? { ...this.level.sumoPos }
        : { x: Math.round(this.sumoHandle.x), y: Math.round(this.sumoHandle.y) },
    });

    el.querySelector('#ed-save-project')?.addEventListener('click', async () => {
      syncFromInputs();
      const msg = el.querySelector('#ed-msg') as HTMLDivElement | null;
      try {
        const res = await fetch('/api/save-level', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildLevelPayload()),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (msg) {
          msg.style.color = '#80ed99';
          msg.textContent = 'Уровень сохранён!';
        }
      } catch {
        if (msg) {
          msg.style.color = '#ffadad';
          msg.textContent = 'Ошибка сохранения (нужен dev-сервер)';
        }
      }
    });

    el.querySelector('#ed-export')?.addEventListener('click', () => {
      syncFromInputs();
      const json = JSON.stringify(buildLevelPayload(), null, 2);
      navigator.clipboard?.writeText(json).catch(() => {});

      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `level_${String(this.level.id).padStart(2, '0')}.json`;
      a.click();
      URL.revokeObjectURL(url);

      const msg = el.querySelector('#ed-msg') as HTMLDivElement | null;
      if (msg) {
        msg.style.color = '#80ed99';
        msg.textContent = 'JSON скачан и скопирован!';
      }
    });
  }
}
