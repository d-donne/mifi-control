import ConfirmDialog from "@/components/common/ConfirmDialog";
import { LogOut } from "@/components/icons";
import { Button, ButtonText } from "@/components/ui/button";
import { useChangeAdminPassword } from "@/src/hooks/useAdminPassword";
import { useAppColors } from "@/src/hooks/useAppColors";
import { useSession } from "@/src/hooks/useSession";
import { useState } from "react";

export default function SignOutButton() {
  const colors = useAppColors();
  const signOut = useSession((s) => s.signOut);
  const { busy } = useChangeAdminPassword();
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <Button
        variant="outline"
        size="lg"
        className="rounded-full"
        isDisabled={busy}
        onPress={() => setConfirming(true)}
      >
        <LogOut size={18} color={colors.destructive} />
        <ButtonText className="text-destructive">Sign out</ButtonText>
      </Button>
      <ConfirmDialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        title="Sign out?"
        message="You'll need the MiFi's admin password to sign in again."
        confirmLabel="Sign out"
        onConfirm={() => void signOut()}
      />
    </>
  );
}
