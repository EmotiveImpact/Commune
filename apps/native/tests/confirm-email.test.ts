// @vitest-environment node
import { describe, expect, it } from "vitest";
import { accountKey, emailToConfirm, looksLikeEmail, ownEmail } from "../src/lib/account";
import { demoBackend } from "../src/lib/demo";
import { addsEmail } from "../src/opening/engine";

const signUp = async (typed?: string) => {
  const backend = demoBackend();
  backend.startFresh!("Sam", typed);
  await backend.signIn("", "");
  return backend;
};

describe("confirming an email later", () => {
  it("is for people who started with WhatsApp or a texted code, and nobody else", () => {
    const phoneConfirmed = "+447700900123";
    expect(addsEmail({ returning: false, phoneConfirmed, startedWith: "whatsapp" })).toBe(true);
    expect(addsEmail({ returning: false, phoneConfirmed, startedWith: "number" })).toBe(true);
    for (const startedWith of ["email", "apple", "google"]) expect(addsEmail({ returning: false, phoneConfirmed, startedWith })).toBe(false);
    expect(addsEmail({ returning: true, phoneConfirmed, startedWith: "whatsapp" })).toBe(false);
  });

  it("never passes a typed address off as the account's email", async () => {
    const user = (await (await signUp("sam@example.com")).me())!;
    expect(user.email).toBe("");
    expect(user.emailVerified).toBe(false);
    expect(emailToConfirm(user)).toBe("sam@example.com");
    expect(ownEmail(user)).toBe("sam@example.com");
  });

  it("confirms from the button, and pressing it again changes nothing", async () => {
    const backend = await signUp("sam@example.com");
    const before = accountKey(await backend.me());
    expect(await backend.confirmEmail!("demo")).toEqual({ status: "confirmed", email: "sam@example.com" });
    expect(await backend.confirmEmail!("demo")).toEqual({ status: "confirmed", email: "sam@example.com" });
    const user = (await backend.me())!;
    expect(user.email).toBe("sam@example.com");
    expect(emailToConfirm(user)).toBeNull();
    // What this phone keeps for the account stays theirs.
    expect(accountKey(user)).toBe(before);
  });

  it("lets a mistyped address be put right", async () => {
    const backend = await signUp("sma@example.com");
    await backend.addEmail!("sam@example.com");
    expect(emailToConfirm(await backend.me())).toBe("sam@example.com");
  });

  it("says when somebody else has confirmed the address, and leaves it unconfirmed", async () => {
    const taken = (await demoBackend().me())!.email;
    const backend = await signUp(taken);
    expect(await backend.confirmEmail!("demo")).toEqual({ status: "taken", email: taken });
    expect(emailToConfirm(await backend.me())).toBe(taken);
  });

  it("asks nothing of someone who proved their email on the way in", async () => {
    expect(emailToConfirm(await (await signUp()).me())).toBeNull();
    expect(emailToConfirm(await demoBackend().me())).toBeNull();
    expect(accountKey({ id: "u1", name: "Sam", email: "" })).toBe("u1");
    expect(accountKey(null)).toBeNull();
  });

  it("reads an address the way people type one", () => {
    expect(looksLikeEmail(" sam@example.co.uk ")).toBe(true);
    expect(looksLikeEmail("sam@example")).toBe(false);
  });
});
