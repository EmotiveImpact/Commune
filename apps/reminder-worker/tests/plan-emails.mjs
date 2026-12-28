// What the two-day notices about a host's plan say. No database, nothing sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderPlanNotice } from "../src/planNotices.ts";

const APP = "https://app.example.test";
const NOW = Date.parse("2027-02-06T10:00:00Z");
const trial = (over = {}) => ({ kind: "trial_ending", email: "h@example.test", name: "Hana", dueAt: "2027-02-08T15:30:00Z",
  plan: "standard", store: "APP_STORE", currency: "GBP", country: "GB", ...over });

test("the free week's end: what is charged, when, and how to stop it", () => {
  const { subject, text, html } = renderPlanNotice(trial(), APP, NOW);
  assert.equal(subject, "Your free week ends on Monday 8 February");
  assert.match(text, /The first payment, £4\.99, is taken on Monday 8 February\./);
  assert.match(text, /£4\.99 every month\. The next payment is on Monday 8 March\. .*the least you would pay is £4\.99/);
  // Apple needs a day's notice.
  assert.match(text, /cancel before 3:30pm on Sunday 7 February\. On your iPhone, open Settings/);
  assert.match(text, /https:\/\/apps\.apple\.com\/account\/subscriptions/);
  assert.match(html, /href="https:\/\/apps\.apple\.com\/account\/subscriptions"/);
  assert.match(html, /Manage or cancel/);
});

test("each plan has its own price, and each store its own way out", () => {
  assert.match(renderPlanNotice(trial({ plan: "pro" }), APP, NOW).text, /Commune Pro plan.*£9\.99/s);
  assert.match(renderPlanNotice(trial({ plan: "collective" }), APP, NOW).text, /Commune Collective plan.*£29\.99/s);
  const play = renderPlanNotice(trial({ store: "PLAY_STORE" }), APP, NOW).text;
  assert.match(play, /cancel before 3:30pm on Monday 8 February\. In Google Play/);
  const web = renderPlanNotice(trial({ store: "RC_BILLING" }), APP, NOW);
  assert.match(web.text, /the email you got when you started it/);
  assert.doesNotMatch(web.text + web.html, /apple|google/i);
});

test("outside the UK no price in pounds is claimed", () => {
  for (const over of [{ currency: "USD", country: "US" }, { currency: null, country: "US" }, { currency: null, country: null }]) {
    const { text } = renderPlanNotice(trial(over), APP, NOW);
    assert.doesNotMatch(text, /£/);
    assert.match(text, /the monthly price you were shown when you started/);
  }
  assert.match(renderPlanNotice(trial({ currency: null }), APP, NOW).text, /£4\.99/);
});

test("dates are UK dates, and a short month keeps to its last day", () => {
  assert.match(renderPlanNotice(trial({ dueAt: "2027-06-10T23:30:00Z" }), APP, NOW).subject, /Friday 11 June$/);
  assert.match(renderPlanNotice(trial({ dueAt: "2027-01-31T12:00:00Z" }), APP, Date.parse("2027-01-29T10:00:00Z")).text, /next payment is on Sunday 28 February/);
  // Too late to give Apple its day: no deadline that has already gone.
  assert.match(renderPlanNotice(trial(), APP, Date.parse("2027-02-07T20:00:00Z")).text, /cancel as soon as you can/);
});

test("a commune about to pause", () => {
  const pause = (communes) => renderPlanNotice({ kind: "pausing", email: "h@example.test", name: "Hana", dueAt: "2027-02-08T09:00:00Z", communes }, APP, NOW);
  const one = pause(["Park Street"]);
  assert.equal(one.subject, "Park Street will pause on Monday 8 February");
  assert.match(one.text, /No plan covers Park Street yet\. Pick one before 9am on Monday 8 February/);
  assert.match(one.text, /still pay each other back/);
  assert.match(one.html, /href="https:\/\/app\.example\.test\/settings"/);
  const more = pause(["Park Street", "Lisbon", "Studio"]);
  assert.equal(more.subject, "Your communes will pause on Monday 8 February");
  assert.match(more.text, /Park Street, Lisbon and Studio/);
  // Names come from people.
  const odd = pause(["<b>A</b>\r\nBcc: x@example.test"]);
  assert.doesNotMatch(odd.html, /<b>A/);
  assert.doesNotMatch(odd.subject, /[\r\n]/);
});
