# Commune local API

This is the real PostgreSQL-backed local backend for the Direction A web app.
It serves only `127.0.0.1:3002`; Vite proxies browser requests from `/api`.
Set `DATABASE_URL` to the fresh database prepared as described in
`infra/local/README.md`, then run `pnpm --filter @commune/local-api start`.
The API never reads or writes the preview's sample session data.

All request bodies are JSON. Auth sets an HttpOnly, SameSite=Strict cookie;
browser code sends same-origin `/api` requests. Non-2xx errors are
`{ "error": "..." }`. A valid session is required except where noted.

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| GET | `/api/health` | public | `{ok:true}` |
| POST | `/api/auth/signup` | `{name,email,password}` (12+ chars) | `{user}` + cookie |
| POST | `/api/auth/login` | `{email,password}` | `{user}` + cookie |
| POST | `/api/auth/logout` | `{}` | `{ok:true}` + cleared cookie |
| DELETE | `/api/auth/account` | signed in | `{ok:true}` + cleared cookie; the account is gone (0056) |
| GET | `/api/auth/me` | public | `{user}` or `{user:null}` |
| GET | `/api/communes` | | `{communes:[{id,name,kind,currency,role,memberCount,address,destination,stayName,stayAddress,changeMark,unreadNotices}]}`; a commune's `changeMark` moves whenever anything in it changes; `unreadNotices` is the reader's unread notices there (0039) |
| GET | `/api/search?q=...&commune=...&limit=8` | session required; optional commune UUID; 2–80 chars, 1–25 results per type | `{query,items,total,hasMore}`; only active memberships, safe note excerpts; since 0040 each item also carries `label` and `date` (YYYY-MM-DD or null), and `meta` is the older text |
| POST | `/api/communes` | `{name,kind,currency,address?,destination?,stayName?,stayAddress?}`; one account creates at most 10 communes an hour, 30 a day and 100 in all (409) | `{id}` |
| PATCH | `/api/communes/:id` | `{name,kind,currency,address?,destination?,stayName?,stayAddress?}` admin; the currency is fixed (400) once the commune has an expense, fund, recurring bill or exact split template, voided or archived ones included | `{ok:true}` |
| GET | `/api/communes/:id/snapshot` | membership checked; outsiders get 404; `?detail=summary` leaves out what only the commune's own screens show, keeping a share's pending payment reports (0039) | `{commune,members,expenses,funds,notes,operations,notifications,reminderTargets,recurringBills,splitTemplates,activityEvents,expenseHistory,changeMark}`; `expenses` are the open ones, those created or changed since the start of last month (UTC) and the five newest that are not voided; `expenseHistory` is `{since,olderCount,olderVoidedCount}` |
| GET | `/api/communes/:id/expenses/history?before=&months=` | member; `before` (a date) defaults to the snapshot's `since`; `months` 1 to 12, or left out for every older expense | `{expenses,before,from,olderCount,olderVoidedCount}`: whole months (UTC) before `before`, reaching back past months with none; `from` is null once nothing older remains |
| GET | `/api/communes/:id/expenses/records?ids=` | member; 1 to 50 comma-separated expense ids; ids from another commune are left out | `{expenses}` in the snapshot's shape |
| POST | `/api/communes/:id/expenses` | `{title,amountMinor,paidByUserId?,category?,shares:[{userId,amountMinor}],dueOn?,requestId?}`; recording for another payer requires admin; a repeated `requestId` returns the same expense, and reusing it for different details is 400 | `{id,duplicate}` (201, or 200 for a repeat) |
| POST | `/api/shares/:id/confirm` | `{}` payer only; records one receipt for everything outstanding | `{ok:true}` |
| POST | `/api/shares/:id/receipts` | `{amountMinor,receivedOn,reference?,requestId}` payer only; amount up to the outstanding share; a repeated `requestId` returns the same entry | `{id,duplicate,settledMinor,outstandingMinor}` (201, or 200 for a repeat) |
| POST | `/api/receipts/:id/reverse` | `{reason}` payer only; keeps the original entry; refused for a former member's share | `{id,duplicate,settledMinor,outstandingMinor}` |
| GET | `/api/pay-links` | | `{links:[...]}`, your own Monzo, PayPal, Revolut or bank details |
| PUT | `/api/pay-links/:provider` | provider `monzo`, `paypal`, `revolut` or `bank`; `{handle}` or `{accountName,sortCode,accountNumber}`; a pasted link keeps only the username | `{links:[...]}` |
| DELETE | `/api/pay-links/:provider` | removing one that is not there is harmless | `{links:[...]}` |
| PUT | `/api/communes/:id/chat-link` | `{link}`, a WhatsApp group invite link or `""` to remove it; admins only | `{link}`, as stored |
| PUT | `/api/expenses/:id` | `{expectedVersion,title,amountMinor,category,dueOn?,paidByUserId,shares:[{userId,amountMinor}],reason,requestId}` payer or admin; only an admin changes the payer; money fields are locked while repayments exist | `{version,duplicate}`; a stale `expectedVersion` is 409 |
| POST | `/api/expenses/:id/void` | `{expectedVersion,reason,requestId}` payer or admin; refused while repayments exist; nothing is deleted | `{version,duplicate}` |
| POST | `/api/communes/:id/funds` | `{name,targetMinor?,requestId?}` admin; a repeated `requestId` returns the same fund | `{id,duplicate}` (201, or 200 for a repeat) |
| PATCH | `/api/funds/:id` | `{name,targetMinor?}` admin | `{ok:true}` |
| POST | `/api/funds/:id/archive` | `{archived:boolean}` admin; outstanding pledges block archive | `{ok:true}` |
| POST | `/api/funds/:id/pledges` | `{amountMinor,dueOn,requestId?}`; one active pledge per member; a repeated `requestId` returns the same pledge | `{id,duplicate}` (201, or 200 for a repeat) |
| PATCH | `/api/commitments/:id` | `{amountMinor,dueOn}` or `{cancel:true}`, each with optional `expectedAmountMinor,expectedDueOn` (the pledge the change was based on; 409 if it has changed since); own pledge or admin; only the pledger can raise it or bring its date forward (403); the pledger is notified when someone else changes or cancels it | `{ok:true}` |
| POST | `/api/commitments/:id/contributions` | `{amountMinor,requestId?}` admin; a repeated `requestId` returns the same entry | `{id,duplicate}` (201, or 200 for a repeat) |
| POST | `/api/contributions/:id/void` | `{reason}` admin; preserves original entry and correction reason | `{ok:true}` |
| POST | `/api/communes/:id/recurring` | add: `{title,amountMinor,paidByUserId,allocations:[{userId,amountMinor}],frequency:"weekly"\|"monthly",nextDueOn,paused?,requestId}`, a repeated `requestId` returns the same bill; edit: the same fields with `{id,expectedVersion}` and no `paused`, admin or the member who added the bill and pays it | `{id}`; a stale `expectedVersion` is 409 |
| POST | `/api/recurring/:id/pause` | `{paused:boolean}` the member who added it, its payer or an admin; resuming is refused while the payer or anyone in the split has left | `{id,paused,archivedAt,version,duplicate}` |
| POST | `/api/recurring/:id/archive` | `{archived:boolean}` the member who added it, its payer or an admin; archiving pauses, restoring keeps it paused | `{id,paused,archivedAt,version,duplicate}` |
| POST | `/api/recurring/:id/record` | `{expectedDueOn}` payer/admin; advances the due period once | `{id}` of the created expense |
| POST | `/api/communes/:id/templates` | `{id?,name,method,participants:[{userId,value}],archived?}`; methods Equal/Exact/Percentage/Shares | `{id}` |
| POST | `/api/communes/:id/members/:userId` | `{action:"admin"\|"member"\|"remove"\|"leave"}`; admin changes roles/removes, member can leave; an admin who leaves, is removed or becomes a member loses their open invitations | `{ok:true}` |
| POST | `/api/reminders` | `{kind:"nudge"\|"chase",sourceId,requestId?}`; a repeated `requestId` returns the reminder it already created | `{id,duplicate,delivery:"in-app",emailStatus:"none",email:"not-configured"}` (201, or 200 for a repeat) |
| POST | `/api/notifications/:id/read` | `{}` | `{ok:true}` |
| GET | `/api/notices/unread` | | `{notices}`: the unread notices of every commune the reader belongs to, newest first, each as in `snapshot.notifications` with `senderName` and, for a pledge notice whose fund is open, `fundId` (0039) |
| GET | `/api/communes/:id/invites` | admin | `{invites:[...]}` with `invitedBy` and `invitedByName`, and `inviteeName` and `sentVia` for a personal invitation (0046); an invitation works only while its sender is an admin |
| POST | `/api/communes/:id/invites` | `{email,role}` admin, or for a personal invitation `{name,sentVia,phone?}` with `sentVia` one of `whatsapp`, `text`, `link` (0046: no email, member only, works once, at most 20 waiting per admin) | `{token,url}` to copy; no email sent |
| GET | `/api/invites/:token` | matching signed-in email, or any signed-in account for a personal invitation | `{invite}` or `{invite:null}` |
| POST | `/api/invites/:token/accept` | `{}` matching signed-in email, or any signed-in account for a personal invitation, which is then used up | `{communeId}` |
| GET | `/api/my-invites` | signed in | `{invites:[...]}` that reached you by your confirmed number (0051) |
| GET | `/api/my-invites/declined` | signed in | `{invites:[...]}` you said no to in the last 30 days, each with `keepUntil` |
| POST | `/api/my-invites/:id/restore` | `{}` the person it reached | `{ok:true}`; takes a no back |
| POST | `/api/my-invites/:id/accept`, `/decline` | `{}` the person it reached | `{communeId}`, or `{ok:true}`; the sender is not told of a decline |
| POST | `/api/invites/:id/revoke` | `{}` admin | `{ok:true}` |
| GET/PUT | `/api/preferences` | PUT `{emailReminders:boolean}` | `{emailReminders}` |
| POST | `/api/communes/:id/notes` | `{title,pill,kicker,lede,body,facts,requestId}`; any member; at most 500 notes per commune; a repeated `requestId` returns the same note, or 409 once it has been removed | `{id,version,duplicate}` (201, or 200 for a repeat) |
| PUT | `/api/notes/:id` | the same fields with `expectedVersion`; a stale version is 409 and saves nothing; an unchanged save is `duplicate` | `{id,version,duplicate}` |
| DELETE | `/api/notes/:id` | the person who added it or an admin; it and its earlier versions leave every view and are kept; repeating is harmless | `{id,version,duplicate}` |
| POST | `/api/communes/:id/operations` | `{kind,category,title,date,time,allDay,assigneeId,rotationIds,repeat,notes,requestId}`; any member; at most 1,000 tasks and events per commune; a new task is open; a repeated `requestId` returns the same one, or 409 once it has been removed | `{id,version,duplicate}` (201, or 200 for a repeat) |
| PUT | `/api/operations/:id` | the same fields with `expectedVersion`; changes what, when and who only, never status or completion; any occurrence or handover since makes the edit stale (409) | `{id,version,duplicate}` |
| DELETE | `/api/operations/:id` | the person who added it or an admin; it and its occurrences leave every view and are kept, as is the activity; repeating is harmless | `{id,version,duplicate}` |
| POST | `/api/operations/:id/occurrences` | `{action:"completed"\|"skipped"\|"reopened",expectedDate,today,requestId,reason?,doneBy?}`; the database advances the date and rotation; a stale `expectedDate` is 409; only a skip takes a `reason` (up to 200 characters); completing a task someone else holds needs `doneBy` (`"me"` or `"assignee"`, 0041), and without it is 400 | `{id,duplicate,date,assignee,assigneeId,turnOwnerId,status}` |
| POST | `/api/operations/:id/handovers` | `{toMemberId,expectedDate,expectedAssigneeId,today,reason?,requestId}`; any member hands the current occurrence to another active member; on a task that takes turns the rotation then carries on from the person whose turn it was; a stale date or holder is 409 | `{id,duplicate,date,assignee,assigneeId,turnOwnerId,status}` |
| POST | `/api/communes/:id/announcements` | `{title,body?,needsAcknowledgement,requestId}` admin only; title up to 80, body up to 1000 characters; at most 20 up at once; a repeated `requestId` returns the same notice | `{id,duplicate,archived}` (201, or 200 for a repeat) |
| POST | `/api/announcements/:id/acknowledge` | `{}` member confirms an announcement that asks for it; repeating is harmless; refused once taken down | `{id,duplicate,archived}` |
| POST | `/api/announcements/:id/archive` | `{}` author or admin takes it down; the record and confirmations stay | `{id,duplicate,archived}` |
| POST | `/api/occurrences/:id/undo` | `{}` latest action only, and only while the task is unchanged since | `{id,duplicate,date,assignee,status}` |

