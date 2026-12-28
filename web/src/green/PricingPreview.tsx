import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { proposals, type Plan } from '../../../packages/core/src/proposals/pooled';
import { End, Hero } from './GreenPages';
import { Faq, LinkButton } from './TogetherMock';
import { SiteMenu, useSiteMenu } from './SiteMenu';
import '../editorial.css';
import './together.css';
import './story-notes.css';
import './pages.css';
import './polish.css';
import './pricing-preview.css';
import { OperatorEnquiry } from './OperatorEnquiry';

const tiers = Object.keys(proposals) as Plan[];
const benefits: Record<Plan, [string, string]> = {
  standard: ['Split costs and track repayments', 'Share chores and reminders'],
  pro: ['Track recurring bills', 'Keep notes for each group'],
  collective: ['Optional group overview (proposed)', 'Delegated roles (proposed)'],
};
const details: Record<Plan, { lead: string; example: string; action: string }> = {
  standard: { lead: 'One home, team or trip.', example: 'Room for you and seven others in one group.', action: 'See how places count' },
  pro: { lead: 'For the groups in your life.', example: 'All 30 in one group, or 18, 8 and 4 across three.', action: 'Try a different split' },
  collective: { lead: 'For groups you help run.', example: 'Use all 100 in one group or share them across five.', action: 'Explore Collective' },
};

function Plans() {
  return <div className="t-plans g-plans pp-plans">{tiers.map(id => {
    const p = proposals[id];
    const { lead, example, action } = details[id];
    const featured = id === 'pro';
    return <article className={`t-plan is-at${featured ? ' t-plan--navy' : ''}`} key={id} aria-labelledby={`title-${id}`}>
      <div className="t-plan__top"><h3 id={`title-${id}`}>{p.name}</h3><p>{lead}</p></div>
      <div className="t-plan__price"><span>£{(p.monthlyPence / 100).toFixed(2)}</span><small>/ month</small></div>
      <ul>
        <li><b>{p.groups === 1 ? '1 group' : `Up to ${p.groups} groups`}</b></li>
        <li><b>{p.places} {p.groups > 1 ? 'pooled ' : ''}member places</b></li>
        {benefits[id].map(point => <li key={point}>{point}</li>)}
      </ul>
      <p className="pp-example">{example}</p>
      <LinkButton variant={featured ? 'white' : ''} href={id === 'collective' ? '#collective' : '#places'}>{action}</LinkButton>
    </article>;
  })}</div>;
}

// No free text or tracking. These are examples of allocation, not new per-group limits.
function PlaceExample() {
  const [split, setSplit] = useState(false);
  const [home, setHome] = useState(18);
  const total = proposals.pro.places;
  const trip = 4;
  const amounts = split ? [home, total - trip - home, trip] : [total];
  return <section className="l-section g-card g-card--white pp-example-section" id="places" aria-labelledby="places-title">
    <div className="l-container pp-columns">
      <div>
        <span className="l-eyebrow">How places work</span>
        <h2 id="places-title">One pool.<br />Your split.</h2>
        <p>Each active membership uses one place, including yours. If you join two groups on the same plan, you use two places.</p>
        <p>Invitations use a place only when accepted. If someone leaves, their place is free again.</p>
      </div>
      <div className="pp-demo">
        <span className="l-eyebrow">Pro example · {total} places</span>
        <div className="l-billing" role="group" aria-label="Example allocation">
          <button aria-pressed={!split} onClick={() => setSplit(false)}>One group</button>
          <button aria-pressed={split} onClick={() => setSplit(true)}>Three groups</button>
        </div>
        <div className="pp-meter" aria-hidden="true">
          {amounts.map((amount, i) => <span key={i} style={{ flexGrow: amount }} />)}
        </div>
        <div className="pp-labels" aria-live="polite" aria-atomic="true">
          {amounts.map((amount, i) => <span key={i}>{['Home', 'Club', 'Trip'][i]} <strong>{amount}</strong></span>)}
        </div>
        {split ? <label>Move places between Home and Club
          <input type="range" min={1} max={total - trip - 1} value={home} onChange={e => setHome(e.target.valueAsNumber)}
            aria-valuetext={`${home} at Home, ${total - trip - home} in Club, ${trip} on Trip`} /></label>
          : <p>You could use all 30 places in one group. Try three groups to see another way to share them.</p>}
      </div>
    </div>
  </section>;
}

function Operators() {
  return <article id="operators" className="pp-operators" aria-labelledby="operator-title">
    <img src="/company-plan-landlord.jpg" alt="" />
    <div>
      <span className="l-eyebrow">Separate proposal · Operators</span>
      <h3 id="operator-title">Sponsor a home. Residents run it.</h3>
      <p>Cover the cost and invite a resident to lead. They see who’s paying and choose whether to accept.</p>
      <p>Operators would manage billing, property references and activation counts. Household bills, balances, tasks, messages and member details stay private.</p>
      <details><summary>What happens if sponsorship ends?</summary>
        <p>Residents would keep their group and its history. They could hand over leadership to another willing member or move to their own plan.</p>
      </details>
    </div>
    <OperatorEnquiry />
  </article>;
}

export function PricingPreview() {
  const menu = useSiteMenu();
  return <div className="l-site g-site pp" id="top" onClick={event => {
    // Keep the shared navigation's Pricing link inside the proposal.
    if (event.target instanceof Element && event.target.closest('a[href="/pricing.html"]')) {
      event.preventDefault();
      location.hash = 'plans';
    }
  }}>
    <SiteMenu {...menu} tone="photo" home="/" current="/pricing.html" />
    <Hero page="pricing" eyebrow="Proposed pricing" title={<>Room for<br />your people.</>}
      copy="Choose the number of groups you need. Share your member places between them however you like."
      photo="/t/g-real-train.jpg" pos="center 45%" alt="Friends on a train">
      <LinkButton variant="white" href="#plans">Compare plans</LinkButton>
      <a className="l-text-link" href="#operators">For operators</a>
    </Hero>
    <main>
      <section className="l-section t-pricing g-pricing" id="plans" aria-labelledby="plans-title">
        <div className="l-container">
          <div className="l-section-heading">
            <div><span className="l-eyebrow">Monthly prices · Proposal only</span><h2 id="plans-title">Find your fit.</h2></div>
            <p>One price covers the whole plan. These proposed limits are for review only.</p>
          </div>
          <Plans />
          <Operators />
        </div>
      </section>
      <PlaceExample />
      <section className="l-faq l-section" id="collective" aria-labelledby="collective-title">
        <div className="l-container l-faq__layout">
          <div><span className="l-eyebrow">Collective · Proposed extras</span>
            <h2 id="collective-title">A wider view, by permission.</h2>
            <p>Each group chooses whether to take part. You’d only see data you have permission to use.</p></div>
          <Faq items={[
            ['An optional overview', 'See a summary across participating groups. Leaving a group or losing permission removes it from view.'],
            ['Delegated roles', 'A group admin could share specific responsibilities with another active member and take them back later.'],
            ['Reusable group templates', 'Start from a familiar structure for jobs and checklists. Names, notes and financial records stay behind.'],
            ['Reports and exports', 'Only include groups that allow the requested report or export. Access would be checked again before download.'],
          ]} />
        </div>
      </section>
    </main>
    <End />
  </div>;
}

export function mountPreview(root: HTMLElement) {
  createRoot(root).render(<StrictMode><PricingPreview /></StrictMode>);
}
