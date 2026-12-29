import { useEffect, useState } from "react";
import { View } from "react-native";
import { Check, CreditCard, RotateCcw, Users } from "lucide-react-native";
import { offerFor, useBilling } from "../src/billing";
import { covers, dayMonth, planById, PLAN_LIST, planSummary, trialDayOf, TRIAL_DAYS, type CommunePlan, type PlanId } from "../src/lib/plans";
import { useApp } from "../src/state";
import { Body, Pad } from "../src/ui/chrome";
import { useConfirm } from "../src/ui/confirm";
import { useEmailBeforePaying } from "../src/ui/confirmEmail";
import { Badge, Button, Kicker, Panel, Row, T, tap } from "../src/ui/kit";
import { Rise } from "../src/ui/motion";
import { useToast } from "../src/ui/toast";
import { useTheme } from "../src/ui/theme";

const STORE_NAME = { app_store: "the App Store", play_store: "Google Play", web: "ourcommune.io", demo: "the App Store", other: "the store" } as const;

/** Your plan before the store is set up. */
function PlansClosed() {
  const { c } = useTheme();
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <Body refresh={false}>
      <Pad gap={20}>
        <Rise index={0}><Panel pad>
          <T kind="section">Plans aren’t open yet</T>
          <T kind="label" muted>Everything in Commune works for you and your people without one. Nothing is charged until you choose a plan yourself.</T>
        </Panel></Rise>
      </Pad>
    </Body>
  </View>;
}

export default function PlanScreen() {
  return useBilling().mode === "closed" ? <PlansClosed /> : <Plans />;
}

/**
 * Settings > Your plan. The host sees their plan, the free week, the three
 * plans and the store's own page for changing or cancelling. Someone whose
 * commune is covered by another person's plan is told so and pays nothing.
 */
