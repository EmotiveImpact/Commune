import type { Board, Money, Overview, PlanName, Role, Work } from "./types";

/** What a host pays each month. The stores hold the real prices; these are the ones on the website. */
export const PRICES: Record<PlanName, number> = { standard: 499, pro: 999, collective: 2999 };
export const PLAN_NAMES: Record<PlanName, string> = { standard: "Standard", pro: "Pro", collective: "Collective" };
export const PLANS = Object.keys(PRICES) as PlanName[];

/** Hosts on a plan who are being charged now, whether or not they carry on after this month. */
export const paying = (money: Money, plan?: PlanName) => money.plans.filter((row) => (row.status === "active" || row.status === "ending") && (!plan || row.plan === plan)).reduce((sum, row) => sum + row.hosts, 0);
export const inState = (money: Money, status: Money["plans"][number]["status"]) => money.plans.filter((row) => row.status === status).reduce((sum, row) => sum + row.hosts, 0);
export const hostMonth = (money: Money, prices = PRICES) => PLANS.reduce((sum, plan) => sum + paying(money, plan) * prices[plan], 0);
export const landlordMonth = (money: Money) => money.landlordMonths[money.landlordMonths.length - 1]?.totalMinor ?? 0;

/** A running total, from the count before the first week. */
export const running = (before: number, weeks: number[]) => { let sum = before; return weeks.map((value) => (sum += value)); };
export const thisWeek = (overview: Overview) => overview.weeks[overview.weeks.length - 1]?.communes ?? 0;

const LEVEL = { new: 0, doing: 1, waiting: 2, done: 3 };
export const isLate = (work: Work) => work.state !== "done" && !!work.dueAt && Date.parse(work.dueAt) < Date.now();
export const byNeed = (a: Work, b: Work) => Number(isLate(b)) - Number(isLate(a)) || LEVEL[a.state] - LEVEL[b.state] || Date.parse(a.dueAt ?? "9999-01-01") - Date.parse(b.dueAt ?? "9999-01-01") || Date.parse(a.createdAt) - Date.parse(b.createdAt);
export const open = (board: Board | undefined) => (board?.work ?? []).filter((work) => work.state !== "done").sort(byNeed);
/** What nobody has, and what this person has. */
export const needs = (board: Board | undefined, me: string) => open(board).filter((work) => !work.holder || work.holder === me);
export const hasBoard = (role: Role) => role !== "viewer";

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
export const inWords = (value: number) => WORDS[value] ?? String(value);