Amounts are integer minor units (pence/cents). Due dates are ISO calendar
dates. `snapshot.members` has `{userId,name,email,role,active,leftAt}`; former
members retain their historical identity but no longer have access. Expenses
carry `version`, `voidedAt/voidedBy/voidReason` and their last 20 `revisions`
(`{version,action,actorId,reason,before,after,createdAt}`). Expense shares have
`{id,userId,amountMinor,settledMinor,settledAt,receipts}`; `settledMinor` is
the sum of receipts that have not been reversed. Operations carry `history`
(recent occurrences) and `undoOccurrenceId`. Each of `activityEvents` names its
`recordType` (expense, repayment, fund, pledge, contribution, recurring, template,
task, event, note, member or announcement; 0039). `sentReminders` lists the
signed-in sender's own recent reminders with their email state. Funds contain commitments
with `contributedMinor`, cancellation and contribution-correction history.
Notifications and reminder targets include the IDs
needed to confirm and send a reminder.

`snapshot.commune.currencyLockedBy` lists what fixes the currency, in this
order: `expenses`, `funds`, `recurringBills`, `exactSplitTemplates` (empty
while it can still change).

Location fields also appear in `communes` and `snapshot.commune`. `address`
(max 160 characters) is for a household/workspace; a trip uses `destination`
(area or city, max 80), optional `stayName` (max 80) and `stayAddress`
(max 160). Unset fields are empty strings. On PATCH, omitted location fields
are retained and an empty string clears one. Changing commune kind clears
fields that do not apply to the new kind.

