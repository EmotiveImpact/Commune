// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ waiting: [] as Array<{ identifier: string; content: { data?: unknown } }>, shown: [] as Array<{ request: { identifier: string; content: { data?: unknown } } }>, scheduled: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-notifications", () => ({
  SchedulableTriggerInputTypes: { DATE: "date" },
  setNotificationHandler: vi.fn(),
  getPermissionsAsync: async () => ({ status: "granted" }),
  scheduleNotificationAsync: phone.scheduled,
  getAllScheduledNotificationsAsync: async () => phone.waiting,
  getPresentedNotificationsAsync: async () => phone.shown,
  dismissNotificationAsync: async (id: string) => { phone.shown = phone.shown.filter((item) => item.request.identifier !== id); },
  cancelScheduledNotificationAsync: async (id: string) => { phone.waiting = phone.waiting.filter((item) => item.identifier !== id); },
}));
import { forgetReminders, remindMe } from "../src/lib/reminders";

describe("reminders and the account they belong to", () => {
  beforeEach(() => phone.scheduled.mockReset());

  it("marks a reminder with whose it is", async () => {
    await remindMe(new Date(2026, 11, 30, 8), "Rent", "£20 to Theo", "maya");
    expect(phone.scheduled.mock.calls[0][0].content).toEqual({ title: "Rent", body: "£20 to Theo", data: { account: "maya" } });
  });

  it("cancels theirs and unmarked ones when they delete their account, never somebody else's", async () => {
    phone.waiting = [{ identifier: "hers", content: { data: { account: "maya" } } }, { identifier: "older build", content: {} },
      { identifier: "nothing in it", content: { data: null } }, { identifier: "theo's", content: { data: { account: "theo" } } }];
    phone.shown = [{ request: { identifier: "hers, shown", content: { data: { account: "maya" } } } }, { request: { identifier: "theo's, shown", content: { data: { account: "theo" } } } }];
    await forgetReminders("maya");
    expect(phone.shown.map((item) => item.request.identifier)).toEqual(["theo's, shown"]);
    expect(phone.waiting.map((item) => item.identifier)).toEqual(["theo's"]);
  });
});
