import type { PlatformSDK } from './PlatformSDK';

const STORAGE_PREFIX = 'kaiten_zushi_';

export class MockAdapter implements PlatformSDK {
  async init(): Promise<void> {
    // Local development stub — no external bridge needed
  }

  async showRewardedVideo(): Promise<boolean> {
    // Simulate short rewarded ad completion for local testing
    return new Promise((resolve) => {
      setTimeout(() => resolve(true), 250);
    });
  }

  async showInterstitial(): Promise<void> {
    // No-op in local dev
  }

  async save(key: string, data: unknown): Promise<void> {
    try {
      localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors in private mode
    }
  }

  async load<T>(key: string): Promise<T | null> {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
}
