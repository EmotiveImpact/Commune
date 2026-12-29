/**
 * Operator evidence-review reference (private synthetic rehearsal).
 * This is NOT an authorization endpoint or an approval decision. It consumes
 * evidence summaries confirmed by a trusted server/reviewer, never submitted
 * applicant flags. Only the existing decide_operator authority may approve.
 * No network, identity document contents, PII, AI calls, money or side effects.
 */
export const kinds = Object.freeze(["landlord","company","agent"]);
const registryStates = new Set(["matched","mismatch","unavailable","expired","unknown"]);
const authorityStates = new Set(["reviewed","missing","mismatch","unknown"]);
const isId = x => typeof x === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(x);
const isTime = x => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
function reportItem(required, subject, key, value, now, maxAgeMs) {
  if (!required) return { key, state: "not-required" };
  if (!value || typeof value !== "object" || Array.isArray(value)) return { key, state: "unknown" };
  if (value.subject !== subject) return { key, state: "mismatch" };
  if (!registryStates.has(value.state)) return { key, state: "unknown" };
  if (value.state !== "matched") return { key, state: value.state };
  if (!isId(value.evidenceId) || !isTime(value.checkedAt) || !isTime(value.expiresAt)) return { key, state: "unknown" };
  if (value.checkedAt > now || value.expiresAt <= now || value.checkedAt > value.expiresAt || now - value.checkedAt > maxAgeMs) return { key, state: "expired" };
  return { key, state: "matched", evidenceId: value.evidenceId };
}
function authority(subject, value, now, maxAgeMs) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { key: "authority", state: "unknown" };
  if (value.subject !== subject) return { key: "authority", state: "mismatch" };
  if (!authorityStates.has(value.state)) return { key: "authority", state: "unknown" };
  if (value.state !== "reviewed") return { key: "authority", state: value.state };
  if (!isId(value.evidenceId) || !isTime(value.checkedAt) || !isTime(value.expiresAt)) return { key: "authority", state: "unknown" };
  if (value.checkedAt > now || value.expiresAt <= now || value.checkedAt > value.expiresAt || now - value.checkedAt > maxAgeMs) return { key: "authority", state: "expired" };
  return { key: "authority", state: "reviewed", evidenceId: value.evidenceId };
}
/**
 * Every result still requires a human decision, including a complete packet.
 * agentNeedsRedress is supplied by the approved jurisdiction policy, never
 * selected by the applicant. Set it explicitly for agents; unknown is review.
 * subject is an opaque operator-application ID; provider adapter must bind
 * each field-level receipt to that exact application and claimed entity.
 */
export function assessReviewPacket(input, now, maxAgeMs) {
  const invalid = () => ({ route:"manual-review", checks:[], approvalGranted:false, canInvite:false, canCharge:false, reason:"invalid or incomplete evidence context" });
  if (!input || typeof input !== "object" || !isId(input.subject) || !kinds.includes(input.kind) || !isTime(now) || !isTime(maxAgeMs) || maxAgeMs === 0) return invalid();
  if (input.kind === "agent" && typeof input.agentNeedsRedress !== "boolean") return invalid();
  const checks = [
    reportItem(input.kind !== "landlord", input.subject, "company", input.company, now, maxAgeMs),
    reportItem(input.kind === "agent" && input.agentNeedsRedress === true, input.subject, "redress", input.redress, now, maxAgeMs),
    authority(input.subject, input.authority, now, maxAgeMs)
  ];
  const ready = checks.every(x=>x.state==="matched" || x.state==="not-required" || x.state==="reviewed");
  return {
    route:ready?"ready-for-human-review":"manual-review",
    checks, approvalGranted:false, canInvite:false, canCharge:false,
    reason:ready?"evidence complete for reviewer; not approved":"evidence needs review or clarification"
  };
}
