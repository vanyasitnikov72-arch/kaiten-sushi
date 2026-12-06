import Phaser from 'phaser';
import { PLATE_SPECS } from '../config/constants';
import type { PlateBonus } from '../core/LevelData';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  preload(): void {
    this.load.image('bg_table', 'assets/sprites/bg_table.png');
    this.load.image('bg_menu', 'assets/sprites/bg_menu.png');
    this.load.image('chef_cat', 'assets/sprites/chef_topdown.png');
    this.load.image('sumo_idle', 'assets/sprites/sumo_idle.png');
    this.load.image('sumo_eat_1', 'assets/sprites/sumo_eat_1.png');
    this.load.image('sumo_eat_2', 'assets/sprites/sumo_eat_2.png');
    this.load.image('sumo_eat_3', 'assets/sprites/sumo_eat_3.png');
    this.load.image('sumo_eat_4', 'assets/sprites/sumo_eat_4.png');
    this.load.image('sumo_full', 'assets/sprites/sumo_full.png');

    for (const spec of PLATE_SPECS) {
      for (const variantKey of spec.variants) {
        this.load.image(variantKey, `assets/sprites/${variantKey}.png`);
        this.load.image(`plate_${spec.id}`, `assets/sprites/${spec.key}.png`);
      }
      this.load.image(`empty_${spec.id}`, `assets/sprites/${spec.key.replace('plate_', 'empty_')}.png`);
    }

    this.load.image('special_wasabi', 'assets/sprites/special_wasabi.png');
    this.load.image('special_soy', 'assets/sprites/special_soy.png');
    this.load.image('special_ginger', 'assets/sprites/special_ginger.png');
    this.load.image('special_chopsticks', 'assets/sprites/special_chopsticks.png');

    this.load.image('prop_tea', 'assets/sprites/props/prop_tea.png');
    this.load.image('prop_soy_bowl', 'assets/sprites/props/prop_soy_bowl.png');
    this.load.image('prop_chopsticks', 'assets/sprites/props/prop_chopsticks.png');
    this.load.image('prop_mat', 'assets/sprites/props/prop_mat.png');
    this.load.image('prop_sake', 'assets/sprites/props/prop_sake.png');
    this.load.image('prop_ginger', 'assets/sprites/props/prop_ginger.png');
    this.load.image('noren_gate', 'assets/sprites/props/noren_gate.png');
    this.load.image('decor_bonsai', 'assets/sprites/decor_bonsai.png');
    this.load.image('decor_teapot', 'assets/sprites/decor_teapot.png');
    this.load.image('decor_fan', 'assets/sprites/decor_fan.png');
    this.load.image('decor_oshibori', 'assets/sprites/decor_oshibori.png');
    this.load.image('decor_lantern', 'assets/sprites/decor_lantern.png');
    this.load.image('decor_sakura_cup', 'assets/sprites/decor_sakura_cup.png');
    this.load.image('mech_wall', 'assets/sprites/mech_wall.png');
    this.load.image('mech_bumper', 'assets/sprites/mech_bumper.png');
    this.load.image('mech_bell', 'assets/sprites/mech_bell.png');
    this.load.image('mech_tunnel', 'assets/sprites/mech_tunnel.png');

    this.load.audio('sumo-eat', 'assets/audio/sumo-eat.mp3');
    this.load.audio('sumo-inflate', 'assets/audio/sumo-inflate.mp3');
    this.load.audio('sumo-taiko', 'assets/audio/sumo-taiko.mp3');
    this.load.audio('sumo-gameover', 'assets/audio/sumo-gameover.mp3');
    this.load.audio('sfx-clack', 'assets/audio/sfx-clack.mp3');
    this.load.audio('sfx-throw', 'assets/audio/sfx-throw.mp3');
    this.load.audio('sfx-bell', 'assets/audio/sfx-bell.mp3');
    this.load.audio('sfx-wasabi', 'assets/audio/sfx-wasabi.mp3');
    this.load.audio('sfx-win', 'assets/audio/sfx-win.mp3');
    this.load.audio('sfx-tea', 'assets/audio/sfx-tea.mp3');
    this.load.audio('bgm_ambient', 'assets/audio/japan_ambient.mp3');
  }

  create(): void {
    // Ensure crisp LINEAR filtering on all loaded sprites
    const keys = [
      'bg_table',
      'bg_menu',
      'chef_cat',
      'sumo_idle',
      'sumo_eat_1',
      'sumo_eat_2',
      'sumo_eat_3',
      'sumo_eat_4',
      'sumo_full',
      'special_wasabi',
      'special_soy',
      'special_ginger',
      'special_chopsticks',
      'prop_tea',
      'prop_soy_bowl',
      'prop_chopsticks',
      'prop_mat',
      'prop_sake',
      'prop_ginger',
      'noren_gate',
      'decor_bonsai',
      'decor_teapot',
      'decor_fan',
      'decor_oshibori',
      'decor_lantern',
      'decor_sakura_cup',
      'mech_wall',
      'mech_bumper',
      'mech_bell',
      'mech_tunnel',
      ...PLATE_SPECS.flatMap((s) => [...s.variants, `plate_${s.id}`, `empty_${s.id}`]),
    ];
    for (const k of keys) {
      this.textures.get(k).setFilter(Phaser.Textures.FilterMode.LINEAR);
    }

    this.generatePlateShadow();
    this.generateLanternGlow();
    this.generateBonusBadges();
    this.generateSakuraTexture();
    this.generateParticleTexture();

    const params = new URLSearchParams(window.location.search);
    if (params.get('editor') === '1') {
      this.scene.start('editor');
    } else {
      this.scene.start('menu');
    }
  }

  private generatePlateShadow(): void {
    if (this.textures.exists('plate_shadow')) return;
    const tex = this.textures.createCanvas('plate_shadow', 110, 110);
    if (!tex) return;
    const ctx = tex.getContext();
    const grad = ctx.createRadialGradient(55, 55, 16, 55, 55, 52);
    grad.addColorStop(0, 'rgba(43, 20, 8, 0.42)');
    grad.addColorStop(0.65, 'rgba(43, 20, 8, 0.22)');
    grad.addColorStop(1, 'rgba(43, 20, 8, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(55, 55, 50, 46, 0, 0, Math.PI * 2);
    ctx.fill();
    tex.refresh();
  }

  private generateLanternGlow(): void {
    if (this.textures.exists('lantern_glow')) return;
    const size = 512;
    const tex = this.textures.createCanvas('lantern_glow', size, size);
    if (!tex) return;
    const ctx = tex.getContext();
    const grad = ctx.createRadialGradient(256, 256, 12, 256, 256, 256);
    grad.addColorStop(0, 'rgba(255, 207, 112, 0.95)');
    grad.addColorStop(0.4, 'rgba(255, 207, 112, 0.42)');
    grad.addColorStop(1, 'rgba(255, 207, 112, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    tex.refresh();
  }

  private generateSakuraTexture(): void {
    if (this.textures.exists('sakura_petal')) return;
    const tex = this.textures.createCanvas('sakura_petal', 28, 28);
    if (!tex) return;
    const ctx = tex.getContext();
    ctx.fillStyle = '#ffb3c6';
    ctx.strokeStyle = '#9d4edd';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(14, 3);
    ctx.quadraticCurveTo(25, 9, 20, 23);
    ctx.quadraticCurveTo(14, 18, 8, 23);
    ctx.quadraticCurveTo(3, 9, 14, 3);
    ctx.fill();
    tex.refresh();
  }

  private generateParticleTexture(): void {
    if (this.textures.exists('particle_dot')) return;
    const g = this.add.graphics();
    g.fillStyle(0xffffff, 1);
    g.fillCircle(10, 10, 9);
    g.generateTexture('particle_dot', 20, 20);
    g.destroy();
  }

  private generateBonusBadges(): void {
    const bonuses: { id: PlateBonus; bg: number; accent: number }[] = [
      { id: 'wasabi', bg: 0x52b788, accent: 0xd8f3dc },
      { id: 'soy', bg: 0x3d2314, accent: 0xf4a261 },
      { id: 'ginger', bg: 0xff8fa3, accent: 0xfff0f3 },
      { id: 'chopsticks', bg: 0xffbe0b, accent: 0xffffff },
    ];

    for (const b of bonuses) {
      const key = `bonus_${b.id}`;
      if (this.textures.exists(key)) continue;
      const g = this.add.graphics();
      const cx = 18;
      const cy = 18;
      g.fillStyle(0x2b1408, 0.45).fillCircle(cx + 1, cy + 2, 14);
      g.fillStyle(b.bg, 1).fillCircle(cx, cy, 14);
      g.lineStyle(2.5, 0xffffff, 0.95).strokeCircle(cx, cy, 14);

      g.fillStyle(b.accent, 1);
      if (b.id === 'wasabi') {
        g.fillTriangle(cx, cy - 7, cx - 6, cy + 5, cx + 6, cy + 5);
      } else if (b.id === 'soy') {
        g.fillCircle(cx, cy + 3, 5);
        g.fillTriangle(cx, cy - 7, cx - 4, cy + 1, cx + 4, cy + 1);
      } else if (b.id === 'ginger') {
        g.fillTriangle(cx - 6, cy, cx + 1, cy - 5, cx + 1, cy + 5);
        g.fillTriangle(cx, cy, cx + 7, cy - 5, cx + 7, cy + 5);
      } else {
        g.lineStyle(3, b.accent, 1);
        g.lineBetween(cx - 6, cy + 6, cx + 6, cy - 6);
        g.lineBetween(cx - 6, cy - 2, cx + 6, cy + 5);
      }

      g.generateTexture(key, 36, 36);
      g.destroy();
    }
  }
}
