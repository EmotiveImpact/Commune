# Commune admin

The app Commune's own team uses: owner, support, landlord checks, money and view only. It is not deployed.

| Page | What it is |
| --- | --- |
| Home | What needs you, today's totals, and for the owner what was noticed early |
| Work | One board for everything that needs a person, with its keyboard and a list |
| Map | A globe that zooms to streets: communes, new ones, let homes, trips, Local, and the year played back |
| Trends | Owner only. Each number against its own last eight weeks |
| Landlords, People, Money, Local, Systems, Switches, Team | One job each |

## Rules it keeps

- **The database decides.** Every read and change is a guarded `admin_*` function in `infra/neon/migrations/0062_admin.sql`. `src/data/roles.ts` only hides what the database would refuse.
- **Nobody opens a bill.** No function here returns a bill, balance, chore, note, address, or who lives in a landlord's home. Trends come from totals.
- **No place under five communes is named**, and nothing smaller than a postcode district.
- **Nobody is listed until searched for**, and opening a person's record is written in the log. The log can't be edited, owners included.
- It asks again every so often only while the page is on screen, so an open tab doesn't keep the database awake.

## Running it

It keeps its own lockfile, outside the workspace.

```bash
cd apps/admin
pnpm install --ignore-workspace --frozen-lockfile
COMMUNE_API_PORT=<an isolated test API> pnpm dev      # port 3000: stop the web app first
pnpm run typecheck && pnpm test && pnpm run build
```

The sample has made-up numbers, every role, and an empty first day. This makes it one HTML file:

```bash
pnpm run build:sample && node scripts/one-file.mjs <where to put it>
```

`ADMIN_MAP_TILES=<file>` puts saved map squares inside it, so the streets also show offline.

## The map

MapLibre GL draws it. Land is Natural Earth's; streets, water and names are OpenStreetMap's, from OpenFreeMap, which is free and needs no key. A request says which square of the world is on screen and nothing about Commune. Postcode district centres come from OS Code-Point Open. The credit line on the map has to stay. Without WebGL, `src/map/canvas.ts` draws the same thing without streets.

## Before it can go live

1. The owner says so.
2. 0062 is released (see `infra/neon/README.md`) and the first owner is added by hand.
3. `admin.ourcommune.io` is added to Neon Auth's trusted domains, and to the addresses the email worker answers, or landlord documents won't open.
4. Cloudflare Access is put in front of that address as a second sign-in step.
5. `VITE_NEON_AUTH_URL`, `VITE_NEON_DATA_API_URL` and `VITE_REMINDER_FUNCTION_URL` are set for the build.

Not built: a support inbox, blocking an account, messages to a town, money by town, and an email to a new team member (tell them yourself; they sign in with the invited address).
