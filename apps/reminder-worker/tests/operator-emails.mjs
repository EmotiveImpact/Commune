// What the emails between operators and their homes say. No database, nothing sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { looksLike } from "../src/homeFiles.ts";
import { invitationFrom, renderOperatorEmail } from "../src/operatorEmails.ts";

const APP = "https://app.example.test";
const mail = (kind, over = {}) => ({ kind, email: "a@example.test", operator: "Maple Housing", ...over });

test("an invitation says who pays, what they see, and that a no is private", () => {
  const { subject, text, html } = renderOperatorEmail(mail("home_invite", { reference: "Flat 2, 14 Alder Road", expiresAt: "2027-02-08T12:00:00Z", startsOn: null }), APP);
  assert.equal(subject, "Maple Housing would like to pay for Commune in your home");
  assert.match(text, /They would see who lives in the home/);
  assert.match(text, /never see your bills, payments, chores, notes or messages/);
  assert.match(text, /You can say no, and they are never told why/);
  assert.match(text, /runs out on Monday 8 February/);
  assert.match(html, /href="https:\/\/app\.example\.test\/your-home"/);
  assert.match(renderOperatorEmail(mail("home_invite", { reference: "x", expiresAt: "2027-02-08T12:00:00Z", startsOn: "2027-02-05" }), APP).text, /starts on Friday 5 February/);
});

test("every other kind has its words, and each points into the app", () => {
  const cases = [
    [mail("staff_invite", { role: "billing", by: "Alex Reed", expiresAt: "2027-02-08T12:00:00Z" }), /Alex Reed would like you to look after billing/, "/operators"],
    [mail("check_waiting"), /can’t invite anybody until you have checked them/, "/operators/checks"],
    [mail("decided", { status: "approved", note: null }), /you can invite your homes now/, "/operators"],
    [mail("decided", { status: "refused", note: "The number isn’t on Companies House." }), /isn’t on Companies House.*send them again/s, "/operators"],
    [mail("decided", { status: "closed", note: null }), /keep everything in their communes/, "/operators"],
    [mail("repair_urgent", { title: "No hot water", reference: "P-1" }), /P-1 has sent an urgent repair: No hot water\./, "/operators/repairs"],
    [mail("visit_asked", { why: "Gas safety check", when: "Tuesday 9 February, 10am to 12pm" }), /10am to 12pm\. The reason: Gas safety check/, "/your-home"],
    [mail("certificates_due", { certificates: [{ reference: "P-1", kind: "gas", dueOn: "2027-02-20" }] }), /P-1: Gas safety, by Saturday 20 February/, "/operators/certificates"],
    [mail("certificates_due", { certificates: [{ reference: "P-1", kind: "gas", dueOn: "2027-02-20" }, { reference: "P-2", kind: "electrics", dueOn: "2027-02-21" }] }), /P-2: Electrics/, "/operators/certificates"],
  ];
  for (const [input, expected, path] of cases) {
    const { subject, text, html } = renderOperatorEmail(input, APP);
    assert.match(text, expected);
    assert.ok(html.includes(`href="${APP}${path}"`), `${input.kind} links to ${path}`);
    assert.ok(subject.length > 10 && subject.length <= 180);
    assert.doesNotMatch(text + html, /—|undefined|null/);
  }
});

test("names people typed can't add markup, lines or another sender", () => {
  const nasty = 'Evil"</h1><script>\r\nBcc: x@y.z <a@b.c>';
  const { subject, html } = renderOperatorEmail(mail("home_invite", { operator: nasty, reference: "<img>", expiresAt: "2027-02-08T12:00:00Z", startsOn: null }), APP);
  assert.doesNotMatch(subject, /[\r\n]/);
  assert.doesNotMatch(html, /<script>|<img>/);
  assert.equal(invitationFrom("Commune <invites@example.test>", "Maple Housing"), '"Maple Housing via Commune" <invites@example.test>');
  const from = invitationFrom("Commune <invites@example.test>", nasty);
  assert.equal(from.match(/[<>@"\r\n]/g).join(""), '""<@>');
  assert.ok(from.endsWith("<invites@example.test>"));
  assert.equal(invitationFrom("invites@example.test", "<>"), "invites@example.test");
});

test("a file has to be the kind it says", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  assert.ok(looksLike("image/jpeg", jpeg));
  assert.ok(!looksLike("image/png", jpeg));
  assert.ok(!looksLike("image/jpeg", new TextEncoder().encode("<html>")));
  assert.ok(looksLike("application/pdf", new TextEncoder().encode("%PDF-1.7")));
  assert.ok(looksLike("image/webp", new TextEncoder().encode("RIFF0000WEBPVP8 ")));
  assert.ok(!looksLike("text/html", new TextEncoder().encode("<html>")));
});
