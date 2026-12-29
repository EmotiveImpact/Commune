/**
 * Paying for Commune: the host's plan, the free week, buying, restoring and
 * managing it.
 *
 * With a RevenueCat key in the build (EXPO_PUBLIC_REVENUECAT_IOS_KEY for the
 * App Store, EXPO_PUBLIC_REVENUECAT_ANDROID_KEY for Google Play, or
 * EXPO_PUBLIC_REVENUECAT_TEST_KEY for RevenueCat's Test Store) purchases go
 * through the store's own payment sheet and RevenueCat keeps the receipt.
 * Signed in to a real account, the store customer is that account's id, so
 * the plan follows the person to another phone and to the web, and
 * RevenueCat's webhook tells Commune's database (migration 0049).
 *
 * Without a key, the sample build has a pretend store: the same screens,
 * and nothing is charged. A build on real accounts has no plans to sell until
 * it has a key, so it is "closed": the opening leaves out the plan steps and
 * Your plan says so. Nobody is shown a pretend purchase on a real account.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Linking, Platform } from "react-native";
import { addDays, todayIso } from "./lib/format";
import { demoPlan } from "./lib/demoPlan";
import {
  NO_PLAN, PLAN_LIST, TRIAL_DAYS, isPlanId, offeringFor, planById, planFromEntitlements,
  type EntitlementLike, type PlanId, type PlanState,
} from "./lib/plans";
import { useApp } from "./state";
import type { INTRO_ELIGIBILITY_STATUS } from "react-native-purchases";

// The store package's codes, written out so the package itself loads only in
// builds with a key (an older app without its native part never loads it).
const INELIGIBLE = 1; // INTRO_ELIGIBILITY_STATUS_INELIGIBLE
const CANCELLED = "1"; // PURCHASE_CANCELLED_ERROR
const PENDING = "20"; // PAYMENT_PENDING_ERROR

export type Offer = {
  plan: PlanId;
  /** The store's own price text, such as "£4.99", in the buyer's currency. */
  price: string;
  /** Days free before the first charge, or null when this person has had their week. */
  trialDays: number | null;
};

export type BuyResult = "bought" | "cancelled" | "pending" | "failed";

type Billing = {
  /** "store": real App Store, Google Play or Test Store purchases. "demo": the pretend store. "closed": real accounts, with no store yet. */
  mode: "store" | "demo" | "closed";
  ready: boolean;
  /** Whether the store has answered with this person's plan and its own prices. Never so in the pretend store. */
  loaded: boolean;
  state: PlanState;
  offers: Offer[];
  /** Whether this host's one free week is used, on any account or phone. */
  trialUsed: boolean;
  buy(plan: PlanId): Promise<BuyResult>;
  restore(): Promise<PlanState>;
  /** Opens the store's own page for changing or cancelling the plan. */
  manage(): Promise<void>;
  refresh(): Promise<void>;
};

const DEMO_KEY = "commune.demoPlan.v1";

function storeKey(): string | null {
  const ios = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY?.trim();
  const android = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY?.trim();
  const test = process.env.EXPO_PUBLIC_REVENUECAT_TEST_KEY?.trim();
  if (Platform.OS === "ios" && ios) return ios;
  if (Platform.OS === "android" && android) return android;
  return test || null;
}

/** Store list prices before the store answers, and in the sample build. */
const listOffers = (trialUsed: boolean): Offer[] =>
  PLAN_LIST.map((p) => ({ plan: p.id, price: `£${p.gbp}`, trialDays: trialUsed ? null : TRIAL_DAYS }));

const Context = createContext<Billing | null>(null);

/** Real accounts before the store is set up: no plan, and none to buy. */
const CLOSED: Billing = {
  mode: "closed", ready: true, loaded: false, state: NO_PLAN, offers: [], trialUsed: false,
  buy: async () => "failed", restore: async () => NO_PLAN, manage: async () => undefined, refresh: async () => undefined,
};

