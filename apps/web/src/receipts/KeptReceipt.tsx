import { useEffect, useState } from "react";
import { money, type CurrencyCode } from "../live/model";
import { useApp } from "../state";
import { Row, RowList } from "../ui/rows";
import { PhotoViewer } from "./PhotoViewer";
import { keepReceipt, receiptOf, type KeptReceipt as Kept } from "./store";
import "./receipts.css";

/**
 * What this browser keeps with a bill: who had what, when it was split by
 * item, and its receipt photos. Nothing shows for a bill added without a
 * receipt, or added somewhere else.
 */
export function KeptReceipt({ expenseId, title, currency }: { expenseId: string; title: string; currency: CurrencyCode }) {
  const { session } = useApp();
  const userId = session?.userId;
  const [kept, setKept] = useState<Kept | null>(null);
  const [viewing, setViewing] = useState(false);
  useEffect(() => {
    let shown = true;
    if (userId) void receiptOf(userId, expenseId).then((found) => { if (shown) setKept(found); });
    return () => { shown = false; };
  }, [userId, expenseId]);
  if (!kept || !userId) return null;
  const { photos, items } = kept;

  return <>
    {items ? <section className="r-section is-tight">
      <h3 className="r-kicker" id="bill-items">Who had what</h3>
      <ul className="r-panel c-kept-items" aria-labelledby="bill-items">
        {items.lines.map((line, index) => <li key={index}>
          <span className="c-slip-who"><strong>{line.name || "Something else"}</strong><span>{line.who.join(", ") || "Nobody"}</span></span>
          <span className="r-amount">{money(line.minor, currency)}</span>
        </li>)}
        {items.extras.map((extra, index) => <li className="is-extra" key={`extra-${index}`}>
          <span className="c-slip-who"><strong>{extra.name}</strong></span>
          <span className="r-amount is-muted">{extra.minor < 0 ? `−${money(-extra.minor, currency)}` : money(extra.minor, currency)}</span>
        </li>)}
      </ul>
    </section> : null}
    {photos.length ? <section className="r-section is-tight">
      <h3 className="r-kicker" id="bill-receipt">Receipt</h3>
      <RowList labelledBy="bill-receipt"><Row left={<img className="c-kept-thumb" src={photos[0]} alt="" />} title={photos.length > 1 ? `${photos.length} photos` : "Photo"} openLabel=" of the receipt"
        meta="Only in this browser, until you sign out" onOpen={() => setViewing(true)} /></RowList>
    </section> : null}
    {viewing ? <PhotoViewer title={`Receipt for ${title}`} pictures={photos} onClose={() => setViewing(false)} onRemove={() => {
      const left = { ...kept, photos: [] };
      setViewing(false); setKept(left);
      void keepReceipt(userId, expenseId, left);
    }} /> : null}
  </>;
}
