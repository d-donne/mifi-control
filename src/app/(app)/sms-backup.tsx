import BackupSheet from "@/components/sms/BackupSheet";
import { KeyboardAvoidingView } from "react-native";

export default function SmsBackupScreen() {
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <BackupSheet />
    </KeyboardAvoidingView>
  );
}