The tests create users and records. Run them against a separate disposable
database/API port, not the user's app database. The smoke test runs four
actual users through invitation, RLS, money, reminders, notes, operations and
location editing; the workflow test also covers lifecycle/permission rules:

```
API_BASE=http://127.0.0.1:3005 pnpm --filter @commune/local-api test:smoke
API_BASE=http://127.0.0.1:3005 node apps/local-api/tests/workflows.mjs
API_BASE=http://127.0.0.1:3006 node apps/local-api/tests/search.mjs
API_BASE=http://127.0.0.1:3006 node apps/local-api/tests/money-lifecycle.mjs
API_BASE=http://127.0.0.1:3006 node apps/local-api/tests/operations-history.mjs
API_BASE=http://127.0.0.1:3006 node apps/local-api/tests/invites-pledges-requests.mjs
API_BASE=http://127.0.0.1:3006 node apps/local-api/tests/session-viewer.mjs
API_BASE=http://127.0.0.1:3006 node apps/local-api/tests/lighter-loading.mjs
API_BASE=http://127.0.0.1:3006 node apps/local-api/tests/notices-and-activity.mjs
```

`money-lifecycle.mjs` needs migrations 0015 to 0017 and covers reminder
commands, partial receipts and reversals, expense correction/void and
former-member protection, including retries and parallel requests.
`operations-history.mjs` needs 0018 to 0027 and covers completion, skip, reopen, undo,
rotation, concurrent completion, handovers and skip reasons. Both refuse port 3002.

