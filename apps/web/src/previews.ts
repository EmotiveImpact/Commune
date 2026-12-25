import { lazy, type ComponentType } from "react";
import { Gamepad2, MapPin, type LucideIcon } from "lucide-react";

// The allowlist is shared by direct addresses, the sidebar and the phone menu.
// DEV is inlined by Vite. Even a production build with every flag set must
// exclude all preview imports, artwork and sample data. No query/storage override.
type Entry = {
  path: string;
  label: string;
  badge?: string;
  Icon: LucideIcon;
  Page: ComponentType | null;
};

export const previews = {
  local: {
    label: "Local", badge: "Beta", path: "/local", Icon: MapPin,
    Page: import.meta.env.DEV && import.meta.env.VITE_COMMUNE_LOCAL === "1"
      ? lazy(() => import("./local/Local")) : null,
  },
  arcade: {
    label: "Arcade", path: "/arcade", Icon: Gamepad2,
    Page: import.meta.env.DEV && import.meta.env.VITE_COMMUNE_ARCADE === "1"
      ? lazy(() => import("./arcade/Arcade")) : null,
  },
} satisfies Record<string, Entry>;

export type PreviewId = keyof typeof previews;
export const isPreview = (id: string): id is PreviewId => Object.hasOwn(previews, id);
export const previewEnabled = (id: PreviewId) => previews[id].Page !== null;
const ids = Object.keys(previews) as PreviewId[];
export const enabledPreviews = ids.filter(previewEnabled).map((id): Entry & { id: PreviewId } => ({ id, ...previews[id] }));
export const previewPaths = Object.fromEntries(ids.map(id => [id, previews[id].path])) as Record<PreviewId, string>;
export const previewTitles = Object.fromEntries(ids.map(id => [id, previews[id].label]));
