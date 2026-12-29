import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Linking, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import { type Backend, type DeclinedInvite, type MyInvite, routedBackend, serverBackend } from "./lib/backend";
import { dataUrlFromAuth, neonCall } from "./lib/neon";
import { forgetPhone } from "./lib/reminders";
import { sessionStore } from "./lib/sessionStore";
import { demoBackend } from "./lib/demo";
import {
  feed, needs, oweTotals, owedTotals, recorded, settle, waiting,
  type FeedItem, type Need, type Recorded, type Settle, type Totals, type Waiting,
} from "./lib/derive";
import { requestId, todayIso } from "./lib/format";
import { usePrefs } from "./prefs";
import { useReceipts } from "./receipts";
import { parseBillItems, type BillItems } from "./lib/billItems";
import { OUTBOX_STORE, enqueue, flush, isNetworkError, ownQueue, parseOutbox, queuedPhotos, retryAfter, toSend, turnedDown, type Queued } from "./lib/outbox";
import { OWNER_STORE, someoneElse } from "./lib/thisPhone";
import { useOpening } from "./opening/store";
import type { PayLink, PayLinkInput, PayProvider } from "./lib/payLinks";
import { EMPTY_JOIN, type JoinCode, type JoinCodeKind, type JoinMode, type JoinState } from "./lib/joinCodes";
import type { Commune, Snapshot, User } from "./lib/types";

/**
 * Where the app gets its data.
 * - EXPO_PUBLIC_NEON_AUTH_URL: Commune's real accounts on hosted Neon. The
 *   Data API address is worked out from it unless EXPO_PUBLIC_NEON_DATA_API_URL
 *   says otherwise. EXPO_PUBLIC_COMMUNE_SITE is the website Neon Auth trusts
 *   (https://app.ourcommune.io unless set). These are addresses, never secrets.
 * - EXPO_PUBLIC_COMMUNE_API: a server that speaks the local API's routes
 *   ("same-origin" for a web build served next to it), for development.
 * - Neither: Maya's demo data, on the phone only.
 */
export function chooseBackend(): Backend {
  const authUrl = process.env.EXPO_PUBLIC_NEON_AUTH_URL?.trim();
  if (authUrl) {
    const dataUrl = process.env.EXPO_PUBLIC_NEON_DATA_API_URL?.trim() || dataUrlFromAuth(authUrl);
    if (!dataUrl) throw new Error("EXPO_PUBLIC_NEON_AUTH_URL is not a Neon Auth address");
    return routedBackend(neonCall({
      authUrl, dataUrl, site: process.env.EXPO_PUBLIC_COMMUNE_SITE?.trim() || "https://app.ourcommune.io",
      store: sessionStore, ownCookies: Platform.OS !== "web", emailUrl: process.env.EXPO_PUBLIC_COMMUNE_EMAIL_URL?.trim() || undefined,
    }), {
      // WhatsApp needs Commune's business number and the webhook that reads its messages first.
      code: true, password: true, number: false, whatsapp: false,
      // Each needs its keys in Neon Auth and a return page on the website first.
      apple: process.env.EXPO_PUBLIC_APPLE_SIGN_IN === "true", google: process.env.EXPO_PUBLIC_GOOGLE_SIGN_IN === "true",
    });
  }
  const base = process.env.EXPO_PUBLIC_COMMUNE_API?.trim();
  return base ? serverBackend(base) : demoBackend();
}

/** Coming back to the app asks for what changed, but not more often than this. */
const FRESH_FOR_MS = 5_000;

type Status = "starting" | "signed-out" | "loading" | "ready" | "error";

