import { messageKey } from "@/components/sms/threads";
import { isDeliveryReport } from "@/src/api/routes";
import { readRows, readStats, toMessage } from "@/src/sms/archive";
import {
  changePassword,
  connectBackup,
  disconnectBackup,
  eraseLocalArchive,
  setBackupPrefs,
  syncBackup,
  useBackup,
  type BackupLogin,
  type ConnectMode,
} from "@/src/sms/backup";
import { setBackgroundChecks } from "@/src/sms/background";
import {
  CLEANUP_START,
  freeUpSpace,
  planCleanup,
  slotsUsed,
} from "@/src/sms/cleanup";
import { removeFromMifi } from "@/src/sms/remove";
import type { SmsMessage } from "@/src/api/types/sms";
import { useHiLinkClient } from "@/src/hooks/HiLinkProvider";
import { ALL_SMS_QUERY_KEY, useAllSms } from "@/src/hooks/useAllSms";
import { SMS_WRITE_SCOPE } from "@/src/hooks/useSmsActions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import Toast from "react-native-toast-message";

const ARCHIVE_QUERY_KEY = ["smsArchive"] as const;
const CLEANUP_RETRY_MS = 10 * 60_000;

/** After an archive change: `messages` also re-reads the MiFi. */
function useRefreshArchive() {
  const queryClient = useQueryClient();
  return (messages: boolean) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ARCHIVE_QUERY_KEY }),
      messages &&
        queryClient.invalidateQueries(
          { queryKey: ALL_SMS_QUERY_KEY },
          { cancelRefetch: false },
        ),
    ]);
}

export function useArchiveStats() {
  return useQuery({
    queryKey: [...ARCHIVE_QUERY_KEY, "stats"],
    queryFn: readStats,
  });
}

/** `messageKey`s of the messages with a cloud copy. */
export function useBackedUpKeys(): Set<string> | undefined {
  const { data } = useQuery({
    queryKey: [...ARCHIVE_QUERY_KEY, "backedUp"],
    queryFn: async () =>
      (await readRows())
        .filter((row) => row.cloudRev > 0)
        .map((row) => messageKey(toMessage(row))),
  });
  return useMemo(() => data && new Set(data), [data]);
}

export function useCleanupPlan() {
  const storage = useAllSms().data?.storage;
  const used = storage ? slotsUsed(storage) : 0;
  return useQuery({
    queryKey: [...ARCHIVE_QUERY_KEY, "cleanup", used],
    queryFn: async () => planCleanup(await readRows(), used).map(toMessage),
    enabled: used > 0,
  });
}

export function useFreeUpSpace() {
  const client = useHiLinkClient();
  const refresh = useRefreshArchive();
  return useMutation({
    scope: SMS_WRITE_SCOPE,
    mutationFn: () => freeUpSpace(client),
    onSettled: () => refresh(true),
  });
}

export function useRemoveFromMifi() {
  const client = useHiLinkClient();
  const refresh = useRefreshArchive();
  return useMutation({
    scope: SMS_WRITE_SCOPE,
    mutationFn: (messages: SmsMessage[]) => removeFromMifi(client, messages),
    onMutate: () =>
      Toast.show({
        type: "info",
        text1: "Removing from the MiFi…",
        text2: "Checking the backup first",
        autoHide: false,
      }),
    onSuccess: (removed, messages) => {
      const wanted = messages.filter((m) => !isDeliveryReport(m)).length;
      Toast.show(
        removed === 0 && wanted > 0
          ? {
              type: "error",
              text1: "Nothing was removed",
              text2:
                "They aren't on the MiFi, or aren't fully received and backed up yet",
            }
          : {
              type: "success",
              text1: "Removed from the MiFi",
              text2:
                removed < messages.length
                  ? "Any still arriving or not backed up stayed on it"
                  : "Still in the app and your backup",
            },
      );
    },
    onError: (error) =>
      Toast.show({
        type: "error",
        text1: "Couldn't remove from the MiFi",
        text2: error.message,
      }),
    onSettled: () => refresh(true),
  });
}

export function useSyncNow() {
  const refresh = useRefreshArchive();
  return useMutation({
    mutationFn: syncBackup,
    onSettled: () => refresh(false),
  });
}

export function useConnectBackup() {
  const refresh = useRefreshArchive();
  return useMutation({
    mutationFn: async ({
      mode,
      ...login
    }: BackupLogin & { mode: ConnectMode }) => {
      const unreadable = await connectBackup(login, mode);
      void syncBackup().then(() => refresh(false));
      return unreadable;
    },
    onSuccess: (unreadable) => {
      if (unreadable === 0) return;
      Toast.show({
        type: "error",
        text1: "Some messages weren't restored",
        text2: `${unreadable} cloud copies are damaged`,
      });
    },
    onSettled: () => refresh(true),
  });
}

export function useChangePassword() {
  const refresh = useRefreshArchive();
  return useMutation({
    mutationFn: (change: { password: string; replaceDataKey: boolean }) =>
      changePassword(change.password, change.replaceDataKey),
    onSettled: () => refresh(false),
  });
}

export function useDisconnectBackup() {
  return useMutation({ mutationFn: disconnectBackup });
}

export function useEraseArchive() {
  const refresh = useRefreshArchive();
  return useMutation({
    mutationFn: eraseLocalArchive,
    onSettled: () => refresh(true),
  });
}

/** Backs up after every fetch, and cleans up the MiFi when that's turned on. */
export function useBackupRunner() {
  const refresh = useRefreshArchive();
  const { data, dataUpdatedAt } = useAllSms();
  const { mutate: cleanUp, isPending: cleaning } = useFreeUpSpace();
  const connected = useBackup((s) => s.config !== null);
  const { autoCleanup, background } = useBackup((s) => s.prefs);
  const lastCleanup = useRef(0);

  useEffect(() => {
    setBackgroundChecks(background).catch(() => undefined);
  }, [background]);

  const used = data?.storage ? slotsUsed(data.storage) : 0;
  const run = useRef(() => Promise.resolve());
  useEffect(() => {
    run.current = async () => {
      await syncBackup();
      await refresh(false);
      const due = Date.now() - lastCleanup.current > CLEANUP_RETRY_MS;
      if (!connected || !autoCleanup || cleaning || !due) return;
      if (used < CLEANUP_START || useBackup.getState().error) return;
      lastCleanup.current = Date.now();
      cleanUp();
    };
  });
  useEffect(() => {
    if (dataUpdatedAt > 0) void run.current();
  }, [dataUpdatedAt]);
}

export { setBackupPrefs, useBackup };
