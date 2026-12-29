import { useState } from "react";
import { ScrollView } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { addDays, dayDate, longDate } from "../../src/lib/format";
import { otherTimeProblem, slot, SLOTS } from "../../src/lib/homes";
import { useHome } from "../../src/homes";
import { failure, useApp } from "../../src/state";
import { Chips, DateChips, SheetGone, SheetHead } from "../../src/ui/form";
import { Button, ErrorText, FITTED, tap } from "../../src/ui/kit";
import { Sheet } from "../../src/ui/sheet";
import { useToast } from "../../src/ui/toast";

/** Suggest a better time for a visit the landlord has asked for. */
export default function HomeVisit() {
  const router = useRouter();
  const [closing, setClosing] = useState(false);
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/your-home"));
  return <Sheet closing={closing} onClosed={leave}><Body close={() => setClosing(true)} /></Sheet>;
}

function Body({ close }: { close(): void }) {
  const toast = useToast();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { backend, current } = useApp();
  const { loaded, load } = useHome(current?.commune.id);
  const visit = loaded?.work.visits.find((item) => item.id === id);
  const [on, setOn] = useState(visit?.otherOn ?? visit?.on ?? "");
  const [from, setFrom] = useState(visit?.otherFrom ?? visit?.from ?? 9);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!visit || !loaded) return <SheetGone title="Suggest another time" body="This visit is no longer here." onClose={close} />;
  const { home, work } = loaded;

  async function send() {
    const problem = otherTimeProblem(visit!, on, from, work.today);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    try {
      await backend.homes.answerVisit(visit!, { on, from });
      await load();
      tap("success"); toast(`${home.operator} has your suggestion.`); close();
    } catch (cause) { setError(failure(cause, "Couldn’t send it. Try again.")); } finally { setBusy(false); }
  }
  // Their day and the ones either side of it, then the calendar for any other.
  const near = [-1, 0, 1].map((days) => addDays(visit.on, days)).filter((day) => day >= work.today);
  return <ScrollView style={FITTED} contentContainerStyle={{ padding: 20, paddingTop: 12, gap: 18 }}>
    <SheetHead title="Suggest another time" sub={`${visit.why}. They asked for ${longDate(visit.on)}, ${slot(visit.from)}.`} onClose={close} />
    <DateChips label="Day" min={work.today} chosen={on} onPick={(day) => { setOn(day); setError(""); }} options={near.map((day): [string, string] => [day, dayDate(day)])} />
    <Chips label="Time" chosen={[String(from)]} onPick={(value) => { setFrom(Number(value)); setError(""); }} options={SLOTS.map((hour): [string, string] => [String(hour), slot(hour)])} />
    <ErrorText>{error}</ErrorText>
    <Button size="lg" block label="Suggest it" busy={busy} onPress={() => void send()} />
  </ScrollView>;
}
