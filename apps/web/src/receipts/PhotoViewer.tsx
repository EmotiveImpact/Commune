import { useState } from "react";
import { Dialog } from "../ui/components";
import { RowButton } from "../ui/rows";
import "./receipts.css";

/** A receipt as large as the window allows, every photo of a long one top to bottom. `onRemove` offers to take them off the bill. */
export function PhotoViewer({ title, pictures, onClose, onRemove }: {
  title: string; pictures: string[]; onClose: () => void; onRemove?: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const many = pictures.length > 1;
  return <Dialog title={title} className="c-receipt-viewer" onClose={onClose}>
    <div className="c-receipt-pictures" tabIndex={0} role="group" aria-label={many ? `${pictures.length} photos` : "Photo"}>
      {pictures.map((picture, part) => <img key={part} src={picture} alt={many ? `Receipt, photo ${part + 1} of ${pictures.length}` : "The receipt"} />)}
    </div>
    {!onRemove ? null : asking ? <div className="c-receipt-foot">
      <p>{many ? "Delete these photos?" : "Delete this photo?"} The bill stays as it is.</p>
      <RowButton onClick={() => setAsking(false)}>Keep {many ? "them" : "it"}</RowButton>
      <button className="r-btn is-sm is-danger" type="button" onClick={onRemove}>Delete</button>
    </div> : <div className="c-receipt-foot"><button className="r-link is-quiet" type="button" onClick={() => setAsking(true)}>{many ? "Remove photos" : "Remove photo"}</button></div>}
  </Dialog>;
}
