import { Landmark } from "lucide-react";
import type { PayProvider } from "../data/payLinks";

/**
 * Small marks for the ways people pay, the same drawings as the phone app
 * (apps/native/src/ui/marks.tsx). Simple stand-ins, not the providers' own
 * logo files. The provider's name is always written beside them.
 */
export function PayMark({ provider }: { provider: PayProvider }) {
  if (provider === "bank") return <span className="c-pay-mark is-bank" aria-hidden="true"><Landmark /></span>;
  return <span className={`c-pay-mark is-${provider}`} aria-hidden="true">
    <svg viewBox="0 0 32 32">
      {provider === "monzo" ? <path d="M9.5 22.5v-12l6.5 7 6.5-7v12" fill="none" stroke="#ff4f40" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
        : provider === "paypal" ? <>
          <path fill="#003087" d="M11.2 7h6.3c3.3 0 5 1.8 4.5 4.7-.6 3.4-3 5-6.3 5h-2.2l-1.1 6.3H8.6z" />
          <path fill="#009cde" d="M13.6 10.2h5.9c2.9 0 4.4 1.5 4 4.1-.6 3.1-2.8 4.6-5.8 4.6h-2l-.9 5.1h-3.6z" />
        </> : <path fill="#fff" fillRule="evenodd" d="M10 8h7.2c3.3 0 5.3 1.8 5.3 4.6 0 2.2-1.2 3.7-3.2 4.3l3.7 7.1h-3.6l-3.4-6.6h-2.8V24H10zm3.2 2.8v4.1h3.7c1.4 0 2.3-.8 2.3-2.1s-.9-2-2.3-2z" />}
    </svg>
  </span>;
}
