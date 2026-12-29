import { useEffect, useState } from "react";
import { Image, View } from "react-native";
import { useRouter } from "expo-router";
import { Building2 } from "lucide-react-native";
import { ownEmail } from "../src/lib/account";
import { moneyList, yourCommunes } from "../src/lib/format";
import { landlordLine, partingLine, partings, unsettledLine } from "../src/lib/leaving";
import { planById } from "../src/lib/plans";
import { useDeleteAccount } from "../src/opening/useDeleteAccount";
import { useBilling } from "../src/billing";
import { useIsLandlord } from "../src/homes";
import { useOperator } from "../src/operator";
import { failure, useApp } from "../src/state";
import { Body, Pad } from "../src/ui/chrome";
import { useConfirm } from "../src/ui/confirm";
import { useCovers } from "../src/ui/faces";
import { Avatar, Button, ErrorText, Kicker, Mark, Panel, Row, T, tap } from "../src/ui/kit";
import { useToast } from "../src/ui/toast";

const STORE_NAME = { app_store: "the App Store", play_store: "Google Play", web: "ourcommune.io", demo: "the App Store", other: "the store" } as const;

/**
 * Settings > Delete account. Says what goes, what stays and what happens to
 * each commune, then does it after one question. Money still owed is pointed
 * out and never stops it: an account is the person's own to delete.
 */
export default function DeleteAccount() {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const coverOf = useCovers();
  const billing = useBilling();
  const deleteAccount = useDeleteAccount();
  const { user, snapshots, owe, owed, online, refresh, backend } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Someone may have joined or left since the app last looked.
  useEffect(() => { void refresh(); }, [refresh]);
  const { landlord } = useIsLandlord();
  const { desk, load } = useOperator();
  useEffect(() => { if (landlord) void load(); }, [landlord, load]);
  const account = landlord && desk?.account?.operator.status !== "closed" ? desk?.account : null;
  if (!user) return null;

  const unsettled = unsettledLine(moneyList(owe), moneyList(owed));
  // The store takes the money, so only the store can stop it.
  const { status, plan, store } = billing.state;
  const charging = billing.mode !== "closed" && plan && (status === "trial" || status === "active" || status === "billing_issue")
    ? { plan: planById(plan).name, store: STORE_NAME[store ?? "app_store"] } : null;

  async function erase() {
    const yes = await confirm({ title: "Delete your account for good?", yes: "Delete", no: "Keep it", destructive: true,
      message: charging ? `This can’t be undone. ${charging.store[0].toUpperCase()}${charging.store.slice(1)} keeps charging for your plan until you cancel it there.` : "This can’t be undone." });
    if (!yes) return;
    setBusy(true); setError("");
    try {
      await deleteAccount();
      tap("success");
      toast("Your account is deleted.");
    } catch (cause) {
      setBusy(false);
      setError(failure(cause, "Couldn’t delete your account. Nothing has changed. Try again."));
    }
  }

  return <Body refresh={false}>
    <Pad gap={20}>
      <Panel>
        <Row first left={<Avatar name={user.name} size={40} />} title={user.name} meta={<T kind="label" muted>{ownEmail(user)}</T>} />
      </Panel>

      {snapshots.length ? <View style={{ gap: 8 }}>
        <Kicker>{yourCommunes(snapshots.length)}</Kicker>
        <Panel>{partings(snapshots, user.id).map((parting, index) => <Row key={parting.commune.id} first={index === 0}
          left={<Image source={coverOf(parting.commune)} style={{ width: 40, height: 40, borderRadius: 9 }} />}
          title={parting.commune.name} meta={<T kind="label" muted>{partingLine(parting)}</T>} />)}</Panel>
      </View> : null}

      {account ? <View style={{ gap: 8 }}>
        <Kicker>Your landlord account</Kicker>
        <Panel><Row first left={<Mark icon={Building2} />} title={account.operator.name} meta={<T kind="label" muted>{landlordLine(account)}</T>} /></Panel>
      </View> : null}

      {unsettled ? <Panel pad>
        <T kind="strong">Not settled yet</T>
        <T kind="body" muted>{unsettled}</T>
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}><Button variant="secondary" label="Settle up first" onPress={() => router.push("/settle")} /></View>
      </Panel> : null}

      {charging ? <Panel pad>
        <T kind="strong">Cancel your plan too</T>
        <T kind="body" muted>{`Commune ${charging.plan} is paid through ${charging.store}, which keeps charging until you cancel it there.`}</T>
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}><Button variant="secondary" label="Manage plan" onPress={() => void billing.manage().catch(() => toast("Couldn’t open the store. Try again."))} /></View>
      </Panel> : null}

      <Panel>
        <Row first top title="What’s deleted" meta={<T kind="body" muted>Your sign-in, name, email and phone number, your pay links and settings, and the photos and receipts kept on this phone.</T>} />
        <Row top title="What stays" meta={<T kind="body" muted>Bills, payments, chores and notes you shared stay for the people you shared them with. Your name comes off and they see “Former member”.</T>} />
        <Row top title="What Commune keeps" meta={<T kind="body" muted>A coded copy of your email if you’ve had the free week, so it’s only used once, and your address if emails to it must stop.</T>} />
      </Panel>

      <View style={{ gap: 10 }}>
        <ErrorText>{online ? error : "You’re offline. Connect to delete your account."}</ErrorText>
        <Button block size="lg" variant="danger" label="Delete my account" busy={busy} disabled={!online} onPress={() => void erase()} />
        {backend.mode === "demo" ? <T kind="note" muted style={{ textAlign: "center" }}>This is the sample account. It comes back when you sign in again.</T> : null}
      </View>
    </Pad>
  </Body>;
}
