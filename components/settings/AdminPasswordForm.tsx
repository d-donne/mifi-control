import ConfirmDialog from "@/components/common/ConfirmDialog";
import SecretInput from "@/components/common/SecretInput";
import { Button, ButtonSpinner, ButtonText } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import { ADMIN_PASSWORD_RULES, adminPasswordProblem } from "@/src/api/utils";
import { useChangeAdminPassword } from "@/src/hooks/useAdminPassword";
import { useAppColors } from "@/src/hooks/useAppColors";
import { useSession } from "@/src/hooks/useSession";
import { useEffect, useState } from "react";

function Form({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (next: string) => void;
}) {
  const colors = useAppColors();
  const savedPassword = useSession((s) => s.credentials?.password ?? "");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeated, setRepeated] = useState("");
  const [visible, setVisible] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const currentError =
    current === savedPassword ? null : "That isn't the current password";
  const nextError = adminPasswordProblem(next, savedPassword);
  const repeatedError =
    repeated === next ? null : "The two new passwords don't match";

  function submit() {
    if (busy) return;
    setSubmitted(true);
    if (!currentError && !nextError && !repeatedError) setConfirming(true);
  }

  return (
    <VStack className="gap-4 py-3">
      <Text className="text-xs text-muted-foreground">
        {ADMIN_PASSWORD_RULES}
      </Text>
      <SecretInput
        label="Current password"
        value={current}
        onChange={setCurrent}
        visible={visible}
        onVisibleChange={setVisible}
        editable={!busy}
        creating={false}
        error={submitted ? currentError : null}
      />
      <SecretInput
        label="New password"
        value={next}
        onChange={setNext}
        visible={visible}
        onVisibleChange={setVisible}
        editable={!busy}
        creating
        error={submitted ? nextError : null}
      />
      <SecretInput
        label="New password again"
        value={repeated}
        onChange={setRepeated}
        visible={visible}
        onVisibleChange={setVisible}
        editable={!busy}
        creating
        error={submitted ? repeatedError : null}
        onSubmit={submit}
      />
      <Button className="rounded-full" isDisabled={busy} onPress={submit}>
        {busy && <ButtonSpinner color={colors.primaryForeground} />}
        <ButtonText>{busy ? "Changing…" : "Change password"}</ButtonText>
      </Button>
      <ConfirmDialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        title="Change the admin password?"
        message="Write the new password down first. If it's lost, the way back in is a factory reset of the MiFi. Other phones using this app, and its web page, will need the new password. The Wi-Fi password stays the same."
        confirmLabel="Change"
        destructive={false}
        onConfirm={() => onSubmit(next)}
      />
    </VStack>
  );
}

export default function AdminPasswordForm() {
  const { busy, changed, error, start, clear } = useChangeAdminPassword();
  useEffect(() => clear, [clear]);

  if (changed) {
    return (
      <Text className="py-3 text-sm text-foreground">
        Password changed. This phone is signed in with the new one.
      </Text>
    );
  }
  return (
    <VStack>
      {error && <Text className="pt-3 text-sm text-destructive">{error}</Text>}
      <Form busy={busy} onSubmit={(next) => void start(next)} />
    </VStack>
  );
}
