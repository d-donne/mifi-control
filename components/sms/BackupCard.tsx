import { ChevronRight, CloudCheck, TriangleAlert } from "@/components/icons";
import { Box } from "@/components/ui/box";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { useAllSms } from "@/src/hooks/useAllSms";
import { useAppColors } from "@/src/hooks/useAppColors";
import { useArchiveStats, useBackup } from "@/src/hooks/useSmsBackup";
import type { ArchiveStats } from "@/src/sms/archive";
import { useRouter } from "expo-router";

export function backupSummary(
  stats: ArchiveStats | undefined,
  connected: boolean,
): string {
  if (!stats) return "Checking…";
  if (!connected) return `${stats.total} saved on this phone only`;
  const waiting = stats.total - stats.backedUp;
  return waiting === 0
    ? `All ${stats.total} messages backed up`
    : `${waiting} of ${stats.total} messages waiting to upload`;
}

export default function BackupCard() {
  const colors = useAppColors();
  const router = useRouter();
  const connected = useBackup((s) => s.config !== null);
  const syncError = useBackup((s) => s.error);
  const stats = useArchiveStats();
  const archiveError = useAllSms().data?.archiveError ?? stats.error;
  const problem = archiveError
    ? `Messages aren't being saved: ${archiveError.message}`
    : syncError;

  return (
    <Pressable
      onPress={() => router.push("/sms-backup")}
      accessibilityRole="button"
      className="flex-row items-center gap-3.5 rounded-3xl bg-card px-4 py-3.5 data-[active=true]:opacity-70"
    >
      <Box className="h-9 w-9 items-center justify-center rounded-xl bg-secondary">
        {problem ? (
          <TriangleAlert size={18} color={colors.destructive} />
        ) : (
          <CloudCheck size={18} color={colors.foreground} />
        )}
      </Box>
      <VStack className="flex-1">
        <Text className="text-foreground">Backup</Text>
        <Text
          className={
            problem
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {problem ?? backupSummary(stats.data, connected)}
        </Text>
      </VStack>
      <ChevronRight size={16} color={colors.mutedForeground} />
    </Pressable>
  );
}
