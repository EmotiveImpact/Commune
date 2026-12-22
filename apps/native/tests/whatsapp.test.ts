// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoBackend } from "../src/lib/demo";
import { clockTime, minutesLeft, shownNumber, spacedCode, whatsAppLink, whatsAppMessage } from "../src/lib/whatsapp";
import { nextAccountStep } from "../src/opening/engine";

describe("the WhatsApp message", () => {
  it("is written for the person, with the code spaced to match by eye", () => {
    expect(spacedCode("482913")).toBe("482 913");
    expect(whatsAppMessage("signup", "482913")).toBe("Confirm my number for Commune. Code 482 913");
    expect(whatsAppMessage("confirm", "482913")).toBe("Confirm my number for Commune. Code 482 913");
    expect(whatsAppMessage("signin", "482913")).toBe("Sign me in to Commune. Code 482 913");
  });

  it("opens a chat with Commune's number and the message already typed", () => {
    expect(whatsAppLink("+44 7700 900000", "Sign me in to Commune. Code 482 913"))
      .toBe("https://wa.me/447700900000?text=Sign%20me%20in%20to%20Commune.%20Code%20482%20913");
  });

  it("counts whole minutes left, never below none", () => {
    const now = Date.parse("2026-12-22T02:00:00Z");
    expect(minutesLeft("2026-12-22T02:10:00Z", now)).toBe(10);
    expect(minutesLeft("2026-12-22T02:00:30Z", now)).toBe(1);
    expect(minutesLeft("2026-12-22T01:59:00Z", now)).toBe(0);
  });

  it("writes numbers and times the way people read them", () => {
    expect(shownNumber("+447700900123")).toBe("+44 7700 900123");
    expect(shownNumber("+14155550100")).toBe("+14155550100");
    const at = new Date(2026, 11, 22, 14, 40).toISOString();
    expect(clockTime(at)).toBe("2:40 pm");
    expect(clockTime(new Date(2026, 11, 22, 0, 5).toISOString())).toBe("12:05 am");
  });
});

describe("what a new account asks next", () => {
  const ways = { whatsapp: true, number: true };
  it("confirms a number before anything else", () => {
    expect(nextAccountStep({ phoneConfirmed: null, email: "maya@example.com", startedWith: "email" }, ways)).toBe("confirm-number");
    expect(nextAccountStep({ phoneConfirmed: null, email: "", startedWith: "apple" }, ways)).toBe("confirm-number");
  });
  it("asks WhatsApp and text sign-ups for an email, then a name", () => {
    expect(nextAccountStep({ phoneConfirmed: "+447700900123", email: "", startedWith: "whatsapp" }, ways)).toBe("email");
    expect(nextAccountStep({ phoneConfirmed: "+447700900123", email: "", startedWith: "number" }, ways)).toBe("email");
    expect(nextAccountStep({ phoneConfirmed: "+447700900123", email: "maya@example.com", startedWith: "whatsapp" }, ways)).toBe("name");
    // Apple and Google bring their own email.
    expect(nextAccountStep({ phoneConfirmed: "+447700900123", email: "", startedWith: "google" }, ways)).toBe("name");
  });
  it("skips the number where nothing can confirm one yet", () => {
    expect(nextAccountStep({ phoneConfirmed: null, email: "maya@example.com", startedWith: "email" }, { whatsapp: false, number: false })).toBe("name");
  });
});

describe("the demo's WhatsApp check", () => {
  afterEach(() => vi.useRealTimers());
  it("sends nothing, and the message arrives a moment after it starts looking", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T02:00:00Z"));
    const backend = demoBackend();
    expect(backend.ways.whatsapp).toBe(true);
    const start = await backend.startWhatsApp!("signup");
    expect(start.message).toBe("Confirm my number for Commune. Code 482 913");
    expect(start.expiresAt).toBe("2026-12-22T02:10:00.000Z");
    expect(await backend.checkWhatsApp!(start.code)).toEqual({ status: "waiting" });
    vi.setSystemTime(new Date("2026-12-22T02:00:02Z"));
    expect(await backend.checkWhatsApp!(start.code)).toEqual({ status: "confirmed", phone: "+447700900123", fresh: true });
    expect(await backend.checkWhatsApp!("000000")).toEqual({ status: "expired" });
  });
  it("signs the sample account back in", async () => {
    const backend = demoBackend();
    const start = await backend.startWhatsApp!("signin");
    expect(start.message).toBe("Sign me in to Commune. Code 482 913");
    await backend.checkWhatsApp!(start.code);
    await new Promise((r) => setTimeout(r, 1900));
    expect(await backend.checkWhatsApp!(start.code)).toMatchObject({ status: "confirmed", fresh: false });
  });
});
