import type { IconName } from "../ui/kit";
import type { Role, WorkKind } from "./types";

export type Page = "home" | "work" | "map" | "trends" | "landlords" | "people" | "money" | "local" | "systems" | "switches" | "team";
export const PAGES: Record<Page, { name: string; about: string; icon: IconName; roles: Role[]; /** A line above it in the menu. */ rule?: boolean }> = {
  home: { name: "Home", about: "All of Commune, today.", icon: "home", roles: ["owner", "support", "checks", "money", "viewer"] },
  work: { name: "Work", about: "Everything somebody on the team has to do.", icon: "work", roles: ["owner", "support", "checks", "money"] },
  map: { name: "Map", about: "Towns and postcode districts. Never a street, never a place with fewer than five communes.", icon: "map", roles: ["owner", "support", "checks", "money", "viewer"] },
  trends: { name: "Trends", about: "What is changing, worked out from totals. Nobody’s bills or notes are opened.", icon: "trends", roles: ["owner"] },
  landlords: { name: "Landlords", about: "Nobody can invite a resident until you’ve checked them.", icon: "landlords", roles: ["owner", "checks"], rule: true },
  people: { name: "People", about: "Nobody is listed until you search, so nobody browses.", icon: "people", roles: ["owner", "support", "money"] },
  money: { name: "Money", about: "Before store and card fees.", icon: "money", roles: ["owner", "money", "viewer"] },
  local: { name: "Local", about: "Where enough people live near each other for plans to fill. Local is off for everyone.", icon: "local", roles: ["owner", "support", "viewer"], rule: true },
  systems: { name: "Systems", about: "What the apps and emails are doing.", icon: "systems", roles: ["owner", "support", "viewer"] },
  switches: { name: "Switches", about: "These change Commune for everyone.", icon: "switches", roles: ["owner"] },
  team: { name: "Team", about: "Who’s here, and what each of them can do.", icon: "team", roles: ["owner"] },
};
export const sees = (role: Role, page: Page) => PAGES[page].roles.includes(role);

export const ROLES: Record<Role, { name: string; what: string }> = {
  owner: { name: "Owner", what: "Everything, with trends, switches and the team" }, support: { name: "Support", what: "Helps people get back in and use Commune" }, checks: { name: "Landlord checks", what: "Approves landlords and letting agents" },
  money: { name: "Money", what: "Plans, landlord bills and failed payments" }, viewer: { name: "View only", what: "Totals, never a name" },
};
export const ROLE_LIST = Object.keys(ROLES) as Role[];
export const KINDS: Record<WorkKind, { name: string; icon: IconName; roles: Role[]; does: string }> = {
  landlord: { name: "Landlord", icon: "landlords", roles: ["owner", "checks"], does: "Check" }, payment: { name: "Payment", icon: "money", roles: ["owner", "money"], does: "Sort it" },
  person: { name: "Person", icon: "people", roles: ["owner", "support"], does: "Look" }, other: { name: "Something else", icon: "list", roles: ["owner", "support"], does: "Open" },
};
/** What the database lets each role do, for the table on Team. The rules themselves are in 0062_admin.sql. */
export const ABILITIES: [string, Role[]][] = [
  ["See totals and the map", ["owner", "support", "checks", "money", "viewer"]], ["See trends and early signals", ["owner"]], ["Find a person", ["owner", "support", "money"]], ["Let emails reach someone again", ["owner", "support"]],
  ["Approve, refuse and close landlords", ["owner", "checks"]], ["See money", ["owner", "money", "viewer"]], ["See which landlords owe", ["owner", "money"]], ["Add work to the board", ["owner", "support"]], ["See systems and errors", ["owner", "support", "viewer"]],
  ["See areas for Local", ["owner", "support", "viewer"]], ["Choose areas for Local", ["owner"]], ["Change switches", ["owner"]], ["Add and remove team members", ["owner"]],
];
