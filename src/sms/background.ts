import { HiLinkClient } from "@/src/api/main";
import { useSession } from "@/src/hooks/useSession";
import { notifyArrivals } from "@/src/notifications/sms";
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { AppState } from "react-native";
import { syncBackup } from "./backup";
import { captureSms } from "./capture";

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

async function run(): Promise<void> {
  if (AppState.currentState === "active") return;
  const client = await connectedClient();
  if (!useSession.getState().credentials) return;
  if (client) {
    const { arrived } = await captureSms(client);
    await notifyArrivals(arrived);
  }
  await syncBackup();
}

TaskManager.defineTask(TASK, async () => {
  try {
    await run();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function setBackgroundChecks(enabled: boolean): Promise<void> {
  if (enabled) {
    await BackgroundTask.registerTaskAsync(TASK, {
      minimumInterval: INTERVAL_MIN,
    });
  } else if (await TaskManager.isTaskRegisteredAsync(TASK)) {
    await BackgroundTask.unregisterTaskAsync(TASK);
  }
}
