import Phaser from 'phaser';

const CARD_W = 27;
const CARD_H = 38;

export class FlipDigitCard extends Phaser.GameObjects.Container {
  private bottomCard: Phaser.GameObjects.Container;
  private bottomText: Phaser.GameObjects.Text;
  private shadowRect: Phaser.GameObjects.Rectangle;
  private activeFlyer: Phaser.GameObjects.Container | null = null;
  private currentChar = '0';
  private isMutedZero = false;

  constructor(scene: Phaser.Scene, x: number, y: number, initialChar = '0', mutedZero = false) {
    super(scene, x, y);
    this.currentChar = initialChar;
    this.isMutedZero = mutedZero;

    // Bottom static card
    this.bottomCard = scene.add.container(0, 0);
    const bg = this.createCardGraphic(scene);
    this.bottomText = scene.add
      .text(0, 1, initialChar, {
        fontFamily: 'Neucha, cursive, system-ui, sans-serif',
        fontSize: '27px',
        fontStyle: 'bold',
        color: '#3a1f0d',
      })
      .setOrigin(0.5)
      .setAlpha(mutedZero ? 0.35 : 1);

    this.shadowRect = scene.add
      .rectangle(0, 0, CARD_W - 2, CARD_H - 2, 0x2b1408, 0)
      .setOrigin(0.5);

    this.bottomCard.add([bg, this.bottomText, this.shadowRect]);

    // Decorative hinge ring at top center
    const hinge = scene.add.graphics();
    hinge.fillStyle(0x8d5b34, 1).fillCircle(0, -CARD_H / 2, 3.5);
    hinge.lineStyle(1.5, 0x3a1f0d, 1).strokeCircle(0, -CARD_H / 2, 3.5);

    this.add([this.bottomCard, hinge]);
  }

  private createCardGraphic(scene: Phaser.Scene): Phaser.GameObjects.Graphics {
    const g = scene.add.graphics();
    const hw = CARD_W / 2;
    const hh = CARD_H / 2;
    g.fillStyle(0xf5e2b8, 1).fillRoundedRect(-hw, -hh, CARD_W, CARD_H, 5);
    // Soft inner shadow at bottom
    g.fillStyle(0x3a1f0d, 0.14).fillRoundedRect(-hw + 1, hh - 7, CARD_W - 2, 6, { bl: 4, br: 4, tl: 0, tr: 0 });
    g.lineStyle(1.8, 0x3a1f0d, 1).strokeRoundedRect(-hw, -hh, CARD_W, CARD_H, 5);
    return g;
  }

  public setDigit(newChar: string, mutedZero: boolean, delayMs = 0): boolean {
    if (newChar === this.currentChar && mutedZero === this.isMutedZero) {
      return false;
    }

    const oldChar = this.currentChar;
    const oldMuted = this.isMutedZero;
    this.currentChar = newChar;
    this.isMutedZero = mutedZero;

    // Immediately clean up any in-flight flip to prevent stacking
    this.clearActiveFlip();

    // Update bottom card immediately
    this.bottomText.setText(newChar).setAlpha(mutedZero ? 0.35 : 1);
    this.shadowRect.setAlpha(0.35);
    this.scene.tweens.add({
      targets: this.shadowRect,
      alpha: 0,
      duration: 180,
      delay: delayMs,
    });

    // Create flying old card anchored at top hinge (y = -CARD_H / 2)
    const flyer = this.scene.add.container(0, -CARD_H / 2);
    const flyBg = this.scene.add.graphics();
    const hw = CARD_W / 2;
    flyBg.fillStyle(0xf5e2b8, 1).fillRoundedRect(-hw, 0, CARD_W, CARD_H, 5);
    flyBg.fillStyle(0x3a1f0d, 0.14).fillRoundedRect(-hw + 1, CARD_H - 7, CARD_W - 2, 6, { bl: 4, br: 4, tl: 0, tr: 0 });
    flyBg.lineStyle(1.8, 0x3a1f0d, 1).strokeRoundedRect(-hw, 0, CARD_W, CARD_H, 5);

    const flyText = this.scene.add
      .text(0, CARD_H / 2 + 1, oldChar, {
        fontFamily: 'Neucha, cursive, system-ui, sans-serif',
        fontSize: '27px',
        fontStyle: 'bold',
        color: '#3a1f0d',
      })
      .setOrigin(0.5)
      .setAlpha(oldMuted ? 0.35 : 1);

    flyer.add([flyBg, flyText]);
    this.addAt(flyer, 1); // Above bottomCard, below hinge ring
    this.activeFlyer = flyer;

    // Phase 1: lift up to hinge (120ms, Cubic.In) -> Phase 2: flip back & fade (90ms, Cubic.Out)
    this.scene.tweens.add({
      targets: flyer,
      scaleY: 0,
      duration: 120,
      delay: delayMs,
      ease: 'Cubic.In',
      onComplete: () => {
        if (this.activeFlyer !== flyer) return;
        this.scene.tweens.add({
          targets: flyer,
          scaleY: -0.35,
          alpha: 0,
          duration: 90,
          ease: 'Cubic.Out',
          onComplete: () => {
            if (this.activeFlyer === flyer) {
              flyer.destroy();
              this.activeFlyer = null;
            }
          },
        });
      },
    });

    // Subtle bottom card spring settle (1.04 -> 1.0 over 80ms)
    this.bottomCard.setScale(1.04);
    this.scene.tweens.add({
      targets: this.bottomCard,
      scaleX: 1,
      scaleY: 1,
      duration: 80,
      delay: delayMs + 100,
    });

    return true;
  }

