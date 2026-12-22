import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * What the opening flow keeps on this phone: whether it has been played,
 * which stories were seen (so none repeats), and what the story card and
 * free week card on Home need.
 */
export type OpeningSaved = {
  done: boolean;
  seen: string[];
  /** The story the person saw, for the story card on an empty Home. */
  storyId: string | null;
  /** The commune made at the end of the opening. */
  communeId: string | null;
  /** The day the free week started (yyyy-mm-dd), and the plan picked. */
  trialStart: string | null;
  plan: string | null;
  /** The story card was closed. */
  storyCardClosed: boolean;
  /** Bills picked while setting up, listed on Home until each has an amount. */
  bills: string[];
  /** Signed out on this phone: the opening shows again and its end signs in. */
  signedOut: boolean;
  /** The commune they asked to join and haven't heard back from. */
  asked: Asked | null;
};

/** A request to join with a code, kept so Home can say who they are waiting for. */
export type Asked = {
  token: string;
  communeName: string;
  /** When they asked, as an ISO time. */
  at: string;
  /** The account that asked, so nobody else signing in on this phone sees it. */
  account: string;
  /** An admin said no. Kept until they close it. */
  refused?: boolean;
};

/** Where a request stands, from the code's preview and the communes they are in. */
export function askedNow(asked: Asked, preview: { alreadyMember: boolean; waiting: boolean } | null, communeNames: string[]): "waiting" | "in" | "refused" {
  // A code can stop working while the request still waits, so no preview is no answer.
  if (!preview) return communeNames.includes(asked.communeName) ? "in" : "waiting";
  return preview.alreadyMember ? "in" : preview.waiting ? "waiting" : "refused";
}

const KEY = "commune.opening.v1";
const EMPTY: OpeningSaved = { done: false, seen: [], storyId: null, communeId: null, trialStart: null, plan: null, storyCardClosed: false, bills: [], signedOut: false, asked: null };

function readAsked(v: Partial<Asked> | null | undefined): Asked | null {
  return v && [v.token, v.communeName, v.at, v.account].every((x) => typeof x === "string" && x) ? v as Asked : null;
}

export function readOpening(raw: string | null): OpeningSaved {
  if (!raw) return EMPTY;
  try {
    const v = JSON.parse(raw) as Partial<OpeningSaved>;
    return {
      done: !!v.done,
      seen: Array.isArray(v.seen) ? v.seen.filter((x): x is string => typeof x === "string").slice(-40) : [],
      storyId: typeof v.storyId === "string" ? v.storyId : null,
      communeId: typeof v.communeId === "string" ? v.communeId : null,
      trialStart: typeof v.trialStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trialStart) ? v.trialStart : null,
      plan: typeof v.plan === "string" ? v.plan : null,
      storyCardClosed: !!v.storyCardClosed,
      bills: Array.isArray(v.bills) ? v.bills.filter((x): x is string => typeof x === "string").slice(0, 12) : [],
      signedOut: !!v.signedOut,
      asked: readAsked(v.asked),
    };
  } catch { return EMPTY; }
}

type Opening = OpeningSaved & { loaded: boolean; save(patch: Partial<OpeningSaved>): void };
const Context = createContext<Opening>({ ...EMPTY, loaded: false, save: () => undefined });

export function OpeningProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<OpeningSaved>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(KEY).then((raw) => { if (live) setSaved(readOpening(raw)); }).catch(() => undefined).finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);
  const save = useCallback((patch: Partial<OpeningSaved>) => {
    setSaved((now) => {
      const next = { ...now, ...patch };
      AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, []);
  const value = useMemo(() => ({ ...saved, loaded, save }), [saved, loaded, save]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useOpening = () => useContext(Context);

/** Day N of the free week, from 1 to 7, or null once it is over or never started. */
export function trialDay(start: string | null, today: string): number | null {
  if (!start) return null;
  const days = Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${start}T12:00:00`)) / 86400000);
  return days >= 0 && days < 7 ? days + 1 : null;
}
