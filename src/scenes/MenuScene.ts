import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../config/constants';
import { DEFAULT_AUDIO_SETTINGS, GameUI, type AudioSettings } from '../ui/GameUI';

export class MenuScene extends Phaser.Scene {
  private ui!: GameUI;
  private audioSettings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };
  private bgm: Phaser.Sound.WebAudioSound | Phaser.Sound.HTML5AudioSound | Phaser.Sound.NoAudioSound | null = null;

  constructor() {
    super('menu');
  }

  create(): void {
    document.body.dataset.scene = 'menu';
    // bg_menu.png is rendered full-viewport behind the transparent canvas via CSS object-fit: cover
    // so there are never letterbox bars, while Phaser renders live glows, steam, and sakura on top.
    this.createLanternGlows();
    this.createRicePotSteam();
    this.createSakuraPetals();

    this.ui = new GameUI(
      {
        onSelectLevel: (idx) => {
          this.scene.start('game', { levelIndex: idx });
        },
        onRestart: () => {
          this.scene.start('game', { levelIndex: 0 });
        },
        onNextLevel: () => {
          this.scene.start('game', { levelIndex: 0 });
        },
        onGreenTea: async () => false,
        onPauseToggle: () => {},
        onMuteToggle: (isMuted) => {
          this.sound.mute = isMuted;
        },
        onAudioSettingsChange: (settings) => {
          this.audioSettings = settings;
          if (this.bgm) {
            this.tweens.add({
              targets: this.bgm,
              volume: settings.bgmMuted ? 0 : settings.bgmVolume,
              duration: 200,
            });
          }
        },
      },
      { showTopBar: false }
    );

    this.audioSettings = this.ui.getAudioSettings();
    this.ui.showMainMenu();
    this.ensureBgm();

    this.events.once('shutdown', () => {
      this.ui.destroy();
    });
  }

  private createLanternGlows(): void {
    const lanterns = [
      { x: 215, y: 175, scale: 1.15 },
      { x: 490, y: 170, scale: 1.05 },
      { x: 695, y: 205, scale: 0.95 },
      { x: 40, y: 985, scale: 1.25 },
    ];

    lanterns.forEach((lp, idx) => {
      const glow = this.add
        .image(lp.x, lp.y, 'lantern_glow')
        .setScale(lp.scale)
        .setAlpha(0.14)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(5);

      this.tweens.add({
        targets: glow,
        alpha: 0.24,
        scale: lp.scale * 1.06,
        duration: 2400,
        delay: idx * 650,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.InOut',
      });
    });
  }

  private createRicePotSteam(): void {
    // Rice pot on counter at ~71% width, ~44% height
    const potX = GAME_WIDTH * 0.71;
    const potY = GAME_HEIGHT * 0.44;
    this.add
      .particles(potX, potY, 'particle_dot', {
        x: { min: -18, max: 18 },
        speedY: { min: -34, max: -20 },
        speedX: { min: -8, max: 10 },
        scale: { start: 0.65, end: 1.6 },
        alpha: { start: 0.34, end: 0 },
        tint: 0xffffff,
        lifespan: 2400,
        frequency: 360,
      })
      .setDepth(6);
  }

  private createSakuraPetals(): void {
    this.add
      .particles(0, 0, 'sakura_petal', {
        x: { min: -100, max: GAME_WIDTH * 0.8 },
        y: -24,
        lifespan: 12000,
        speedY: { min: 36, max: 62 },
        speedX: { min: 32, max: 58 },
        scale: { start: 0.85, end: 0.45 },
        rotate: { min: 0, max: 360 },
        alpha: { start: 0.8, end: 0 },
        frequency: 1600,
        maxParticles: 7,
      })
      .setDepth(7);
  }

  private ensureBgm(): void {
    if (!this.cache.audio.exists('bgm_ambient')) return;
    const existing = this.sound.get('bgm_ambient');
    if (existing) {
      this.bgm = existing as typeof this.bgm;
      if (this.bgm?.isPlaying) return;
    } else {
      this.bgm = this.sound.add('bgm_ambient', { loop: true, volume: 0 }) as typeof this.bgm;
    }

    const startWithFade = () => {
      if (!this.bgm || this.bgm.isPlaying) return;
      this.bgm.play();
      const target = this.audioSettings.bgmMuted ? 0 : this.audioSettings.bgmVolume;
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
}