  private clearActiveFlip(): void {
    this.scene.tweens.killTweensOf(this.shadowRect);
    this.scene.tweens.killTweensOf(this.bottomCard);
    this.bottomCard.setScale(1);
    if (this.activeFlyer) {
      this.scene.tweens.killTweensOf(this.activeFlyer);
      this.activeFlyer.destroy();
      this.activeFlyer = null;
    }
  }
}

export class FlipCounter extends Phaser.GameObjects.Container {
  private cards: FlipDigitCard[] = [];
  private digitsCount: number;
  private muteLeadingZeros: boolean;
  private lastValue = -1;
  private onFlip?: () => void;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    digitsCount: number,
    initialValue: number,
    muteLeadingZeros: boolean,
    onFlip?: () => void
  ) {
    super(scene, x, y);
    this.digitsCount = digitsCount;
    this.muteLeadingZeros = muteLeadingZeros;
    this.onFlip = onFlip;

    const spacing = CARD_W + 5;
    const startX = -((digitsCount - 1) * spacing) / 2;
    const str = this.formatValue(initialValue);
    const firstNonZero = this.findFirstNonZero(str);

    for (let i = 0; i < digitsCount; i++) {
      const muted = muteLeadingZeros && i < firstNonZero;
      const card = new FlipDigitCard(scene, startX + i * spacing, 0, str[i], muted);
      this.cards.push(card);
      this.add(card);
    }
    this.lastValue = initialValue;
  }

  private formatValue(val: number): string {
    const clamped = Math.max(0, Math.floor(val));
    return String(clamped).padStart(this.digitsCount, '0').slice(-this.digitsCount);
  }

  private findFirstNonZero(str: string): number {
    for (let i = 0; i < str.length - 1; i++) {
      if (str[i] !== '0') return i;
    }
    return str.length - 1;
  }

  public setValue(val: number): void {
    const clamped = Math.max(0, Math.floor(val));
    if (clamped === this.lastValue) return;
    this.lastValue = clamped;

    const str = this.formatValue(clamped);
    const firstNonZero = this.findFirstNonZero(str);
    let anyFlipped = false;
    let staggerIdx = 0;

    // Stagger 35ms from right to left for changed digits
    for (let i = this.digitsCount - 1; i >= 0; i--) {
      const muted = this.muteLeadingZeros && i < firstNonZero;
      const flipped = this.cards[i].setDigit(str[i], muted, staggerIdx * 35);
      if (flipped) {
        anyFlipped = true;
        staggerIdx++;
      }
    }

    if (anyFlipped && this.onFlip) {
      this.onFlip();
    }
  }
}
