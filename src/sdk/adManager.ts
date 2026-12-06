export interface AdAudioPauseHooks {
  onPause: () => void;
  onResume: () => void;
  onMute: () => void;
  onUnmute: () => void;
}

interface PikabuSDKInstance {
  gameStarted?: () => void;
  ads?: {
    fullscreen?: {
      canShow: () => Promise<boolean>;
      show: () => Promise<{ rendered: boolean }>;
    };
    rewarded?: {
      canShow: () => Promise<boolean>;
      show: () => Promise<{ rendered: boolean; reward?: boolean }>;
    };
  };
}

interface PikabuSDKGlobal {
  init: () => Promise<PikabuSDKInstance>;
}

interface GamePushGlobal {
  ads?: {
    isRewardedAvailable?: boolean;
    isFullscreenAvailable?: boolean;
    showRewarded?: (opts: {
      onRewarded?: () => void;
      onClose?: (success?: boolean) => void;
      onError?: (err: unknown) => void;
    }) => void;
    showFullscreen?: (opts: {
      onOpen?: () => void;
      onClose?: (success?: boolean) => void;
      onError?: (err: unknown) => void;
    }) => void;
  };
}

interface YandexSDKLike {
  adv?: {
    showRewardedVideo?: (opts: {
      callbacks: {
        onRewarded?: () => void;
        onClose?: () => void;
        onError?: (err: unknown) => void;
      };
    }) => void;
    showFullscreenAdv?: (opts: {
      callbacks: {
        onClose?: (wasShown?: boolean) => void;
        onError?: (err: unknown) => void;
      };
    }) => void;
  };
}

const INTERSTITIAL_COOLDOWN_MS = 120_000; // 2 minutes
let lastInterstitialAt = 0;
let pkbInstance: PikabuSDKInstance | null = null;
let pkbInitPromise: Promise<PikabuSDKInstance | null> | null = null;

let activeHooks: AdAudioPauseHooks = {
  onPause: () => {},
  onResume: () => {},
  onMute: () => {},
  onUnmute: () => {},
};

export function registerAdHooks(hooks: AdAudioPauseHooks): void {
  activeHooks = hooks;
}

function getWindowAny(): {
  PkbSDK?: PikabuSDKGlobal;
  gp?: GamePushGlobal;
  ysdk?: YandexSDKLike;
} {
  return window as unknown as {
    PkbSDK?: PikabuSDKGlobal;
    gp?: GamePushGlobal;
    ysdk?: YandexSDKLike;
  };
}

/**
 * Initializes Pikabu Games SDK if present and signals gameStarted().
 * Safe no-op on GitHub Pages, local dev, or when blocked by AdBlock.
 */
export async function initPlatformRuntime(): Promise<void> {
  if (pkbInstance) return;
  if (!pkbInitPromise) {
    pkbInitPromise = (async () => {
      try {
        const sdkGlobal = getWindowAny().PkbSDK;
        if (!sdkGlobal?.init) return null;
        const inst = await sdkGlobal.init();
        inst.gameStarted?.();
        pkbInstance = inst;
        return inst;
      } catch {
        return null;
      }
    })();
  }
  await pkbInitPromise;
}

function isTestAdsMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('testAds') === '1';
  } catch {
    return false;
  }
}

function beginAdSession(): void {
  activeHooks.onPause();
  activeHooks.onMute();
}

function endAdSession(): void {
  activeHooks.onUnmute();
  activeHooks.onResume();
}