export function BillingProvider({ children }: { children: ReactNode }) {
  const key = useMemo(storeKey, []);
  const { backend } = useApp();
  if (key) return <StoreBilling apiKey={key}>{children}</StoreBilling>;
  return backend.mode === "server" ? <Context.Provider value={CLOSED}>{children}</Context.Provider> : <DemoBilling>{children}</DemoBilling>;
}

export function useBilling(): Billing {
  const billing = useContext(Context);
  if (!billing) throw new Error("useBilling needs BillingProvider");
  return billing;
}

/* ---------- the pretend store ---------- */

function DemoBilling({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PlanState>(demoPlan.get());
  const [used, setUsed] = useState(demoPlan.weekUsed());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(DEMO_KEY).then((raw) => {
      const saved = raw ? JSON.parse(raw) as { state?: PlanState; used?: boolean } : null;
      if (saved?.state && (saved.state.plan === null || isPlanId(saved.state.plan))) {
        demoPlan.restore(saved.state, saved.used === true);
        setState(saved.state);
        setUsed(saved.used === true);
      }
    }).catch(() => undefined).finally(() => setReady(true));
  }, []);
  const keep = useCallback((next: PlanState) => {
    demoPlan.set(next);
    setState(next);
    setUsed(demoPlan.weekUsed());
    AsyncStorage.setItem(DEMO_KEY, JSON.stringify({ state: next, used: demoPlan.weekUsed() })).catch(() => undefined);
  }, []);
  const value = useMemo<Billing>(() => ({
    mode: "demo",
    ready,
    loaded: false,
    state,
    offers: listOffers(used),
    trialUsed: used,
    async buy(plan) {
      await new Promise((r) => setTimeout(r, 900));
      const trial = !used;
      keep({ status: trial ? "trial" : "active", plan, endsOn: addDays(todayIso(), trial ? TRIAL_DAYS : 30), inTrial: trial, store: "demo" });
      return "bought";
    },
    async restore() { return state; },
    async manage() {
      // Nothing to manage in the pretend store; cancelling keeps the plan to its last day.
      if (state.status === "trial" || state.status === "active") keep({ ...state, status: "ending" });
      else if (state.status === "ending") keep({ ...state, status: state.inTrial ? "trial" : "active" });
    },
    async refresh() { /* nothing to fetch */ },
  }), [ready, state, used, keep]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/* ---------- RevenueCat ---------- */

type RC = typeof import("react-native-purchases").default;
type Pkg = import("react-native-purchases").PurchasesPackage;
type Info = import("react-native-purchases").CustomerInfo;

const fromInfo = (info: Info) => planFromEntitlements(info.entitlements.all as unknown as Record<string, EntitlementLike>);

function StoreBilling({ apiKey, children }: { apiKey: string; children: ReactNode }) {
  const { user, backend } = useApp();
  const rc = useRef<RC | null>(null);
  const packages = useRef(new Map<PlanId, Pkg>());
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [state, setState] = useState<PlanState>(NO_PLAN);
  const [offers, setOffers] = useState<Offer[]>(listOffers(false));
  const [trialUsed, setTrialUsed] = useState(false);
  const [manageUrl, setManageUrl] = useState<string | null>(null);

  // Configure once. The package is loaded only in builds that have a key.
  useEffect(() => {
    let live = true;
    (async () => {
      const Purchases = (await import("react-native-purchases")).default;
      Purchases.configure({ apiKey });
      rc.current = Purchases;
      Purchases.addCustomerInfoUpdateListener((info) => { if (live) { setState(fromInfo(info)); setManageUrl(info.managementURL); } });
      if (live) setReady(true);
    })().catch((error) => console.warn("Store set-up failed", error));
    return () => { live = false; };
  }, [apiKey]);

  const load = useCallback(async () => {
    const Purchases = rc.current;
    if (!Purchases) return;
    // Commune's own record of the free week, when signed in to a real account.
    const used = backend.mode === "server" && user ? await backend.myPlan().then((r) => r.trialUsed, () => false) : false;
    setTrialUsed(used);
    const info = await Purchases.getCustomerInfo();
    setState(fromInfo(info));
    setManageUrl(info.managementURL);
    const all = await Purchases.getOfferings();
    const id = offeringFor(used, Object.keys(all.all));
    const offering = id ? all.all[id] : all.current;
    if (!offering) return;
    const found = new Map<PlanId, Pkg>();
    for (const pkg of offering.availablePackages) {
      const plan = PLAN_LIST.find((p) => pkg.product.identifier === p.product || pkg.product.identifier.startsWith(`${p.product}:`));
      if (plan) found.set(plan.id, pkg);
    }
    packages.current = found;
    // The store decides the free week too: one per store account.
    let eligible: Record<string, { status: INTRO_ELIGIBILITY_STATUS }> = {};
    if (Platform.OS === "ios") eligible = await Purchases.checkTrialOrIntroductoryPriceEligibility([...found.values()].map((p) => p.product.identifier)).catch(() => ({}));
    const next = PLAN_LIST.flatMap((p): Offer[] => {
      const pkg = found.get(p.id);
      if (!pkg) return [];
      const intro = pkg.product.introPrice;
      const freeDays = intro && intro.price === 0 ? (intro.periodUnit === "WEEK" ? 7 * intro.periodNumberOfUnits : intro.periodUnit === "DAY" ? intro.periodNumberOfUnits : null) : null;
      const storeSaysNo = eligible[pkg.product.identifier]?.status === INELIGIBLE;
      return [{ plan: p.id, price: pkg.product.priceString, trialDays: used || storeSaysNo ? null : freeDays }];
    });
    if (next.length) { setOffers(next); setLoaded(true); }
  }, [backend, user]);

  // The store customer is the signed-in account, so the plan follows the person.
  useEffect(() => {
    const Purchases = rc.current;
    if (!ready || !Purchases) return;
    (async () => {
      if (backend.mode === "server" && user) await Purchases.logIn(user.id);
      else if (!(await Purchases.isAnonymous())) await Purchases.logOut();
      await load();
    })().catch((error) => console.warn("Store sign-in failed", error));
  }, [ready, user, backend.mode, load]);

  const value = useMemo<Billing>(() => ({
    mode: "store",
    ready,
    loaded,
    state,
    offers,
    trialUsed,
    async buy(plan) {
      const Purchases = rc.current;
      const pkg = packages.current.get(plan);
      if (!Purchases || !pkg) return "failed";
      try {
        const result = await Purchases.purchasePackage(pkg);
        setState(fromInfo(result.customerInfo));
        return "bought";
      } catch (error) {
        const e = error as { userCancelled?: boolean; code?: string };
        if (e.userCancelled || e.code === CANCELLED) return "cancelled";
        // Ask to Buy and some payment methods finish later; the listener picks it up.
        if (e.code === PENDING) return "pending";
        console.warn("Purchase failed", error);
        return "failed";
      }
    },
    async restore() {
      const Purchases = rc.current;
      if (!Purchases) return state;
      const next = fromInfo(await Purchases.restorePurchases());
      setState(next);
      return next;
    },
    async manage() {
      const Purchases = rc.current;
      if (Platform.OS === "ios" || Platform.OS === "android") {
        if (Purchases) { await Purchases.showManageSubscriptions(); return; }
      }
      if (manageUrl) await Linking.openURL(manageUrl);
    },
    refresh: load,
  }), [ready, loaded, state, offers, trialUsed, manageUrl, load]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The plan's name and the store's price for it. */
export function offerFor(offers: Offer[], plan: PlanId): Offer {
  return offers.find((o) => o.plan === plan) ?? { plan, price: `£${planById(plan).gbp}`, trialDays: TRIAL_DAYS };
}
