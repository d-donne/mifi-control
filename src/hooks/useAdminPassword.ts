import { useSession } from "@/src/hooks/useSession";
import { useQueryClient } from "@tanstack/react-query";
import Toast from "react-native-toast-message";
import { create } from "zustand";

/** Kept outside the form: the change goes on if its sheet is closed. */
const useChange = create<{
  stage: "changing" | "changed" | "failed" | null;
  error: string | null;
}>(() => ({ stage: null, error: null }));

/** A change still running keeps its state, so its result shows next time. */
function clear() {
  if (useChange.getState().stage === "changing") return;
  useChange.setState({ stage: null, error: null });
}

export function useChangeAdminPassword() {
  const queryClient = useQueryClient();
  const changePassword = useSession((s) => s.changePassword);
  const { stage, error } = useChange();

  async function start(next: string) {
    if (useChange.getState().stage === "changing") return;
    useChange.setState({ stage: "changing", error: null });
    try {
      await changePassword(next);
      useChange.setState({ stage: "changed" });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (useSession.getState().status === "connected") {
        useChange.setState({ stage: "failed", error: message });
      } else {
        useChange.setState({ stage: null });
        Toast.show({
          type: "error",
          text1: "Admin password",
          text2: message,
          visibilityTime: 10_000,
        });
      }
    } finally {
      void queryClient.invalidateQueries();
    }
  }

  return {
    busy: stage === "changing",
    changed: stage === "changed",
    error,
    start,
    clear,
  };
}
