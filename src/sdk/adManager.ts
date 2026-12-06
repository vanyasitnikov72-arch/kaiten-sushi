export interface AdAudioPauseHooks {
  onPause: () => void;
  onResume: () => void;
  onMute: () => void;
  onUnmute: () => void;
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

let activeHooks: AdAudioPauseHooks = {
  onPause: () => {},
  onResume: () => {},
  onMute: () => {},
  onUnmute: () => {},
};

export function registerAdHooks(hooks: AdAudioPauseHooks): void {
  activeHooks = hooks;
}

function getYandexSDK(): YandexSDKLike | null {
  const w = window as unknown as { ysdk?: YandexSDKLike };
  return w.ysdk ?? null;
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
 * Shows a rewarded video ad (used for "Green Tea" 2nd chance).
 * Returns true if the reward was granted.
 */
export function showRewardedAd(
  onReward: () => void,
  onClose?: () => void
): Promise<boolean> {
  return new Promise((resolve) => {
    beginAdSession();
    const ysdk = getYandexSDK();

    if (ysdk?.adv?.showRewardedVideo) {
      let rewarded = false;
      ysdk.adv.showRewardedVideo({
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
      return;
    }

    if (isTestAdsMode()) {
      showTestAdModal('rewarded', (rewarded) => {
        if (rewarded) onReward();
        endAdSession();
        onClose?.();
        resolve(rewarded);
      });
      return;
    }

    // Direct hosting fallback (GitHub Pages / Pikabu without external SDK): grant reward immediately
    onReward();
    endAdSession();
    onClose?.();
    resolve(true);
  });
}

/**
 * Shows an interstitial ad between levels (rate-limited to at most once every 2 minutes).
 */
export function showInterstitialAd(onClose?: () => void): Promise<void> {
  return new Promise((resolve) => {
    const now = Date.now();
    if (now - lastInterstitialAt < INTERSTITIAL_COOLDOWN_MS) {
      onClose?.();
      resolve();
      return;
    }

    lastInterstitialAt = now;
    beginAdSession();
    const ysdk = getYandexSDK();

    if (ysdk?.adv?.showFullscreenAdv) {
      ysdk.adv.showFullscreenAdv({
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
      return;
    }

    if (isTestAdsMode()) {
      showTestAdModal('interstitial', () => {
        endAdSession();
        onClose?.();
        resolve();
      });
      return;
    }

    // Direct hosting fallback: continue immediately without console errors
    endAdSession();
    onClose?.();
    resolve();
  });
}
