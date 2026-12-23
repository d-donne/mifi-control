import { requireOptionalNativeModule } from "expo";

export interface WatchRun {
  unread: number;
  inbox: number;
  /** False when only the battery needs reading. */
  full: boolean;
}

interface MifiWatchModule {
  /**
   * Checks this often with the screen on, 0 meaning every 10 seconds; no more
   * than every 3 minutes with it off.
   */
  start(baseUrl: string, minutes: number): void;
  stop(): void;
  /** Marks a full run as done; until then it's started again. */
  confirm(unread: number, inbox: number): void;
  /** Asks for a battery reading every 15 minutes, not just in the hourly full run. */
  watchBattery(needed: boolean): void;
  /** Whether it has reached the MiFi in the last 15 minutes. */
  isActive(): boolean;
  /** Whether Android exempts the app from battery optimisation. */
  isUnrestricted(): boolean;
  requestUnrestricted(): void;
}

/** Must match `TASK_NAME` in WatchService.kt. */
export const WATCH_TASK = "MifiWatch";

/** Null off Android, and in builds older than the module. */
export const MifiWatch =
  requireOptionalNativeModule<MifiWatchModule>("MifiWatch");
