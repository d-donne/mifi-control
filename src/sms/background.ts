import { MifiWatch, WATCH_TASK, type WatchRun } from "@/modules/mifi-watch";
import { HiLinkClient } from "@/src/api/main";
import { getMonitoring, LONGEST_HOLD_MS } from "@/src/api/routes";
import { sleep } from "@/src/api/utils";
import { useSession } from "@/src/hooks/useSession";
import { checkBattery } from "@/src/notifications/battery";
import { notifyArrivals } from "@/src/notifications/sms";
import { checkStorage } from "@/src/notifications/storage";
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { AppRegistry, AppState } from "react-native";
import { syncBackup } from "./backup";
import { captureSms, type Capture } from "./capture";
import { createQueue } from "./lock";

const TASK = "sms-backup";
const INTERVAL_MIN = 15;

function settled(): boolean {
  const { status } = useSession.getState();
  return status !== "hydrating" && status !== "connecting";
}

function sessionSettled(): Promise<void> {
  if (settled()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = useSession.subscribe(() => {
      if (!settled()) return;
      unsubscribe();
      resolve();
    });
  });
}

/**
 * Shares the app's client, since a second login would end its session. Signs in
 * again only after a network failure or a lockout that has ended: rejected
 * logins count toward the next lockout.
 */
async function connectedClient(): Promise<HiLinkClient | null> {
  await sessionSettled();
  const { client, credentials, error, signIn } = useSession.getState();
  if (client || !credentials) return client;
  if (error?.kind !== "network" && error?.kind !== "locked") return null;
  const gate = await HiLinkClient.loginGate(credentials.baseUrl);
  if (!gate.reachable || gate.lockedMinutes !== null) return null;
  await signIn(credentials);
  return useSession.getState().client;
}

async function readBattery(client: HiLinkClient): Promise<void> {
  await getMonitoring(client, "status")
    .then(checkBattery)
    .catch(() => undefined);
}

async function announceTexts(client: HiLinkClient): Promise<Capture> {
  const capture = await captureSms(client);
  await notifyArrivals(capture.archiveError ? null : capture.arrived, capture);
  return capture;
}

/** True once every message on the MiFi has been read and announced. */
async function run(full: boolean): Promise<boolean> {
  if (AppState.currentState === "active") return false;
  const client = await connectedClient();
  if (!useSession.getState().credentials) {
    MifiWatch?.stop();
    return false;
  }
  if (!full) {
    if (client) await readBattery(client);
    return false;
  }
  let caughtUp = false;
  if (client) {
    let capture = await announceTexts(client);
    const giveUpAt = Date.now() + LONGEST_HOLD_MS;
    while (capture.heldUntil && capture.heldUntil < giveUpAt) {
      await sleep(capture.heldUntil - Date.now());
      capture = await announceTexts(client);
    }
    const { storage, error, heldUntil } = capture;
    caughtUp = !error && !heldUntil;
    if (storage) await checkStorage(storage).catch(() => undefined);
    await readBattery(client);
  }
  await syncBackup();
  return caughtUp;
}

const inOrder = createQueue();

TaskManager.defineTask(TASK, async () => {
  try {
    if (!MifiWatch?.isActive()) await inOrder(() => run(true));
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

AppRegistry.registerHeadlessTask(
  WATCH_TASK,
  () =>
    async ({ unread, inbox, full }: WatchRun) => {
      // Unconfirmed counts make the native side start this again later.
      const caughtUp = await inOrder(() => run(full)).catch(() => false);
      if (caughtUp) MifiWatch?.confirm(unread, inbox);
    },
);

export async function setBackgroundChecks(enabled: boolean): Promise<void> {
  if (enabled) {
    await BackgroundTask.registerTaskAsync(TASK, {
      minimumInterval: INTERVAL_MIN,
    });
  } else if (await TaskManager.isTaskRegisteredAsync(TASK)) {
    await BackgroundTask.unregisterTaskAsync(TASK);
  }
}
