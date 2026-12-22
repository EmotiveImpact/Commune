import { useSyncExternalStore } from "react";
import type { ImageSourcePropType } from "react-native";
import { IMAGES } from "../opening/images";

/**
 * Faces and cover photos, so the inside of the app carries the same people
 * and photographs as the opening stories instead of initials and one stock
 * room.
 *
 * - The sample account's people are the cast, with their portraits.
 * - Your own photo and a commune's cover, chosen in Edit profile and Commune
 *   settings, are kept on this phone until photo uploads reach the server.
 * - Anyone else keeps their initials, and a commune with no chosen cover gets
 *   the bundled photo for its kind, which needs no connection.
 */
type Kind = "household" | "workspace" | "trip";
type Face = { small: ImageSourcePropType; large: ImageSourcePropType };

const CAST: Record<string, Face> = {
  "maya chen": { small: IMAGES["av-maya"], large: IMAGES["p-maya"] },
  "jean phil": { small: IMAGES["av-jeanphil"], large: IMAGES["p-jeanphil"] },
  theo: { small: IMAGES["av-sam"], large: IMAGES["p-sam"] },
  mei: { small: IMAGES["av-mei"], large: IMAGES["p-mei"] },
  ama: { small: IMAGES["av-ama"], large: IMAGES["p-ama"] },
  leo: { small: IMAGES["av-leo"], large: IMAGES["p-leo"] },
};

/** The photo each kind of commune starts with. */
export const KIND_COVER: Record<Kind, ImageSourcePropType> = {
  household: IMAGES["inv-home"], workspace: IMAGES["inv-work"], trip: IMAGES["inv-trip"],
};

/** Covers anyone can pick in Commune settings, by the key that is saved. */
export const COVER_CHOICES = ["inv-home", "inv-work", "inv-trip", "picnic", "fridge", "work-c", "villa-a", "bench", "chips"] as const;
export type CoverKey = (typeof COVER_CHOICES)[number];
const SAMPLE_COVER: Record<string, CoverKey> = { "demo-park": "fridge", "demo-studio": "work-c", "demo-lisbon": "villa-a" };

/** ownNames: the names you go by here, your account name first. */
type State = { sample: boolean; ownNames: string[]; ownPhoto: string | null; covers: Record<string, string> };
let state: State = { sample: false, ownNames: [], ownPhoto: null, covers: {} };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => state;

/** Called once near the root whenever the account, your photo or a cover changes. */
export function setFaceState(next: State) {
  const same = next.sample === state.sample && next.ownNames.join("|") === state.ownNames.join("|") && next.ownPhoto === state.ownPhoto && next.covers === state.covers;
  if (same) return;
  state = next;
  listeners.forEach((listener) => listener());
}

const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The photo for a person's name, or null when they have none and show initials. */
export function useFace(name: string, size: number): ImageSourcePropType | null {
  const now = useSyncExternalStore(subscribe, read, read);
  const who = key(name);
  const own = who === "you" || now.ownNames.some((mine) => key(mine) === who);
  if (own && now.ownPhoto) return { uri: now.ownPhoto };
  if (!now.sample) return null;
  const face = CAST[own ? key(now.ownNames[0] ?? "") : who];
  // The small pictures are 160 px, sharp up to about 48 points on a 3x screen.
  return face ? (size >= 48 ? face.large : face.small) : null;
}

function coverFrom(now: State, commune: { id: string; kind: Kind }): ImageSourcePropType {
  const chosen = now.covers[commune.id];
  if (chosen) return chosen in IMAGES ? IMAGES[chosen as keyof typeof IMAGES] : { uri: chosen };
  if (now.sample && SAMPLE_COVER[commune.id]) return IMAGES[SAMPLE_COVER[commune.id]];
  return KIND_COVER[commune.kind];
}

/** A commune's cover photo. */
export function useCover(commune: { id: string; kind: Kind } | null | undefined): ImageSourcePropType | undefined {
  const now = useSyncExternalStore(subscribe, read, read);
  return commune ? coverFrom(now, commune) : undefined;
}

/** Looks covers up for a list, where a hook per row will not do. */
export function useCovers(): (commune: { id: string; kind: Kind }) => ImageSourcePropType {
  const now = useSyncExternalStore(subscribe, read, read);
  return (commune) => coverFrom(now, commune);
}

/** What is saved for a commune's cover: one of COVER_CHOICES, a photo's address, or nothing. */
export function useCoverChoice(communeId: string): string | null {
  const now = useSyncExternalStore(subscribe, read, read);
  return now.covers[communeId] ?? (now.sample ? SAMPLE_COVER[communeId] ?? null : null);
}
