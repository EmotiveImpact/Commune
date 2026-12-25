import { useEffect, useState } from "react";
import { Bookmark, Check, Copy, Plus } from "lucide-react";
import { formatDay } from "@commune/core";
import { money, type Region } from "../model";
import { addPrice, change, evidence, initialPantry, items, savingFor, shops, visiblePosts, type Listing } from "./model";
import bag from "./pantry-groceries.svg";
import bread from "./bread.webp";
import "./Pantry.css";

function Coupon({ post, now }: { post: Extract<Listing, { kind: "coupon" }>; now: number }) {
  const [basket, setBasket] = useState("40");
  const [copy, setCopy] = useState("");
  async function copyCode() {
    if (post.expires <= Date.now()) { setCopy("Expired"); return; }
    try {
      await navigator.clipboard.writeText(post.code);
      setCopy("Copied");
    } catch { setCopy("Select the code to copy it"); }
  }
  return <>
    <img className="pn-bag" alt="" src={bag} />
    <strong className="pn-shop">{post.shop}</strong>
    <h3>{money(post.saving).replace(".00", "")} off</h3>
    <p>when you spend {money(post.spend).replace(".00", "")}</p>
    <details>
      <summary>Terms · Ends {formatDay(new Date(post.expires).toISOString())}</summary>
      <p>{post.terms}</p>
      <label>Basket in pounds<input inputMode="decimal" value={basket} onChange={e => setBasket(e.target.value)} /></label>
      <p role="status">Basket saving · {money(savingFor(post, basket, now))}</p>
    </details>
    <div className="lb-row"><code>{post.code}</code>
      <button onClick={copyCode}><Copy />Copy code</button></div>
    {copy && <small role="status">{copy}</small>}
  </>;
}

function PriceForm({ submit }: {
  submit: (shop: typeof shops[number], item: typeof items[number], amount: string) => string | null;
}) {
  const [shop, setShop] = useState<typeof shops[number]>(shops[1]);
  const [item, setItem] = useState<typeof items[number]>(items[2]);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  return <form className="lb-sheet" onSubmit={event => {
    event.preventDefault();
    setError(submit(shop, item, amount) ?? "");
  }}>
    <h3>Share a sample price</h3>
    <div className="lb-options">
      <label>Shop<select value={shop} onChange={e => setShop(e.target.value as typeof shop)}>
        {shops.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Food<select value={item} onChange={e => setItem(e.target.value as typeof item)}>
        {items.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Price in pounds<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="lb-primary">Add to sample prices</button>
  </form>;
}

export default function Pantry({ region }: { region: Region }) {
  const [state, setState] = useState(() => initialPantry(Date.now()));
  const [savedOnly, filter] = useState(false);
  const [adding, add] = useState(false);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const posts = visiblePosts(state, region, now, savedOnly);
  return <div className="pn">
    <h2>Pantry</h2>
    <small>Sample deals and food nearby. No real vouchers or collections.</small>
    <div className="lb-options">
      <button aria-pressed={!savedOnly} onClick={() => filter(false)}>Nearby</button>
      <button aria-pressed={savedOnly} onClick={() => filter(true)}><Bookmark /> Saved</button>
      <button onClick={() => add(!adding)}>{adding ? "Cancel" : <><Plus /> Add a price</>}</button>
    </div>
    {adding && <PriceForm submit={(shop, item, amount) => {
      const result = addPrice(state, region.area, shop, item, amount, Date.now());
      if (typeof result === "string") return result;
      setState(result); filter(false); add(false); tick(Date.now()); return null;
    }} />}
    {!posts.length && <p>{savedOnly ? "No saved offers in this area." : "No sample offers here. Try a wider radius."}</p>}
    <div className="pn-grid">
      {posts.map(post => {
        const saved = state.saved.includes(post.id);
        const request = state.requested.includes(post.id);
        const checks = post.kind === "price" ? evidence(post, now) : null;
        const action = (kind: "save" | "request" | "check") => {
          const time = Date.now();
          setState(s => change(s, region, post.id, kind, time)); tick(time);
        };
        const title = post.kind === "surplus" ? post.name : post.kind === "coupon" ? post.shop : post.item;
        return <article key={post.id} className={`pn-post pn-${post.kind}`}>
          <div className="lb-row">
            <small>{post.area} · {post.kind === "price" ? post.shop : post.kind === "coupon" ? "Sample offer" : "Free to share"}</small>
            <button aria-label={`Save ${title}`} aria-pressed={saved} onClick={() => action("save")}>
              <Bookmark fill={saved ? "currentColor" : "none"} /></button>
          </div>
          {post.kind === "coupon" ? <Coupon post={post} now={now} />
            : post.kind === "surplus" ? <>
              <img src={bread} alt="" /><h3>{title}</h3><p>{post.description}</p>
              <button className="lb-text" onClick={() => action("request")}>{request ? "Withdraw demo request" : "Request in demo"}</button>
            </> : checks && <>
              <h3>{title}</h3>
              <strong className="pn-price">{money(post.price)}</strong>
              <p>{checks.verified ? "Checked by neighbours" : "Needs another check"}</p>
              <small>{checks.last ? "Last checked " + Math.floor((now - checks.last) / 60000) + " min ago" : "No recent checks"}</small>
              {checks.checked ? <p><Check size={16} /> You checked this</p>
                : <button className="lb-text" onClick={() => action("check")}>Verify {money(post.price)}</button>}
            </>}
        </article>;
      })}
    </div>
    <small>Two different neighbours must agree within 24 hours. Your household list stays in its own group.</small>
  </div>;
}
