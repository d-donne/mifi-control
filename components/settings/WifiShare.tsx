import QrCode from "@/components/common/QrCode";
import { CopyablePassword } from "@/components/sms/PasswordField";
import { Button, ButtonSpinner, ButtonText } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { VStack } from "@/components/ui/vstack";
import type { WifiNetwork } from "@/src/api/routes";
import { wifiQrText } from "@/src/api/utils";
import { useAppColors } from "@/src/hooks/useAppColors";
import { useRevealWifiPassword } from "@/src/hooks/useWifiSettings";

export default function WifiShare({ network }: { network: WifiNetwork }) {
  const colors = useAppColors();
  const reveal = useRevealWifiPassword();
  const password = reveal.data;

  return (
    <VStack className="gap-3 py-2">
      {password && (
        <>
          <VStack className="items-center gap-2">
            <QrCode
              text={wifiQrText(network, password)}
              size={208}
              label={`QR code to join ${network.name}`}
            />
            <Text className="text-xs text-muted-foreground">
              Scan with a phone camera to join
            </Text>
          </VStack>
          <CopyablePassword password={password} />
        </>
      )}
      <Button
        variant="outline"
        className="rounded-full"
        isDisabled={reveal.isPending}
        onPress={() => (password ? reveal.reset() : reveal.mutate(network))}
      >
        {reveal.isPending && <ButtonSpinner color={colors.foreground} />}
        <ButtonText>
          {password ? "Hide password" : "Show password and QR code"}
        </ButtonText>
      </Button>
      {reveal.error && (
        <Text className="text-xs text-destructive">
          Couldn&apos;t get the password: {reveal.error.message}
        </Text>
      )}
    </VStack>
  );
}