type App = {
  backend: Backend;
  status: Status;
  error: string;
  user: User | null;
  today: string;
  communes: Commune[];
  snapshots: Snapshot[];
  current: Snapshot | undefined;
  setCurrent(communeId: string): void;
  snapshotOf(communeId: string): Snapshot | undefined;
  needs: Need[];
  waiting: Waiting[];
  recorded: Recorded[];
  settle: Settle;
  owe: Totals;
  owed: Totals;
  feed: FeedItem[];
  refresh(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** Deletes the account for good, and everything this phone keeps for it. */
  deleteAccount(): Promise<void>;
  /** "queued" when there is no signal: it is saved on the phone and sends when back online. */
  reportPayment(communeId: string, shareId: string, amountMinor: number, sentOn: string, reference: string | null, label?: string): Promise<"sent" | "queued">;
  resolveReport(communeId: string, reportId: string, decision: "confirm" | "decline", note?: string): Promise<void>;
  withdrawReport(communeId: string, reportId: string): Promise<void>;
  /** Returns the completion's id, for Undo. */
  completeTask(communeId: string, operationId: string, expectedDate: string, doneBy?: "me" | "assignee"): Promise<string | null>;
  undoCompletion(communeId: string, occurrenceId: string): Promise<void>;
  /** "I'll do it" on a chore nobody has yet. */
  claimTask(communeId: string, operationId: string, expectedDate: string): Promise<void>;
  /** Adds a bill. Receipt photos, given by their addresses on this phone (every part of a long receipt), are kept with it, and so is who had what for a bill split by item. */
  addExpense(communeId: string, input: Parameters<Backend["addExpense"]>[1], receiptUris?: string[] | null, items?: BillItems | null): Promise<"sent" | "queued">;
  /** False with no signal. */
  online: boolean;
  /** Records made offline, waiting to send. */
  outbox: Queued[];
  /** Waiting records the server said no to, with its reason, until they have been shown. */
  refused: Array<{ label: string; reason: string }>;
  clearRefused(): void;
  /** True while the outbox is sending. */
  sending: boolean;
  nudge(communeId: string, shareId: string): Promise<void>;
  /** Marks what you've now seen as read, so the bell stops showing new. */
  markAllRead(): Promise<void>;
  myPayLinks: PayLink[] | null;
  loadMyPayLinks(): Promise<void>;
  savePayLink(provider: PayProvider, input: PayLinkInput): Promise<void>;
  removePayLink(provider: PayProvider): Promise<void>;
  setPreferredPayLink(provider: PayProvider | null): Promise<void>;
  /** An admin links a commune's WhatsApp group, or removes it with "". */
  setChatLink(communeId: string, link: string): Promise<string>;
  /**
   * Opens one of their apps to pay a share (or several, ids joined by commas), remembering it, so that coming
   * back to Commune asks whether the payment went (see PayReturn).
   */
  openPayLink(shareId: string, provider: string, href: string): void;
  /** The share whose payee's app was opened last, until it is asked about. */
  payingAway: { shareId: string; provider: string } | null;
  clearPayingAway(): void;
  /** Join codes and who is waiting, for each commune you're an admin of. */
  joins: Record<string, JoinState>;
  joinOf(communeId: string): JoinState;
  /** Everyone waiting for an admin, across your communes. */
  joinWaiting: Array<{ communeId: string; communeName: string; request: JoinState["requests"][number] }>;
  /** Invitations that reached you because the sender had your number. */
  myInvites: MyInvite[];
  /** The ones you said no to in the last 30 days. */
  declinedInvites: DeclinedInvite[];
  acceptMyInvite(invite: { id: string }): Promise<void>;
  restoreMyInvite(invite: { id: string }): Promise<void>;
  declineMyInvite(invite: MyInvite): Promise<void>;
  setJoinMode(communeId: string, mode: JoinMode): Promise<void>;
  makeJoinCode(communeId: string, kind: JoinCodeKind): Promise<JoinCode>;
  revokeJoinCode(communeId: string, codeId: string): Promise<void>;
  decideJoinRequest(communeId: string, requestId: string, decision: "approve" | "decline"): Promise<void>;
};

const Context = createContext<App | null>(null);

export function AppProvider({ children, backend: given }: { children: ReactNode; backend?: Backend }) {
  const backend = useMemo(() => given ?? chooseBackend(), [given]);
  const [status, setStatus] = useState<Status>("starting");
  const [error, setError] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const prefs = usePrefs();
  const { displayName } = prefs;
  const opening = useOpening();
  // Read through a ref: keeping a photo redraws the receipts list, which must not restart the effects below.
  const receiptsNow = useReceipts();
  const receiptsRef = useRef(receiptsNow);
  receiptsRef.current = receiptsNow;
  const [communes, setCommunes] = useState<Commune[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [payingAway, setPayingAway] = useState<{ shareId: string; provider: string } | null>(null);
  const [myPayLinks, setMyPayLinks] = useState<PayLink[] | null>(null);
  const [joins, setJoins] = useState<Record<string, JoinState>>({});
  const [myInvites, setMyInvites] = useState<MyInvite[]>([]);
  const [declinedInvites, setDeclinedInvites] = useState<DeclinedInvite[]>([]);
  const [today, setToday] = useState(todayIso());
  const userRef = useRef<User | null>(null);
  const [online, setOnline] = useState(true);
  const [outbox, setOutbox] = useState<Queued[]>([]);
  const [sending, setSending] = useState(false);
  const outboxRef = useRef<Queued[]>([]);
  const keepOutbox = useCallback((next: Queued[]) => {
    outboxRef.current = next;
    setOutbox(next);
    AsyncStorage.setItem(OUTBOX_STORE, JSON.stringify(next)).catch(() => undefined);
  }, []);

  const loadAll = useCallback(async (viewer: User) => {
    setStatus((value) => (value === "ready" ? value : "loading"));
    const list = await backend.communes();
    const loaded = await Promise.all(list.map((commune) => backend.snapshot(commune)));
    // Join codes matter only to admins; a server without them leaves this empty.
    const joinList = await Promise.all(list.filter((commune) => commune.role === "admin")
      .map(async (commune) => [commune.id, await backend.joinState(commune.id).catch(() => EMPTY_JOIN)] as const));
    setJoins(Object.fromEntries(joinList));
    // A server without these yet leaves the list empty.
    const [asked, declined] = await Promise.all([backend.myInvites().catch(() => []), backend.declinedInvites().catch(() => [])]);
    setMyInvites(asked); setDeclinedInvites(declined);
    setCommunes(list);
    setSnapshots(loaded);
    setToday(todayIso());
    setCurrentId((value) => (value && list.some((commune) => commune.id === value) ? value : list[0]?.id ?? null));
    userRef.current = viewer;
    setStatus("ready");
  }, [backend]);

  const askedAt = useRef(0);
  const refresh = useCallback(async () => {
    askedAt.current = Date.now();
    try {
      setError("");
      const viewer = await backend.me();
      setUser(viewer);
      if (!viewer) { setStatus("signed-out"); return; }
      await loadAll(viewer);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong.");
      setStatus((value) => (value === "ready" ? value : "error"));
    }
  }, [backend, loadAll]);

  useEffect(() => { void refresh(); }, [refresh]);

  /** Counts the times the outbox has been asked to try again. */
  const [sendAgain, setSendAgain] = useState(0);
  // Other people change things while Commune is in the background, so coming back to it looks again.
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    const back = AppState.addEventListener("change", (state) => {
      if (state !== "active" || Date.now() - askedAt.current < FRESH_FOR_MS) return;
      if (statusRef.current === "ready" || statusRef.current === "error") void refresh();
      setSendAgain((n) => n + 1);
    });
    return () => back.remove();
  }, [refresh]);

  // A different account on this phone starts without the last person's photo, covers, receipts and unfinished set-up.
  // A request to join stays: it names its account, and only shows to them.
  const accountId = backend.mode === "server" ? user?.id ?? null : null;
  const phoneRef = useRef({ prefs, opening });
  phoneRef.current = { prefs, opening };
  const phoneRead = prefs.loaded && opening.loaded;
  /** The account this phone's own things now belong to. Nothing is sent before then, so a sent bill's photo stays with its owner. */
  const [phoneOf, setPhoneOf] = useState<string | null>(null);
  useEffect(() => {
    if (!accountId || !phoneRead) return;
    AsyncStorage.getItem(OWNER_STORE).then(async (owner) => {
      if (owner === accountId) return;
      await receiptsRef.current.changeHands(owner, accountId);
      if (someoneElse(owner, accountId)) {
        phoneRef.current.prefs.forgetPerson();
        phoneRef.current.opening.save({ storyId: null, communeId: null, trialStart: null, plan: null, storyCardClosed: false, bills: [] });
      }
      await AsyncStorage.setItem(OWNER_STORE, accountId);
    }).catch(() => undefined).finally(() => setPhoneOf(accountId));
  }, [accountId, phoneRead]);

  // Records saved with no signal survive the app closing.
  useEffect(() => {
    AsyncStorage.getItem(OUTBOX_STORE).then((raw) => {
      const saved = parseOutbox(raw);
      if (saved.length) { outboxRef.current = saved; setOutbox(saved); }
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const stop = NetInfo.addEventListener((state) => {
      setOnline(state.isConnected !== false && state.isInternetReachable !== false);
    });
    // In a browser NetInfo only hears connection-type changes, so also listen for going on and off line.
    if (Platform.OS !== "web" || typeof window === "undefined") return stop;
    const change = () => setOnline(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => { stop(); window.removeEventListener("online", change); window.removeEventListener("offline", change); };
  }, []);

  // Back online: send what waited, oldest first, each once. What didn't get
  // through is tried again after a while, and when the app comes back into view.
  const flushing = useRef(false);
  const tries = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (retry.current) clearTimeout(retry.current); }, []);
  useEffect(() => {
    const mine = toSend(ownQueue(outboxRef.current, user?.id));
    if (!online || !outbox.length || !mine.length || flushing.current || (accountId && phoneOf !== accountId)) return;
    flushing.current = true;
    if (retry.current) { clearTimeout(retry.current); retry.current = null; }
    setSending(true);
    void flush(mine, (item) => item.kind === "report"
      ? backend.reportPayment(item.shareId, item.input)
      : backend.addExpense(item.communeId, item.input).then((expenseId) => { const photos = queuedPhotos(item); if (photos.length) receiptsRef.current.attach(expenseId, photos); const kept = parseBillItems(item.items); if (kept) receiptsRef.current.attachItems(expenseId, kept); })).then(async (result) => {
      // A bill the server refused leaves no photo behind.
      for (const { item } of result.failed) if (queuedPhotos(item).length) receiptsRef.current.drop(queuedPhotos(item));
      const sent = new Set(result.sent.map((item) => item.id));
      const no = new Map(result.failed.map(({ item, cause }) => [item.id, failure(cause, "Commune said no.")]));
      if (sent.size || no.size) keepOutbox(outboxRef.current.filter((item) => !sent.has(item.id)).map((item) => (no.has(item.id) ? { ...item, refused: no.get(item.id) } : item)));
      tries.current = result.left.length ? tries.current + 1 : 0;
      if (result.sent.length || result.failed.length) await refresh();
    }).finally(() => {
      flushing.current = false;
      setSending(false);
      // Anything recorded meanwhile goes straight away; what couldn't be sent waits its turn.
      if (toSend(outboxRef.current).length) retry.current = setTimeout(() => setSendAgain((n) => n + 1), tries.current ? retryAfter(tries.current - 1) : 0);
    });
  }, [online, outbox, user, backend, keepOutbox, refresh, accountId, phoneOf, sendAgain]);

  // A command changes one commune; reload just that one.
  const reload = useCallback(async (communeId: string) => {
    const commune = communes.find((item) => item.id === communeId);
    if (!commune) return;
    const fresh = await backend.snapshot(commune);
    setSnapshots((list) => list.map((item) => (item.commune.id === communeId ? fresh : item)));
  }, [backend, communes]);

  const keepJoin = useCallback((communeId: string, state: JoinState) => setJoins((all) => ({ ...all, [communeId]: state })), []);

  // Kept stable so screens can load it from an effect without looping.
  const loadMyPayLinks = useCallback(async () => { setMyPayLinks(await backend.myPayLinks()); }, [backend]);

  const value = useMemo<App>(() => {
    const viewerId = user?.id ?? "";
    const clearAccount = () => {
      setUser(null); setCommunes([]); setSnapshots([]); setMyPayLinks(null); setCurrentId(null); setJoins({}); setMyInvites([]); setDeclinedInvites([]);
      setStatus("signed-out");
    };
    const owing = needs(snapshots, viewerId, today);
    const owed = waiting(snapshots, viewerId, today);
    return {
      backend, status, error, today, communes, snapshots,
      // The sample account's name can't be changed, so one chosen in Edit profile is shown over it on this phone.
      user: user && displayName && backend.mode === "demo" ? { ...user, name: displayName } : user,
      current: snapshots.find((item) => item.commune.id === currentId) ?? snapshots[0],
      setCurrent: setCurrentId,
      snapshotOf: (communeId) => snapshots.find((item) => item.commune.id === communeId),
      needs: owing,
      waiting: owed,
      recorded: recorded(snapshots, viewerId),
      settle: settle(owing, owed),
      owe: oweTotals(owing),
      owed: owedTotals(owed),
      feed: feed(snapshots, viewerId),
      refresh,
      async signIn(email, password) {
        setError("");
        const viewer = await backend.signIn(email, password);
        setUser(viewer);
        await loadAll(viewer);
      },
      async signOut() {
        // Alerts stop with it. A phone with no signal still signs out: the next person on it takes its place.
        await Promise.race([forgetPhone(backend).catch(() => undefined), new Promise((done) => setTimeout(done, 3000))]);
        await backend.signOut();
        clearAccount();
      },
      async deleteAccount() {
        await backend.deleteAccount();
        const waitingToSend = new Set(ownQueue(outboxRef.current, viewerId).map((item) => item.id));
        for (const item of outboxRef.current) if (waitingToSend.has(item.id)) receiptsRef.current.drop(queuedPhotos(item));
        keepOutbox(outboxRef.current.filter((item) => !waitingToSend.has(item.id)));
        receiptsRef.current.forgetAll();
        phoneRef.current.prefs.forgetPerson();
        AsyncStorage.removeItem(OWNER_STORE).catch(() => undefined);
        clearAccount();
      },
      async reportPayment(communeId, shareId, amountMinor, sentOn, reference, label = "") {
        const input = { amountMinor, sentOn, reference, requestId: requestId() };
        const save = () => { keepOutbox(enqueue(outboxRef.current, { id: input.requestId, account: viewerId, kind: "report", communeId, shareId, input, label })); return "queued" as const; };
        if (!online) return save();
        try { await backend.reportPayment(shareId, input); } catch (cause) { if (isNetworkError(cause)) return save(); throw cause; }
        await reload(communeId);
        return "sent";
      },
      async resolveReport(communeId, reportId, decision, note) {
        await backend.resolveReport(reportId, decision, requestId(), note);
        await reload(communeId);
      },
      async withdrawReport(communeId, reportId) {
        await backend.withdrawReport(reportId);
        await reload(communeId);
      },
      async completeTask(communeId, operationId, expectedDate, doneBy) {
        const occurrenceId = await backend.completeTask(operationId, { expectedDate, today: todayIso(), requestId: requestId(), ...(doneBy ? { doneBy } : {}) });
        await reload(communeId);
        return occurrenceId;
      },
      async claimTask(communeId, operationId, expectedDate) {
        await backend.claimTask(operationId, { toMemberId: user!.id, expectedDate, today: todayIso(), requestId: requestId() });
        await reload(communeId);
      },
      async undoCompletion(communeId, occurrenceId) {
        await backend.undoCompletion(occurrenceId);
        await reload(communeId);
      },
      async addExpense(communeId, given, receiptUris, items) {
        const input = { ...given, requestId: given.requestId ?? requestId() };
        // The photos are copied into the app's own folder first, so they are still there if the bill has to wait for a signal.
        const receipts = receiptsRef.current;
        const receipt = receiptUris?.length ? receipts.keep(receiptUris, input.requestId) : null;
        const save = () => { keepOutbox(enqueue(outboxRef.current, { id: input.requestId, account: viewerId, kind: "expense", communeId, input, label: input.title, ...(receipt ? { receipt } : {}), ...(items ? { items } : {}) })); return "queued" as const; };
        if (!online) return save();
        let expenseId: string;
        try { expenseId = await backend.addExpense(communeId, input); } catch (cause) {
          if (isNetworkError(cause)) return save();
          if (receipt) receipts.drop(receipt);
          throw cause;
        }
        if (receipt) receipts.attach(expenseId, receipt);
        if (items) receipts.attachItems(expenseId, items);
        await reload(communeId);
        return "sent";
      },
      online,
      outbox: toSend(ownQueue(outbox, viewerId)),
      refused: turnedDown(ownQueue(outbox, viewerId)),
      clearRefused() {
        const told = new Set(ownQueue(outboxRef.current, viewerId).filter((item) => item.refused != null).map((item) => item.id));
        keepOutbox(outboxRef.current.filter((item) => !told.has(item.id)));
      },
      sending,
      async nudge(communeId, shareId) {
        await backend.nudge(shareId, requestId());
        await reload(communeId);
      },
      async markAllRead() {
        const unread = snapshots.flatMap((item) => item.notifications.filter((note) => !note.readAt).map((note) => ({ communeId: item.commune.id, id: note.id })));
        if (!unread.length) return;
        for (const note of unread) await backend.markRead(note.id);
        await Promise.all([...new Set(unread.map((note) => note.communeId))].map((communeId) => reload(communeId)));
      },
      myPayLinks,
      loadMyPayLinks,
      async savePayLink(provider, input) {
        setMyPayLinks(await backend.savePayLink(provider, input));
        await Promise.all(snapshots.map((item) => reload(item.commune.id)));
      },
      async removePayLink(provider) {
        setMyPayLinks(await backend.removePayLink(provider));
        await Promise.all(snapshots.map((item) => reload(item.commune.id)));
      },
      async setPreferredPayLink(provider) {
        setMyPayLinks(await backend.setPreferredPayLink(provider));
        await Promise.all(snapshots.map((item) => reload(item.commune.id)));
      },
      async setChatLink(communeId, link) {
        const stored = await backend.setChatLink(communeId, link);
        setCommunes((list) => list.map((item) => (item.id === communeId ? { ...item, chatLink: stored } : item)));
        await reload(communeId);
        return stored;
      },
      openPayLink(shareId, provider, href) {
        setPayingAway({ shareId, provider });
        void Linking.openURL(href).catch(() => setPayingAway(null));
      },
      payingAway,
      clearPayingAway() { setPayingAway(null); },
      joins,
      joinOf: (communeId) => joins[communeId] ?? EMPTY_JOIN,
      joinWaiting: snapshots.flatMap((item) => (joins[item.commune.id]?.requests ?? [])
        .map((request) => ({ communeId: item.commune.id, communeName: item.commune.name, request }))),
      myInvites,
      declinedInvites,
      async acceptMyInvite(invite) {
        const communeId = await backend.acceptMyInvite(invite.id);
        await refresh();
        setCurrentId(communeId);
      },
      async declineMyInvite(invite) {
        await backend.declineMyInvite(invite.id);
        setMyInvites((list) => list.filter((item) => item.id !== invite.id));
        setDeclinedInvites(await backend.declinedInvites().catch(() => []));
      },
      async restoreMyInvite(invite) {
        await backend.restoreMyInvite(invite.id);
        const [asked, declined] = await Promise.all([backend.myInvites(), backend.declinedInvites()]);
        setMyInvites(asked); setDeclinedInvites(declined);
      },
      async setJoinMode(communeId, mode) { keepJoin(communeId, await backend.setJoinMode(communeId, mode)); },
      async makeJoinCode(communeId, kind) {
        const code = await backend.createJoinCode(communeId, kind, requestId());
        keepJoin(communeId, await backend.joinState(communeId));
        return code;
      },
      async revokeJoinCode(communeId, codeId) {
        await backend.revokeJoinCode(codeId);
        keepJoin(communeId, await backend.joinState(communeId));
      },
      async decideJoinRequest(communeId, id, decision) {
        keepJoin(communeId, await backend.decideJoinRequest(id, decision));
        // An approved person is now a member.
        if (decision === "approve") await reload(communeId);
      },
    };
  }, [backend, status, error, user, displayName, today, communes, snapshots, currentId, myPayLinks, payingAway, refresh, loadAll, reload, loadMyPayLinks, online, outbox, sending, keepOutbox, joins, keepJoin, myInvites, declinedInvites]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp(): App {
  const value = useContext(Context);
  if (!value) throw new Error("useApp needs AppProvider");
  return value;
}

/** A plain message from any failure, for showing under a button. */
export function failure(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}
