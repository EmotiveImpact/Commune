import type { ReactNode } from "react";
import { PAGES, type Page as Name } from "../data/roles";
import { Icon } from "./kit";

/** The heading every page has, with its buttons on the right, and what is under it. */
export function Page({ of, about, buttons, children }: { of: Name; about?: ReactNode; buttons?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="top"><div><h1>{PAGES[of].name}</h1><p>{about ?? PAGES[of].about}</p></div>
        <button type="button" className="find" onClick={() => dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }))}><Icon name="search" /><span>Search or ask</span><kbd>⌘ K</kbd></button>{buttons}</header>
      <main>{children}</main>
    </>
  );
}