function showTestAdModal(
  kind: 'rewarded' | 'interstitial',
  onFinish: (rewarded: boolean) => void
): void {
  const backdrop = document.createElement('div');
  Object.assign(backdrop.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '9999',
    background: 'rgba(18, 10, 5, 0.82)',
    backdropFilter: 'blur(4px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
  });

  let secondsLeft = 3;
  const title =
    kind === 'rewarded' ? 'Тестовая реклама (2-й шанс)' : 'Тестовая межстраничная реклама';

  backdrop.innerHTML = `
    <div style="width:min(420px,92vw);background:#faf3e3;border:4px solid #5c341e;border-radius:18px;padding:22px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.65);font-family:'Nunito',sans-serif;color:#4a2511;">
      <div style="font-family:'Rubik',sans-serif;font-weight:700;font-size:20px;margin-bottom:8px;">${title}</div>
      <div id="kz-test-ad-timer" style="font-size:15px;font-weight:700;color:#9b2226;margin-bottom:16px;">Тестовая реклама (${secondsLeft} сек)</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${
          kind === 'rewarded'
            ? '<button id="kz-ad-reward" type="button" style="padding:10px 14px;border:none;border-radius:10px;background:#2a9d8f;color:#fff;font-family:\'Rubik\',sans-serif;font-weight:700;cursor:pointer;font-size:15px;">Завершить и получить награду</button>'
            : ''
        }
        <button id="kz-ad-skip" type="button" style="padding:9px 14px;border:2px solid #5c341e;border-radius:10px;background:#edd7b2;color:#4a2511;font-family:'Rubik',sans-serif;font-weight:700;cursor:pointer;font-size:14px;">
          ${kind === 'rewarded' ? 'Закрыть досрочно (без награды)' : 'Закрыть'}
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const timerEl = backdrop.querySelector('#kz-test-ad-timer');
  const interval = window.setInterval(() => {
    secondsLeft = Math.max(0, secondsLeft - 1);
    if (timerEl) {
      timerEl.textContent =
        secondsLeft > 0 ? `Тестовая реклама (${secondsLeft} сек)` : 'Реклама завершена!';
    }
    if (secondsLeft === 0) {
      window.clearInterval(interval);
    }
  }, 1000);

  const cleanup = (rewarded: boolean) => {
    window.clearInterval(interval);
    backdrop.remove();
    onFinish(rewarded);
  };

  backdrop.querySelector('#kz-ad-reward')?.addEventListener('click', () => cleanup(true));
  backdrop.querySelector('#kz-ad-skip')?.addEventListener('click', () => cleanup(false));
}

/**
 * Shows a rewarded video ad (PkbSDK -> GamePush -> Yandex -> ?testAds=1 -> standalone fallback).
 */
export async function showRewardedAd(
  onReward: () => void,
  onClose?: () => void
): Promise<boolean> {
  if (isTestAdsMode()) {
    beginAdSession();
    return new Promise((resolve) => {
      showTestAdModal('rewarded', (rewarded) => {
        if (rewarded) onReward();
        endAdSession();
        onClose?.();
        resolve(rewarded);
      });
    });
  }

  await initPlatformRuntime();

  // 1. Native Pikabu Games SDK (PkbSDK)
  if (pkbInstance?.ads?.rewarded) {
    try {
      const canShow = await pkbInstance.ads.rewarded.canShow();
      if (canShow) {
        beginAdSession();
        const result = await pkbInstance.ads.rewarded.show();
        const rewarded = Boolean(result?.reward);
        if (rewarded) onReward();
        endAdSession();
        onClose?.();
        return rewarded;
      }
    } catch {
      endAdSession();
    }
  }

  // 2. GamePush SDK (gp.ads — commonly used for Pikabu Games)
  const { gp, ysdk } = getWindowAny();
  if (gp?.ads?.showRewarded && gp.ads.isRewardedAvailable !== false) {
    beginAdSession();
    return new Promise((resolve) => {
      let rewarded = false;
      gp.ads!.showRewarded!({
        onRewarded: () => {
          rewarded = true;
          onReward();
        },
        onClose: () => {
          endAdSession();
          onClose?.();
          resolve(rewarded);
        },
        onError: () => {
          endAdSession();
          onClose?.();
          resolve(false);
        },
      });
    });
  }

  // 3. Yandex Games SDK
  if (ysdk?.adv?.showRewardedVideo) {
    beginAdSession();
    return new Promise((resolve) => {
      let rewarded = false;
      ysdk.adv!.showRewardedVideo!({
        callbacks: {
          onRewarded: () => {
            rewarded = true;
            onReward();
          },
          onClose: () => {
            endAdSession();
            onClose?.();
            resolve(rewarded);
          },
          onError: () => {
            endAdSession();
            onClose?.();
            resolve(false);
          },
        },
      });
    });
  }

  // 4. Standalone hosting fallback (GitHub Pages / AdBlock / no SDK)
  beginAdSession();
  onReward();
  endAdSession();
  onClose?.();
  return true;
}

/**
 * Shows an interstitial ad between levels (rate-limited to at most once every 2 minutes).
 */
export async function showInterstitialAd(onClose?: () => void): Promise<void> {
  const now = Date.now();
  if (now - lastInterstitialAt < INTERSTITIAL_COOLDOWN_MS) {
    onClose?.();
    return;
  }

  if (isTestAdsMode()) {
    lastInterstitialAt = now;
    beginAdSession();
    return new Promise((resolve) => {
      showTestAdModal('interstitial', () => {
        endAdSession();
        onClose?.();
        resolve();
      });
    });
  }

  await initPlatformRuntime();

  // 1. Native Pikabu Games SDK (PkbSDK)
  if (pkbInstance?.ads?.fullscreen) {
    try {
      const canShow = await pkbInstance.ads.fullscreen.canShow();
      if (canShow) {
        lastInterstitialAt = now;
        beginAdSession();
        await pkbInstance.ads.fullscreen.show();
        endAdSession();
        onClose?.();
        return;
      }
    } catch {
      endAdSession();
    }
  }

  // 2. GamePush SDK (gp.ads)
  const { gp, ysdk } = getWindowAny();
  if (gp?.ads?.showFullscreen && gp.ads.isFullscreenAvailable !== false) {
    lastInterstitialAt = now;
    beginAdSession();
    return new Promise((resolve) => {
      gp.ads!.showFullscreen!({
        onClose: () => {
          endAdSession();
          onClose?.();
          resolve();
        },
        onError: () => {
          endAdSession();
          onClose?.();
          resolve();
        },
      });
    });
  }

  // 3. Yandex Games SDK
  if (ysdk?.adv?.showFullscreenAdv) {
    lastInterstitialAt = now;
    beginAdSession();
    return new Promise((resolve) => {
      ysdk.adv!.showFullscreenAdv!({
        callbacks: {
          onClose: () => {
            endAdSession();
            onClose?.();
            resolve();
          },
          onError: () => {
            endAdSession();
            onClose?.();
            resolve();
          },
        },
      });
    });
  }

  // 4. Standalone hosting fallback
  lastInterstitialAt = now;
  onClose?.();
}
