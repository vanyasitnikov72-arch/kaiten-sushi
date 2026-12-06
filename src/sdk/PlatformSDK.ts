export interface PlatformSDK {
  init(): Promise<void>;
  showRewardedVideo(): Promise<boolean>;
  showInterstitial(): Promise<void>;
  save(key: string, data: unknown): Promise<void>;
  load<T>(key: string): Promise<T | null>;
}
