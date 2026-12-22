import { memo, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { useWide } from "./useWide";

// The one place in the top bar, to the left of the bell, where a page puts the
// thing you add there. The page keeps the button's work; the bar keeps its place.
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
const placeSlot = (element: HTMLElement | null) => {
  slot = element;
  listeners.forEach((changed) => changed());
};
const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
};

export const PageActionSlot = () => <span className="a-header-slot" ref={placeSlot} />;

export function AddInBar({ label, onAdd }: { label: string; onAdd: () => void }) {
  return <button className="a-btn ghost a-header-add" type="button" onClick={onAdd}>
    <Icon name="plus" size={16} /><span className="a-header-add-label">{label}</span>
  </button>;
}

/** On a computer, a page's main button, in the top bar. Smaller windows keep the page's own. */
export const PageAction = memo(function PageAction(props: { label: string; onAdd: () => void }) {
  const wide = useWide();
  const place = useSyncExternalStore(subscribe, () => slot, () => null);
  return wide && place ? createPortal(<AddInBar {...props} />, place) : null;
});
