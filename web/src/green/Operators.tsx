import { useEffect, useRef } from 'react';
import { OperatorEnquiry } from './OperatorEnquiry';
import './operators.css';

/** Landlords and agents paying for a home the residents run. Sits under the plans. */
export function Operators() {
  const card = useRef<HTMLElement>(null);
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
    <OperatorEnquiry />
  </article>;
}
