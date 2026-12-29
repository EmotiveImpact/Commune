import { useEffect, useRef } from 'react';
import { OperatorCost } from './OperatorCost';
import { OperatorEnquiry, type OpenEnquiry } from './OperatorEnquiry';
import './operators.css';

/** Set in vite.website.config.ts. The calculator stays out of the build until its prices are agreed. */
declare const __OPERATOR_PRICES__: boolean;
/** Set there too, once the app with the landlord's account is live. */
declare const __LANDLORD_SIGN_IN__: boolean;
const showSignIn = typeof __LANDLORD_SIGN_IN__ !== 'undefined' && __LANDLORD_SIGN_IN__;
const showCost = typeof __OPERATOR_PRICES__ !== 'undefined' && __OPERATOR_PRICES__;

/** Landlords and agents paying for a home the residents run. Sits under the plans. */
export function Operators() {
  const card = useRef<HTMLElement>(null);
  const enquiry = useRef<OpenEnquiry>(null);
  // The page is drawn after the browser has looked for #operators, so a link
  // straight here has to be followed again.
  useEffect(() => { if (location.hash === '#operators') card.current?.scrollIntoView(); }, []);
  return <article id="operators" className="op-card" ref={card} aria-labelledby="operator-title">
    <img src="/company-plan-landlord.jpg" alt="" loading="lazy" />
    <div>
      <span className="l-eyebrow">Operators · For landlords and agents</span>
      <h3 id="operator-title">Sponsor a home. Residents run it.</h3>
      <p>Cover the cost and invite a resident to lead. They see who’s paying and choose whether to accept.</p>
      <p>You look after the billing. Household bills, balances, tasks, messages and member details stay private to the people who live there.</p>
      <p><b>We’re setting up our first operators.</b> Tell us about your homes and we’ll reply.</p>
      <details><summary>What happens if sponsorship ends?</summary>
        <p>Residents keep their commune and its history. They can hand over leadership to another willing member or move to their own plan.</p>
      </details>
    </div>
    <div className="op-actions">
      <OperatorEnquiry ref={enquiry} />
      {showCost && <OperatorCost onTalk={homes => enquiry.current?.open(homes)} />}
      {showSignIn && <a className="op-sign-in" href="https://app.ourcommune.io/operators">Landlord sign in</a>}
    </div>
  </article>;
}
