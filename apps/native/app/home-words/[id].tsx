import { useState } from "react";
import { ScrollView } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { sentWhen } from "../../src/lib/homes";
import { useHome } from "../../src/homes";
import { useApp } from "../../src/state";
import { SheetGone, SheetHead } from "../../src/ui/form";
import { FITTED, T } from "../../src/ui/kit";
import { Sheet } from "../../src/ui/sheet";

/** A notice from the landlord by its id, or one part of the home pack ("pack-0"), to read in full. */
export default function HomeWords() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/your-home"));
  return <Sheet closing={closing} onClosed={leave}><Body close={() => setClosing(true)} /></Sheet>;
}

function Body({ close }: { close(): void }) {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const { current } = useApp();
  const { loaded } = useHome(current?.commune.id);
  const notice = loaded?.work.notices.find((item) => item.id === id);
  const words = notice ?? (id.startsWith("pack-") ? loaded?.work.pack?.[Number(id.slice(5))] : undefined);
  if (!words || !loaded) return <SheetGone title="No longer here" onClose={close} />;
  return <ScrollView style={FITTED} contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 14 }}>
    <SheetHead title={words.title} onClose={close} />
    <T kind="bodyL">{words.body}</T>
    {notice ? <T kind="note" muted>{loaded.home.operator}, {sentWhen(notice.sentAt, loaded.work.today)}</T> : null}
  </ScrollView>;
}
