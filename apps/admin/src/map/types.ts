/** Longitude, then latitude. */
export type Place = [number, number];
/** West, south, east, north. */
export type Box = [number, number, number, number];
export type Level = "country" | "town" | "district";
export type Dot = { id: string; name: string; at: Place; value: number; label: string; colour?: string };
export type Trip = { id: string; from: Place; to: Place; /** 0 to 1. */ weight: number };

export type MapOptions = {
  label: string;
  dots: (level: Level) => Dot[];
  colour: string;
  trips?: Trip[];
  selected?: string | null;
  globe: boolean;
  start: Box;
  /** The space panels cover, so the middle of the map is the middle of what's left. */
  inset?: Partial<Record<"left" | "right" | "top" | "bottom", number>>;
  /** Stays where it starts, as on Home. */
  fixed?: boolean;
  /** A fixed map that can still be turned. */
  turns?: boolean;
  /** No names beside the circles. */
  bare?: boolean;
  biggest?: number;
  onPick?: (dot: Dot) => void;
  onHover?: (dot: Dot | null, x: number, y: number) => void;
  onMove?: (level: Level) => void;
};

export type MapEngine = {
  level: () => Level;
  go: (box: Box, now?: boolean) => void;
  zoom: (by: number) => void;
  set: (change: Partial<MapOptions>) => void;
  ring: (at: Place) => void;
  spin: () => void;
  end: () => void;
};

export const MAP_COLOURS = { sea: "#dde5e1", land: "#d7e2c9", coast: "#b7c7a5", park: "#c6d8b3", road: "#fffdf7", name: "#4c5c56" };
export const WORLD: Box = [-179, -56, 179, 78];
export const UK: Box = [-8.4, 49.8, 2, 59];
