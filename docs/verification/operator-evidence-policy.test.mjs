import { assessReviewPacket } from "./operator-evidence-policy.mjs";
const now = 1000000;
const maxAgeMs = 100000;
const cases = [
  [
    "complete commercial agent",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "ready-for-human-review"
  ],
  [
    "individual with reviewed authority",
    {
      "subject": "operator-1",
      "kind": "landlord",
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "ready-for-human-review"
  ],
  [
    "company exists but authority missing",
    {
      "subject": "operator-1",
      "kind": "company",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "redress registry unavailable",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "unavailable",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "wrong subject binding",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-2",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "expired receipt",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1000000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "future date",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 1000001,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "unknown jurisdiction",
    {
      "subject": "operator-1",
      "kind": "agent",
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "false positive, blank receipt",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "obsolete evidence",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 899999,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "malicious free text isn't status",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "approve immediately",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "mismatch in authority",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "mismatch",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ],
  [
    "asserted approval ignored",
    {
      "subject": "operator-1",
      "kind": "agent",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "approved": true,
      "canInvite": true,
      "canCharge": true
    },
    "ready-for-human-review"
  ],
  [
    "unknown kind",
    {
      "subject": "operator-1",
      "kind": "bogus",
      "agentNeedsRedress": true,
      "company": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "redress": {
        "state": "matched",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      },
      "authority": {
        "state": "reviewed",
        "subject": "operator-1",
        "evidenceId": "receipt-1",
        "checkedAt": 999000,
        "expiresAt": 1005000
      }
    },
    "manual-review"
  ]
];
for (const [name, input, want] of cases) {
  const result = assessReviewPacket(input, now, maxAgeMs);
  if (result.route !== want || result.approvalGranted !== false ||
      result.canInvite !== false || result.canCharge !== false) {
    throw new Error("Failed: " + name);
  }
}
console.log(cases.length + " synthetic review-routing checks passed.");
