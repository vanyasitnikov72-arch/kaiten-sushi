import { CHAPTERS, LEVELS } from '../levels';
import { platformSDK } from '../sdk';

export interface SaveProgress {
  bestScores: Record<number, number>;
  unlockedLevel: number;
  lastLevelId?: number;
}

export interface AudioSettings {
  bgmVolume: number; // 0..1
  bgmMuted: boolean;
  sfxVolume: number; // 0..1
  sfxMuted: boolean;
  sumoVolume: number; // 0..1
  sumoMuted: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  bgmVolume: 0.28,
  bgmMuted: false,
  sfxVolume: 0.75,
  sfxMuted: false,
  sumoVolume: 0.8,
  sumoMuted: false,
};

export interface GameUICallbacks {
  onSelectLevel: (levelIndex: number) => void;
  onRestart: () => void;
  onNextLevel: () => void;
  onGreenTea: () => Promise<boolean>;
  onPauseToggle: (paused: boolean) => void;
  onMuteToggle: (muted: boolean) => void;
  onAudioSettingsChange: (settings: AudioSettings) => void;
}

export class GameUI {
  private root: HTMLDivElement;
  private modalEl: HTMLDivElement | null = null;
  private callbacks: GameUICallbacks;
  private muted = false;
  private paused = false;
  private activeTab: 'settings' | 'levels' = 'settings';
  private currentLevelIndex = 0;
  private isMainMenuOpen = false;
  private hasExplicitLevel = false;
  private progress: SaveProgress = { bestScores: {}, unlockedLevel: 1 };
  private audioSettings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };

  public onReturnToMenu?: () => void;

  constructor(callbacks: GameUICallbacks, options?: { showTopBar?: boolean }) {
    this.callbacks = callbacks;
    const existing = document.getElementById('ui-root') as HTMLDivElement | null;
    if (existing) existing.remove();

    this.root = document.createElement('div');
    this.root.id = 'ui-root';
    document.body.appendChild(this.root);

    if (options?.showTopBar !== false) {
      this.renderTopBar();
    }
    void this.loadSavedData();
  }

  private async loadSavedData(): Promise<void> {
    const saved = await platformSDK.load<SaveProgress>('progress');
    if (saved) {
      const explicitLast = this.hasExplicitLevel ? this.progress.lastLevelId : undefined;
      this.progress = {
        bestScores: saved.bestScores ?? {},
        unlockedLevel: saved.unlockedLevel ?? 1,
        lastLevelId: explicitLast ?? saved.lastLevelId ?? saved.unlockedLevel ?? 1,
      };
      if (explicitLast !== undefined) {
        void platformSDK.save('progress', this.progress);
      }
    }

    const savedAudio = await platformSDK.load<AudioSettings>('audio_settings');
    if (savedAudio) {
      this.audioSettings = { ...DEFAULT_AUDIO_SETTINGS, ...savedAudio };
      this.callbacks.onAudioSettingsChange(this.audioSettings);
    }

    // Refresh main menu (digits, "Начать смену (Ур. X)", and chapter) after async load
    if (this.isMainMenuOpen) {
      this.showMainMenu();
    }
  }

  public setCurrentLevel(levelId: number): void {
    const idx = LEVELS.findIndex((l) => l.id === levelId);
    if (idx >= 0) this.currentLevelIndex = idx;
    this.hasExplicitLevel = true;
    this.progress.lastLevelId = levelId;
    void platformSDK.save('progress', this.progress);
  }

  private renderScoreDigitsHtml(): string {
    const totalScore = Object.values(this.progress.bestScores).reduce((a, b) => a + b, 0);
    const str = String(totalScore).padStart(5, '0').slice(-5);
    const firstNonZero = str.search(/[1-9]/);
    return str
      .split('')
      .map((ch, i) => {
        const isMuted = firstNonZero === -1 ? i < 4 : i < firstNonZero;
        return `<span class="kz-menu-digit ${isMuted ? 'muted' : ''}">${ch}</span>`;
      })
      .join('');
  }

  public getAudioSettings(): AudioSettings {
    return this.audioSettings;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public async recordLevelWin(levelId: number, score: number): Promise<void> {
    const prev = this.progress.bestScores[levelId] ?? 0;
    if (score > prev) {
      this.progress.bestScores[levelId] = score;
    }
    if (levelId >= this.progress.unlockedLevel) {
      this.progress.unlockedLevel = Math.min(LEVELS.length, levelId + 1);
    }
    this.progress.lastLevelId = Math.min(LEVELS.length, levelId + 1);
    await platformSDK.save('progress', this.progress);
  }

  private saveAudio(): void {
    this.callbacks.onAudioSettingsChange({ ...this.audioSettings });
    void platformSDK.save('audio_settings', this.audioSettings);
  }

  private renderTopBar(): void {
    const bar = document.createElement('div');
    bar.className = 'kz-btn-bar';

    const muteBtn = document.createElement('button');
    muteBtn.className = 'kz-icon-btn';
    muteBtn.textContent = 'Звук';
    muteBtn.onclick = () => {
      this.muted = !this.muted;
      muteBtn.textContent = this.muted ? 'Без звука' : 'Звук';
      this.callbacks.onMuteToggle(this.muted);
    };

    const menuBtn = document.createElement('button');
    menuBtn.className = 'kz-icon-btn';
    menuBtn.textContent = 'Пауза';
    menuBtn.onclick = () => {
      if (this.modalEl) return;
      this.paused = true;
      this.callbacks.onPauseToggle(true);
      this.showPauseMenu();
    };

    bar.append(muteBtn, menuBtn);
    this.root.appendChild(bar);
  }

  public hideModal(): void {
    this.isMainMenuOpen = false;
    this.modalEl?.remove();
    this.modalEl = null;
    this.bgEl?.remove();
    this.bgEl = null;
    if (this.paused) {
      this.paused = false;
      this.callbacks.onPauseToggle(false);
    }
  }

  private bgEl: HTMLImageElement | null = null;

  public showMainMenu(): void {
    this.paused = true;
    this.callbacks.onPauseToggle(true);
    this.hideModalPreservePause();
    this.isMainMenuOpen = true;

    if (!this.bgEl) {
      const bg = document.createElement('img');
      bg.className = 'kz-menu-bg';
      bg.src = 'assets/sprites/bg_menu.png';
      bg.alt = '';
      this.root.appendChild(bg);
      this.bgEl = bg;
    }

    const overlay = document.createElement('div');
    overlay.className = 'kz-menu-overlay';

    const resumeLevelId = this.progress.lastLevelId ?? this.progress.unlockedLevel ?? 1;
    const foundIdx = LEVELS.findIndex((l) => l.id === resumeLevelId);
    const nextIdx = Math.min(
      LEVELS.length - 1,
      Math.max(0, foundIdx >= 0 ? foundIdx : this.progress.unlockedLevel - 1)
    );

    overlay.innerHTML = `
      <div class="kz-menu-col">
        <img class="kz-menu-logo" src="assets/sprites/logo_title.png" alt="Кайтэн-дзуси — Суши-бар" />
        <p class="kz-menu-sub">Собирай по 3 тарелки и не перекорми Кота-Сумоиста!</p>

        <div class="kz-menu-score-box">
          <span class="kz-menu-score-lbl">Всего очков</span>
          <div class="kz-menu-digits" id="kz-menu-digits">${this.renderScoreDigitsHtml()}</div>
        </div>

        <div class="kz-menu-actions">
          <button class="kz-btn kz-btn-play-breath" id="kz-play-now">Начать смену (Ур. ${LEVELS[nextIdx].id})</button>
          <div class="kz-actions-row kz-menu-triple-row">
            <button class="kz-btn kz-btn-secondary" id="kz-open-levels">Уровни</button>
            <button class="kz-btn kz-btn-secondary" id="kz-open-rules">Правила</button>
            <button class="kz-btn kz-btn-secondary" id="kz-open-settings">Настройки</button>
          </div>
        </div>
      </div>
    `;

    overlay.querySelector('#kz-play-now')?.addEventListener('click', () => {
      this.hideModal();
      this.callbacks.onSelectLevel(nextIdx);
    });
    overlay.querySelector('#kz-open-levels')?.addEventListener('click', () => {
      this.activeTab = 'levels';
      this.showPauseMenu(nextIdx, true);
    });
    overlay.querySelector('#kz-open-rules')?.addEventListener('click', () => {
      this.showRulesModal();
    });
    overlay.querySelector('#kz-open-settings')?.addEventListener('click', () => {
      this.activeTab = 'settings';
      this.showPauseMenu(nextIdx, true);
    });

    this.root.appendChild(overlay);
    this.modalEl = overlay;
  }

  public showRulesModal(): void {
    this.isMainMenuOpen = false;
    this.hideModalPreservePause();

    let rulesTab: 'basics' | 'mechanics' = 'basics';
    const backdrop = document.createElement('div');
    backdrop.className = 'kz-backdrop kz-end-backdrop';

    const renderRules = () => {
      const targetSvg = `<svg class="kz-rules-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`;
      const ctrlSvg = `<svg class="kz-rules-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="7" width="18" height="10" rx="5"/><path d="M7 12h4M9 10v4"/><circle cx="15.5" cy="11" r="1" fill="currentColor"/><circle cx="17.5" cy="13" r="1" fill="currentColor"/></svg>`;

      const basicsHtml = `
        <div class="kz-rules-body">
          <div class="kz-rules-box">
            <div class="kz-rules-h">${targetSvg}<span>Цель игры</span></div>
            <p class="kz-rules-p">Собирай по <strong>3+ одинаковых суши</strong> в ряд и не дай Коту-Сумоисту объесться.</p>
            <div class="kz-rules-h" style="margin-top:8px;">${ctrlSvg}<span>Управление</span></div>
            <p class="kz-rules-p"><strong>ПК:</strong> <kbd class="kz-kbd">ЛКМ</kbd> — бросить тарелку, <kbd class="kz-kbd">ПКМ</kbd> или <kbd class="kz-kbd">Пробел</kbd> — сменить.</p>
            <p class="kz-rules-p"><strong>Тач:</strong> нажатие на стол — бросок, на Кота-повара — смена.</p>
          </div>
          <div class="kz-rules-h" style="margin:6px 0 6px;">Бонусные тарелки</div>
          <div class="kz-rules-list">
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/special_wasabi.png" alt="Васаби" /></div>
              <div><strong>Васаби:</strong> взрывает до 5 соседних тарелок.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/special_soy.png" alt="Соевый соус" /></div>
              <div><strong>Соевый соус:</strong> замедляет конвейер на 5 секунд.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/special_ginger.png" alt="Имбирь" /></div>
              <div><strong>Имбирь:</strong> откатывает всю ленту назад.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/special_chopsticks.png" alt="Палочки" /></div>
              <div><strong>Золотые палочки:</strong> включает точный лазер-прицел.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/props/prop_tea.png" alt="Зелёный чай" /></div>
              <div><strong>Зелёный чай:</strong> 2-й шанс при проигрыше (1 раз за уровень).</div>
            </div>
          </div>
        </div>
      `;

      const mechanicsHtml = `
        <div class="kz-rules-body">
          <div class="kz-rules-list">
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/ui_icon_bridge.png" alt="Мостики" /></div>
              <div><strong>Японские мостики:</strong> тарелки под мостом неуязвимы — лови их на открытых участках или сверху.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/mech_wall.png" alt="Ширма" /></div>
              <div><strong>Бамбуковая ширма:</strong> блокирует прямой выстрел — ищи окна или используй рикошет.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/mech_tunnel.png" alt="Туннель" /></div>
              <div><strong>Туннель-навес:</strong> полностью прячет тарелки на ленте — под крышей попасть нельзя.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/mech_bumper.png" alt="Бортик" /></div>
              <div><strong>Бортик-рикошет:</strong> отражает летящие тарелки, позволяя обходить преграды.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/mech_bell.png" alt="Колокольчик" /></div>
              <div><strong>Золотой колокольчик:</strong> попадание даёт <strong>+250</strong> очков и замедляет ленту на 4 сек.</div>
            </div>
            <div class="kz-rules-row">
              <div class="kz-rules-slot"><img src="assets/sprites/ui_icon_cloche.png" alt="Клош" /></div>
              <div><strong>Тарелки под крышкой (Глава 5):</strong> первый выстрел сбивает клош и открывает цвет суши.</div>
            </div>
          </div>
        </div>
      `;

      backdrop.innerHTML = `
        <div class="kz-card kz-end-card kz-rules-card">
          <div class="kz-ribbon">Гайд по игре</div>
          <div class="kz-title" style="font-size:28px;margin-bottom:6px;">Правила суши-бара</div>
          <div class="kz-tabs" style="margin:6px 0 12px;">
            <button class="kz-tab ${rulesTab === 'basics' ? 'active' : ''}" id="kz-rules-basics">Основы и бонусы</button>
            <button class="kz-tab ${rulesTab === 'mechanics' ? 'active' : ''}" id="kz-rules-mechanics">Механики стола</button>
          </div>
          ${rulesTab === 'basics' ? basicsHtml : mechanicsHtml}
          <div class="kz-actions" style="margin-top:14px;">
            <button class="kz-btn kz-btn-primary" id="kz-rules-close">Закрыть</button>
          </div>
        </div>
      `;

      backdrop.querySelector('#kz-rules-basics')?.addEventListener('click', () => {
        rulesTab = 'basics';
        renderRules();
      });
      backdrop.querySelector('#kz-rules-mechanics')?.addEventListener('click', () => {
        rulesTab = 'mechanics';
        renderRules();
      });
      backdrop.querySelector('#kz-rules-close')?.addEventListener('click', () => {
        this.showMainMenu();
      });
    };

    renderRules();
    this.root.appendChild(backdrop);
    this.modalEl = backdrop;
  }

  public showPauseMenu(currentLevelIndex = this.currentLevelIndex, fromMainMenu = false): void {
    this.isMainMenuOpen = false;
    this.hideModalPreservePause();
    const backdrop = document.createElement('div');
    backdrop.className = 'kz-backdrop';

    const activeLvlId = LEVELS[currentLevelIndex]?.id ?? 1;
    let selectedChapterId =
      CHAPTERS.find((c) => activeLvlId >= c.startLevel && activeLvlId <= c.endLevel)?.id ?? 1;

    const renderContent = () => {
      const ch = CHAPTERS.find((c) => c.id === selectedChapterId) ?? CHAPTERS[0];
      const chapterPills = CHAPTERS.map(
        (c) =>
          `<button class="kz-ch-pill ${c.id === selectedChapterId ? 'active' : ''}" data-ch="${c.id}">${c.id}</button>`
      ).join('');

      const chapterLevels = LEVELS.map((lvl, idx) => ({ lvl, idx })).filter(
        ({ lvl }) => lvl.id >= ch.startLevel && lvl.id <= ch.endLevel
      );

      const isAdmin = new URLSearchParams(window.location.search).get('admin') === '1';
      const finalId = LEVELS[LEVELS.length - 1]?.id;
      const levelBtns = chapterLevels
        .map(({ lvl, idx }) => {
          const best = this.progress.bestScores[lvl.id];
          const isLocked = !isAdmin && lvl.id > this.progress.unlockedLevel;
          const activeClass = idx === currentLevelIndex ? 'active' : '';
          const finalClass = lvl.id === finalId ? 'final' : '';
          const lockedClass = isLocked ? 'locked' : '';
          const label = isLocked
            ? '🔒'
            : best
              ? `${best}★`
              : lvl.id === finalId
                ? 'Финал'
                : lvl.name.split(' ')[0];
          return `
          <button class="kz-lvl-btn ${activeClass} ${finalClass} ${lockedClass}" data-idx="${idx}" ${isLocked ? 'disabled' : ''}>
            <span class="kz-lvl-num">${lvl.id === finalId ? `👑 ${lvl.id}` : lvl.id}</span>
            <span class="kz-lvl-best">${label}</span>
          </button>
        `;
        })
        .join('');

      const audioRow = (
        id: string,
        title: string,
        vol: number,
        maxVol: number,
        isMuted: boolean
      ) => {
        const pct = Math.round((vol / maxVol) * 100);
        return `
          <div class="kz-audio-row">
            <div class="kz-audio-head">
              <span>${title}</span>
              <span id="kz-pct-${id}">${isMuted ? 'ВЫКЛ' : `${pct}%`}</span>
            </div>
            <div class="kz-audio-controls">
              <input class="kz-slider" id="kz-sl-${id}" type="range" min="0" max="100" value="${pct}" />
              <button class="kz-mute-pill ${isMuted ? 'muted' : ''}" id="kz-mt-${id}">
                ${isMuted ? 'ВЫКЛ' : 'ВКЛ'}
              </button>
            </div>
          </div>
        `;
      };

      const settingsHtml = `
        <div class="kz-audio-list">
          ${audioRow('bgm', 'Музыка (Фон суши-бара)', this.audioSettings.bgmVolume, 0.6, this.audioSettings.bgmMuted)}
          ${audioRow('sfx', 'Эффекты (Броски, комбо, бонусы)', this.audioSettings.sfxVolume, 1.0, this.audioSettings.sfxMuted)}
          ${audioRow('sumo', 'Кот-Сумоист (Хрум, тайко, чат)', this.audioSettings.sumoVolume, 1.0, this.audioSettings.sumoMuted)}
        </div>
      `;

      const levelsHtml = `
        <div class="kz-chapter-bar" style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span style="font-weight:700;font-size:14px;color:#3a1f0d;">Глава ${ch.id}: ${ch.title}</span>
            <div style="display:flex;gap:4px;">${chapterPills}</div>
          </div>
          <div style="font-size:12px;color:#6f472b;">${ch.subtitle}</div>
        </div>
        <div class="kz-level-grid">${levelBtns}</div>
      `;

      backdrop.innerHTML = `
        <div class="kz-card">
          <div class="kz-ribbon">Кайтэн-дзуси</div>
          <div class="kz-title">Пауза и настройки</div>
          <div class="kz-tabs">
            <button class="kz-tab ${this.activeTab === 'settings' ? 'active' : ''}" id="kz-tab-settings">Настройки</button>
            <button class="kz-tab ${this.activeTab === 'levels' ? 'active' : ''}" id="kz-tab-levels">Уровни</button>
          </div>
          ${this.activeTab === 'settings' ? settingsHtml : levelsHtml}
          <div class="kz-actions">
            ${
              fromMainMenu
                ? '<button class="kz-btn kz-btn-primary" id="kz-back-menu">Назад в меню</button>'
                : `<button class="kz-btn kz-btn-primary" id="kz-resume">Продолжить смену</button>
                   <div class="kz-actions-row">
                     <button class="kz-btn kz-btn-secondary" id="kz-restart">Заново</button>
                     <button class="kz-btn kz-btn-secondary" id="kz-to-menu">Главное меню</button>
                   </div>`
            }
          </div>
        </div>
      `;

      backdrop.querySelector('#kz-tab-settings')?.addEventListener('click', () => {
        this.activeTab = 'settings';
        renderContent();
      });
      backdrop.querySelector('#kz-tab-levels')?.addEventListener('click', () => {
        this.activeTab = 'levels';
        renderContent();
      });
      backdrop.querySelectorAll<HTMLButtonElement>('.kz-ch-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedChapterId = Number(btn.dataset.ch) || 1;
          renderContent();
        });
      });
      backdrop.querySelector('#kz-back-menu')?.addEventListener('click', () => {
        this.showMainMenu();
      });

      const bindChannel = (
        id: string,
        maxVol: number,
        getVol: () => number,
        setVol: (v: number) => void,
        getMute: () => boolean,
        setMute: (m: boolean) => void
      ) => {
        const slider = backdrop.querySelector(`#kz-sl-${id}`) as HTMLInputElement | null;
        const muteBtn = backdrop.querySelector(`#kz-mt-${id}`) as HTMLButtonElement | null;
        const pctEl = backdrop.querySelector(`#kz-pct-${id}`);

        slider?.addEventListener('input', () => {
          const pct = Number(slider.value);
          setVol((pct / 100) * maxVol);
          if (pct > 0 && getMute()) {
            setMute(false);
            if (muteBtn) {
              muteBtn.textContent = 'ВКЛ';
              muteBtn.classList.remove('muted');
            }
          }
          if (pctEl) pctEl.textContent = getMute() ? 'ВЫКЛ' : `${pct}%`;
          this.saveAudio();
        });

        muteBtn?.addEventListener('click', () => {
          const next = !getMute();
          setMute(next);
          muteBtn.textContent = next ? 'ВЫКЛ' : 'ВКЛ';
          muteBtn.classList.toggle('muted', next);
          if (pctEl) pctEl.textContent = next ? 'ВЫКЛ' : `${Math.round((getVol() / maxVol) * 100)}%`;
          this.saveAudio();
        });
      };

      if (this.activeTab === 'settings') {
        bindChannel(
          'bgm',
          0.6,
          () => this.audioSettings.bgmVolume,
          (v) => (this.audioSettings.bgmVolume = v),
          () => this.audioSettings.bgmMuted,
          (m) => (this.audioSettings.bgmMuted = m)
        );
        bindChannel(
          'sfx',
          1.0,
          () => this.audioSettings.sfxVolume,
          (v) => (this.audioSettings.sfxVolume = v),
          () => this.audioSettings.sfxMuted,
          (m) => (this.audioSettings.sfxMuted = m)
        );
        bindChannel(
          'sumo',
          1.0,
          () => this.audioSettings.sumoVolume,
          (v) => (this.audioSettings.sumoVolume = v),
          () => this.audioSettings.sumoMuted,
          (m) => (this.audioSettings.sumoMuted = m)
        );
      } else {
        backdrop.querySelectorAll('.kz-lvl-btn:not(.locked)').forEach((btn) => {
          btn.addEventListener('click', () => {
            if ((btn as HTMLButtonElement).disabled) return;
            const idx = Number((btn as HTMLElement).dataset.idx);
            this.hideModal();
            this.callbacks.onSelectLevel(idx);
          });
        });
      }

      backdrop.querySelector('#kz-resume')?.addEventListener('click', () => this.hideModal());
      backdrop.querySelector('#kz-restart')?.addEventListener('click', () => {
        this.hideModal();
        this.callbacks.onRestart();
      });
      backdrop.querySelector('#kz-to-menu')?.addEventListener('click', () => {
        if (this.onReturnToMenu) {
          this.hideModal();
          this.onReturnToMenu();
        } else {
          this.showMainMenu();
        }
      });
    };

    renderContent();
    this.root.appendChild(backdrop);
    this.modalEl = backdrop;
  }

  public showWinModal(levelId: number, score: number, maxCombo: number, hasNext: boolean): void {
    this.hideModalPreservePause();
    const prevBest = this.progress.bestScores[levelId] ?? 0;
    const isNewRecord = score > prevBest;
    void this.recordLevelWin(levelId, score);

    const isFinal = !hasNext;
    const levelName = LEVELS.find((l) => l.id === levelId)?.name ?? `Уровень ${levelId}`;
    const stars = score >= 4500 ? 3 : score >= 2000 ? 2 : 1;

    const starsHtml = [1, 2, 3]
      .map((idx) => {
        const earned = idx <= stars;
        const delay = (idx - 1) * 180;
        return `<span class="kz-star ${earned ? 'earned' : ''}" style="${earned ? `animation-delay:${delay}ms;` : ''}">${earned ? '★' : '☆'}</span>`;
      })
      .join('');

    const sakuraHtml = isFinal
      ? `<div class="kz-sakura-layer">${Array.from({ length: 14 }, (_, i) => {
          const left = (i * 7.3 + 3) % 98;
          const dur = 4.2 + (i % 4) * 0.9;
          const delay = (i % 5) * 0.65;
          return `<span class="kz-petal" style="left:${left}%;animation-duration:${dur}s;animation-delay:${delay}s;"></span>`;
        }).join('')}</div>`
      : '';

    const backdrop = document.createElement('div');
    backdrop.className = 'kz-backdrop kz-end-backdrop';
    backdrop.innerHTML = `
      ${sakuraHtml}
      <div class="kz-card kz-end-card">
        <div class="kz-ribbon ${isFinal ? 'gold' : ''}">${isFinal ? 'Гранд-финал пройден!' : `Уровень ${levelId} пройден`}</div>
        <div class="kz-cat-stage">
          <div class="kz-cat-glow"></div>
          <img class="kz-cat-img kz-cat-victory" src="assets/sprites/ui_cat_victory.png" alt="Победа" />
        </div>
        <div class="kz-stars-row">${starsHtml}</div>
        <div class="kz-title">${isFinal ? 'Великий мастер Кайтэн-дзуси!' : 'Смена закрыта!'}</div>
        <div class="kz-level-chip">Ур. ${levelId}: ${levelName}</div>
        <div class="kz-subtitle">${
          isFinal
            ? 'Поздравляем с прохождением всех 25 уровней! Вы покорили все залы суши-бара.'
            : 'Гости в восторге, а кот-сумоист ушёл довольным!'
        }</div>
        <div class="kz-parchment-stats">
          <div class="kz-stat-box">
            <div class="kz-stat-label">Очки${isNewRecord ? '<span class="kz-record-badge">Новый рекорд!</span>' : ''}</div>
            <div class="kz-stat-val" id="kz-win-score">0</div>
          </div>
          <div class="kz-stat-box">
            <div class="kz-stat-label">Макс. комбо</div>
            <div class="kz-stat-val">x${maxCombo}</div>
          </div>
        </div>
        <div class="kz-actions">
          ${
            hasNext
              ? `<button class="kz-btn kz-btn-primary" id="kz-next">Следующий уровень</button>
                 <div class="kz-actions-row">
                   <button class="kz-btn kz-btn-secondary" id="kz-replay">Переиграть</button>
                   <button class="kz-btn kz-btn-secondary" id="kz-win-levels">Уровни</button>
                 </div>`
              : `<button class="kz-btn kz-btn-primary" id="kz-replay">Переиграть</button>
                 <button class="kz-btn kz-btn-secondary" id="kz-win-menu">В меню</button>`
          }
        </div>
      </div>
    `;

    // Smooth score count-up animation from 0 to score
    const scoreEl = backdrop.querySelector('#kz-win-score');
    if (scoreEl && score > 0) {
      const startTs = performance.now();
      const duration = 650;
      const tickScore = (now: number) => {
        if (!backdrop.isConnected) return;
        const t = Math.min(1, (now - startTs) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        scoreEl.textContent = String(Math.round(score * eased));
        if (t < 1) requestAnimationFrame(tickScore);
      };
      requestAnimationFrame(tickScore);
    }

    backdrop.querySelector('#kz-next')?.addEventListener('click', () => {
      this.hideModal();
      this.callbacks.onNextLevel();
    });
    backdrop.querySelector('#kz-replay')?.addEventListener('click', () => {
      this.hideModal();
      this.callbacks.onRestart();
    });
    backdrop.querySelector('#kz-win-levels')?.addEventListener('click', () => {
      this.activeTab = 'levels';
      this.hideModalPreservePause();
      const curIdx = Math.max(0, LEVELS.findIndex((l) => l.id === levelId));
      this.showPauseMenu(curIdx, false);
    });
    backdrop.querySelector('#kz-win-menu')?.addEventListener('click', () => {
      this.hideModal();
      this.showMainMenu();
    });

    this.root.appendChild(backdrop);
    this.modalEl = backdrop;
  }

  public showLoseModal(
    score: number,
    eaten: number,
    maxEaten: number,
    canUseTea: boolean,
    progressPct = 0
  ): void {
    this.hideModalPreservePause();
    const backdrop = document.createElement('div');
    backdrop.className = 'kz-backdrop kz-end-backdrop';
    backdrop.innerHTML = `
      <div class="kz-card kz-end-card">
        <div class="kz-ribbon">Буфер переполнен (${eaten}/${maxEaten})</div>
        <div class="kz-cat-stage">
          <img class="kz-cat-img kz-cat-defeat" src="assets/sprites/ui_cat_defeat.png" alt="Поражение" />
        </div>
        <div class="kz-title">Сумоист объелся!</div>
        <div class="kz-subtitle">Тарелки доехали до конца ленты. Попробуем ещё раз?</div>
        <div class="kz-parchment-stats">
          <div class="kz-stat-box">
            <div class="kz-stat-label">Очки</div>
            <div class="kz-stat-val">${score}</div>
          </div>
          <div class="kz-stat-box">
            <div class="kz-stat-label">Прогресс</div>
            <div class="kz-stat-val">${progressPct}%</div>
          </div>
        </div>
        <div class="kz-actions">
          ${
            canUseTea
              ? '<button class="kz-btn kz-btn-tea" id="kz-tea">🍵 Второй шанс (Зелёный чай)</button>'
              : ''
          }
          <button class="kz-btn kz-btn-primary" id="kz-retry">Попробовать снова</button>
          <button class="kz-btn kz-btn-secondary" id="kz-lose-menu">В меню</button>
        </div>
      </div>
    `;

    const teaBtn = backdrop.querySelector('#kz-tea') as HTMLButtonElement | null;
    teaBtn?.addEventListener('click', async () => {
      teaBtn.disabled = true;
      teaBtn.textContent = 'Завариваем чай...';
      const ok = await this.callbacks.onGreenTea();
      if (ok) {
        this.hideModal();
      } else {
        teaBtn.disabled = false;
        teaBtn.textContent = '🍵 Второй шанс (Зелёный чай)';
      }
    });

    backdrop.querySelector('#kz-retry')?.addEventListener('click', () => {
      this.hideModal();
      this.callbacks.onRestart();
    });
    backdrop.querySelector('#kz-lose-menu')?.addEventListener('click', () => {
      this.hideModal();
      this.showMainMenu();
    });

    this.root.appendChild(backdrop);
    this.modalEl = backdrop;
  }

  private hideModalPreservePause(): void {
    this.modalEl?.remove();
    this.modalEl = null;
  }

  public destroy(): void {
    this.bgEl?.remove();
    this.bgEl = null;
    this.root.remove();
  }
}
