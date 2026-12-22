import type { ReactNode } from "react";
import { useApp } from "../state";
import { CoverImage } from "./CoverImage";
import { cx } from "./cx";

/** How a page opens on a computer: what it comes to in one sentence, with the picture of it beside. */
export function Lead({ over, head, sub, tone = "money", photo = false, aside, children }: {
  over?: string; head: string; sub?: ReactNode; tone?: "money" | "house"; photo?: boolean; aside?: ReactNode; children?: ReactNode;
}) {
  const { hub } = useApp();
  return <div className={cx("wide-lead", `is-${tone}`, photo && "is-photo", !aside && "is-short")}>
    {photo ? <CoverImage hub={hub} placement="hero" className="wide-lead-photo" /> : null}
    <div className="wide-lead-copy">
      {over ? <p className="wide-over">{over}</p> : null}
      <h2 className="wide-display">{head}</h2>
      {sub ? <p className="wide-sub">{sub}</p> : null}
      {children ? <div className="wide-lead-act">{children}</div> : null}
    </div>
    {aside}
  </div>;
}

/** A total drawn as one bar in parts. The figures beside it say the same, so it is hidden from screen readers. */
export function SplitBar({ parts }: { parts: Array<{ key: string; minor: number; tone: 1 | 2 | 3 | 4 | 5 }> }) {
  return <span className="wide-split" aria-hidden="true">{parts.filter((part) => part.minor > 0).map((part) =>
    <i key={part.key} className={`is-tone-${part.tone}`} style={{ flexGrow: part.minor }} />)}</span>;
}
