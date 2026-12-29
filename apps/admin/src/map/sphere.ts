import type { Place } from "./types";

const RAD = Math.PI / 180;
/** The angle between two places as seen from the middle of the earth. */
export const apart = ([a, b]: Place, [c, d]: Place) => Math.acos(Math.max(-1, Math.min(1, Math.sin(b * RAD) * Math.sin(d * RAD) + Math.cos(b * RAD) * Math.cos(d * RAD) * Math.cos((a - c) * RAD))));

/** Points along the shortest way between two places, each with how far it is lifted off the ground. */
export function arc(from: Place, to: Place, steps = 46): { at: Place; lift: number }[] {
  const angle = apart(from, to), sine = Math.sin(angle) || 1;
  const point = ([lon, lat]: Place) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
  const a = point(from), b = point(to);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps, near = Math.sin((1 - t) * angle) / sine, far = Math.sin(t * angle) / sine;
    const [x, y, z] = a.map((value, axis) => value * near + b[axis] * far);
    return { at: [Math.atan2(y, x) / RAD, Math.asin(Math.max(-1, Math.min(1, z))) / RAD], lift: Math.sin(Math.PI * t) * Math.min(0.34, angle * 0.32) };
  });
}
