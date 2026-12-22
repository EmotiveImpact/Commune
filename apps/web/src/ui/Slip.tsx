import type { ReactNode } from "react";
import { cx } from "./cx";
import "./Slip.css";

/** A paper slip with a torn foot (apps/native/src/ui/receipt.tsx): one bill, being read or being filled in. */
export function Slip({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("c-slip", className)}><div className="c-slip-paper">{children}</div><i className="c-slip-edge" aria-hidden="true" /></div>;
}

/** The till's stamp once everyone has paid back. */
export function Stamp({ text = "All square" }: { text?: string }) {
  return <span className="c-slip-stamp">{text}</span>;
}