function Plans() {
  const { c } = useTheme();
  const toast = useToast();
  const confirm = useConfirm();
  const billing = useBilling();
  const emailBeforePaying = useEmailBeforePaying();
  const { backend, current, today } = useApp();
  const currentId = current?.commune.id;
  const [covering, setCovering] = useState<CommunePlan | null>(null);
  const [picked, setPicked] = useState<PlanId>(billing.state.plan ?? "standard");
  const [busy, setBusy] = useState<"buy" | "restore" | null>(null);
  const commune = current?.commune;
  useEffect(() => {
    if (!currentId) return;
    backend.communePlan(currentId).then(setCovering, () => setCovering(null));
  }, [backend, currentId, billing.state]);

  const state = billing.state;
  const has = covers(state);
  const day = trialDayOf(state, today);
  const store = STORE_NAME[state.store ?? "app_store"];
  const offer = offerFor(billing.offers, picked);
  // The landlord who pays for the commune on screen, if one does.
  const payer = has ? null : covering?.paidBy;
  const coveredBySomeone = payer || (covering && !covering.youAreHost && covering.covered && !has);

  async function buy(plan: PlanId) {
    const o = offerFor(billing.offers, plan);
    // Starting the free week doesn't ask for a confirmed email; paying or changing plan does.
    if ((has || !o.trialDays) && !emailBeforePaying()) return;
    if (has && plan !== state.plan) {
      const up = PLAN_LIST.findIndex((p) => p.id === plan) > PLAN_LIST.findIndex((p) => p.id === state.plan);
      if (!(await confirm({ title: `Move to ${planById(plan).name}?`, message: up
        ? `${planById(plan).name} starts now at ${o.price} a month. The store takes off what is left of this month.`
        : `${planById(plan).name} starts when this month ends, at ${o.price} a month.`, yes: `Move to ${planById(plan).name}` }))) return;
    }
    setBusy("buy");
    const result = await billing.buy(plan);
    setBusy(null);
    if (result === "bought") { tap("success"); toast(has ? `You’re on ${planById(plan).name}.` : o.trialDays ? `Your free week has started.` : `You’re on ${planById(plan).name}.`); }
    else if (result === "pending") toast("Waiting for the store to finish. Your plan appears here when it does.");
    else if (result === "failed") toast("The store couldn’t start the plan. Nothing was charged. Try again in a moment.");
  }
  async function restore() {
    setBusy("restore");
    const next = await billing.restore().catch(() => null);
    setBusy(null);
    toast(next && covers(next) ? `Found it: ${planById(next.plan!).name}.` : `No plan found for this ${billing.mode === "store" ? "store account" : "phone"}.`);
  }

  const badge = state.status === "trial" ? <Badge text="Free week" tone="settled" />
    : state.status === "active" ? <Badge text="Active" tone="settled" icon={<Check size={12} color={c.onSettled} />} />
    : state.status === "ending" ? <Badge text="Ending" tone="attention" />
    : state.status === "billing_issue" ? <Badge text="Payment issue" tone="attention" />
    : state.status === "lapsed" ? <Badge text="Ended" /> : null;

  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <Body refresh={false}>
      <Pad gap={20}>
        {coveredBySomeone ? <Rise index={0}><Panel pad>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: c.settled, alignItems: "center", justifyContent: "center" }}><Users size={17} color={c.onSettled} /></View>
            <View style={{ flex: 1 }}>
              <T kind="strong">{payer ? `${payer.name} pays` : `Covered by ${covering!.hostName}`}</T>
              <T kind="label" muted>{payer ? `${payer.name} pays for ${commune?.name ?? "this commune"}${payer.endsOn ? ` until ${dayMonth(payer.endsOn)}` : ""}. Nothing to pay from you.` : `${commune?.name ?? "This commune"} is on ${covering!.hostName}’s ${covering!.plan ? planById(covering!.plan).name : ""} plan. You pay nothing.`}</T>
            </View>
          </View>
        </Panel></Rise> : null}

        {has || state.status !== "none" ? <Rise index={0} style={{ gap: 8 }}>
          <Kicker>Your plan</Kicker>
          <Panel pad>
            <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
              <View style={{ flex: 1 }}>
                <T kind="section">{`Commune ${state.plan ? planById(state.plan).name : ""}`}</T>
                <T kind="label" muted style={{ marginTop: 2 }}>{planSummary(state, dayMonth).replace(/^\S+ · (.)/, (_, first: string) => first.toUpperCase())}</T>
              </View>
              {badge}
            </View>
            {day ? <View style={{ gap: 8 }}>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: c.recessed, overflow: "hidden" }}>
                <View style={{ height: 6, width: `${(day / TRIAL_DAYS) * 100}%`, borderRadius: 3, backgroundColor: c.action }} />
              </View>
              <T kind="note" muted>{`Day ${day} of ${TRIAL_DAYS}. ${offerFor(billing.offers, state.plan!).price} a month from ${dayMonth(state.endsOn!)}. We remind you two days before.`}</T>
            </View> : null}
            {state.status === "billing_issue" ? <T kind="label" muted>{`${store[0].toUpperCase()}${store.slice(1)} couldn’t take the payment and is trying again. Check the card in ${store} to keep your communes going.`}</T> : null}
            {state.status === "lapsed" ? <T kind="label" muted>Your communes and everything in them are still here. Pick a plan to keep adding bills and chores.</T> : null}
          </Panel>
        </Rise> : null}

        {!coveredBySomeone ? <Rise index={1} style={{ gap: 8 }}>
          <Kicker>{has ? "Change plan" : "Plans"}</Kicker>
          <Panel>
            {PLAN_LIST.map((p, index) => {
              const o = offerFor(billing.offers, p.id);
              const current = has && state.plan === p.id;
              const on = has ? current : picked === p.id;
              return <Row key={p.id} first={index === 0} top
                accessibilityLabel={`${p.name}, ${o.price} a month. ${p.lead}${current ? " Your plan." : ""}`}
                onPress={() => { tap("select"); if (has) { if (!current) void buy(p.id); } else setPicked(p.id); }}
                title={p.name}
                meta={<T kind="label" muted>{p.communes === 1 ? `1 commune · ${p.people} people` : `${p.communes} communes\n${p.people} people shared`}</T>}
                right={<View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <T kind="amount">{o.price}<T kind="note" muted>{" /month"}</T></T>
                  <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: on ? 6 : 1.5, borderColor: on ? c.action : c.outline }} />
                </View>} />;
            })}
          </Panel>
          <T kind="note" muted style={{ paddingHorizontal: 4 }}>Every plan has it all: bills and splits, chores and rotas, pay links, reminders, receipts and statements.</T>
          {!has ? <View style={{ alignItems: "flex-end", marginTop: 4 }}>
            <Button busy={busy === "buy"} onPress={() => void buy(picked)}
              label={offer.trialDays ? `Try ${planById(picked).name} free for ${offer.trialDays} days` : `Start ${planById(picked).name}, ${offer.price} a month`} />
          </View> : null}
          {!has && !offer.trialDays && billing.trialUsed ? <T kind="note" muted style={{ paddingHorizontal: 4, textAlign: "right" }}>Your free week has been used. Each host gets one.</T> : null}
        </Rise> : null}

        <Rise index={2} style={{ gap: 8 }}>
          <Panel>
            {has ? <Row first onPress={() => void billing.manage()} left={<CreditCard size={18} color={c.ink} />}
              title={`Change or cancel in ${store}`} meta={<T kind="label" muted>Cancel any time before it renews</T>} /> : null}
            <Row first={!has} onPress={() => void restore()} left={<RotateCcw size={18} color={c.ink} />}
              title="Restore a plan" meta={<T kind="label" muted>Bought on another phone</T>}
              right={busy === "restore" ? <T kind="label" muted>Looking…</T> : null} />
          </Panel>
          <T kind="note" muted style={{ paddingHorizontal: 4 }}>{billing.mode === "demo"
            ? "This is the sample build. Nothing is charged and no store is asked."
            : `Billed monthly through ${store}. Housemates you invite never pay.`}</T>
        </Rise>
      </Pad>
    </Body>
  </View>;
}