`note-and-task-commands.mjs` needs 0027 and covers retried and reused adds, stale
note and task edits (a completion makes an open task edit stale), who may
remove a note or task, and retries after removal.

`invites-pledges-requests.mjs` needs 0028 and covers invitation senders,
invitations withdrawn when their sender is removed or demoted, retried and
concurrent creates of expenses, funds, pledges and contributions, reused
request ids, and pledge limits and notices. It also refuses port 3002.

`session-viewer.mjs` checks that a request naming an account other than the
signed-in one (`X-Commune-Viewer`, sent by each tab) is refused with 401, while
the signed-in account and requests without the header are still served.

`sign-in-lockout.mjs` takes about 40 seconds (1,000 failed sign-ins).
`invitation-email-opt-in.mjs` needs no API:
`node --test apps/local-api/tests/invitation-email-opt-in.mjs`.

`lighter-loading.mjs` needs 0036 and covers change marks in the list and the
snapshot, the overview summary, pages of older expenses, named expense records
and the limit on creating communes. It refuses port 3002.

`search-dates.mjs` needs 0040 and covers the `label` and `date` of recurring
bills, paused bills and tasks beside the older `meta`. It refuses port 3002.

`notices-and-activity.mjs` needs 0039 and covers each commune's unread count in
the list and the snapshot, the unread notices of every commune, the record type
of each activity event and the pending payment reports an overview summary
keeps. It refuses port 3002.

Search integration requires migration 0014. It covers all eight result types,
active membership, selected/all-commune scopes, removed-member denial, literal
wildcards, result caps and private-note masking. Its loopback guard refuses
port 3002. Use an isolated test database; fixtures are not cleaned by deleting
the user's records.

The local auth adapter treats signup email as verified solely to test invites
without an email provider. Do not expose this API publicly or deploy it as
production auth. Password reset, outbound email, payment transfer, and file
storage are separate release work.

`lifecycle-fixture.mjs` builds a synthetic household for browser checks of the
money lifecycle and task history on an isolated API only:
`SEED_LIFECYCLE_FIXTURE=yes API_BASE=http://127.0.0.1:3005 node apps/local-api/tests/lifecycle-fixture.mjs`.
It refuses port 3002. Point the single UI at that API with
`COMMUNE_API_PORT=3005` (see `apps/web/vite.config.ts`).

`browser-fixture.mjs` is an explicit opt-in UI fixture builder:
`SEED_LOCAL_BROWSER_FIXTURE=yes node apps/local-api/tests/browser-fixture.mjs`.
It creates new, private synthetic accounts/communes on loopback port 3002;
it never joins or modifies an existing household and sends no email with the
default local configuration. Use `127.0.0.1:3000` for its browser login to
leave the user's `localhost:3000` session untouched. Its fixed password is
test-only and must never be used for a real account.
