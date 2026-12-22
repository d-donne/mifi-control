import ConfirmDialog from "@/components/common/ConfirmDialog";
import { CloudCheck, Trash2 } from "@/components/icons";
import type { SmsMessage } from "@/src/api/types/sms";
import { useAllSms } from "@/src/hooks/useAllSms";
import { useDeleteSms } from "@/src/hooks/useSmsActions";
import { useBackup, useRemoveFromMifi } from "@/src/hooks/useSmsBackup";
import { ActionItem } from "./ActionSheet";
import { reportsOf } from "./threads";

export interface RemovalRequest {
  kind: "delete" | "mifi";
  messages: SmsMessage[];
}

/** Only messages the backup can hold may leave the MiFi and stay in the app. */
export function useCanLeaveMifi(): (messages: SmsMessage[]) => boolean {
  const connected = useBackup((s) => s.config !== null);
  return (messages) =>
    connected && messages.some((m) => m.Index > 0 && !m.archived);
}

export function RemovalItems({
  messages,
  onChoose,
}: {
  messages: SmsMessage[];
  onChoose: (request: RemovalRequest) => void;
}) {
  const canLeaveMifi = useCanLeaveMifi();
  return (
    <>
      {canLeaveMifi(messages) && (
        <ActionItem
          icon={CloudCheck}
          label="Remove from MiFi"
          detail="Frees space. Stays in the app and your backup."
          onPress={() => onChoose({ kind: "mifi", messages })}
        />
      )}
      <ActionItem
        icon={Trash2}
        label="Delete"
        detail="Gone everywhere, for good."
        destructive
        onPress={() => onChoose({ kind: "delete", messages })}
      />
    </>
  );
}

function wording(
  { kind, messages }: RemovalRequest,
  connected: boolean,
): { title: string; message: string; confirmLabel: string } {
  const what =
    messages.length === 1 ? "message" : `${messages.length} messages`;
  if (kind === "mifi") {
    return {
      title: `Remove ${what} from the MiFi?`,
      message:
        "This frees space on the MiFi. You can still read everything here, and the backup keeps it.",
      confirmLabel: "Remove",
    };
  }
  return {
    title: `Delete ${what} for good?`,
    message: connected
      ? "This deletes from the MiFi, this phone and your backup. It can't be undone."
      : "This deletes from the MiFi and this phone. It can't be undone.",
    confirmLabel: "Delete",
  };
}

export function RemovalDialog({
  request,
  onClose,
  onConfirmed,
}: {
  request: RemovalRequest | null;
  onClose: () => void;
  onConfirmed?: (request: RemovalRequest) => void;
}) {
  const { data } = useAllSms();
  const connected = useBackup((s) => s.config !== null);
  const { mutate: deleteMessages } = useDeleteSms();
  const { mutate: removeFromMifi } = useRemoveFromMifi();

  const confirm = () => {
    if (!request) return;
    const chosen = request.messages;
    const all = [
      ...chosen,
      ...reportsOf(chosen, [
        ...(data?.messages ?? []),
        ...(data?.reports ?? []),
      ]),
    ];
    if (request.kind === "delete") deleteMessages(all);
    else removeFromMifi(all.filter((m) => !m.archived));
    onConfirmed?.(request);
  };

  const text = request && wording(request, connected);
  return (
    <ConfirmDialog
      isOpen={request !== null}
      onClose={onClose}
      title={text?.title ?? ""}
      message={text?.message ?? ""}
      confirmLabel={text?.confirmLabel ?? ""}
      destructive={request?.kind === "delete"}
      onConfirm={confirm}
    />
  );
}
