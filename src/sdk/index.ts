import { MockAdapter } from './MockAdapter';
import type { PlatformSDK } from './PlatformSDK';

export const platformSDK: PlatformSDK = new MockAdapter();
export {
  initPlatformRuntime,
  registerAdHooks,
  showInterstitialAd,
  showRewardedAd,
} from './adManager';
export type { PlatformSDK };
