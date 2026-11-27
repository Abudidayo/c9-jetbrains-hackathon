import { useLoadSampleMatchOnStart } from "@/match/useLoadSampleMatchOnStart";
import { AppShell } from "@/shell/AppShell/AppShell";

export function App() {
  useLoadSampleMatchOnStart();
  return <AppShell />;
}
