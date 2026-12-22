// @vitest-environment node
import { describe, expect, it } from "vitest";
import { joinLinkFrom, joinLinkParams, joinLinkRoute } from "../src/opening/joinLink";

const CODE = "0123456789abcdef0123456789abcdef";

describe("a join link opened while signed out", () => {
  it("is carried from screen to screen and leads back to its commune", () => {
    const code = joinLinkFrom({ code: CODE });
    expect(code).toEqual({ kind: "code", token: CODE });
    expect(joinLinkFrom(joinLinkParams(code))).toEqual(code);
    expect(joinLinkRoute(code!)).toEqual({ pathname: "/join-code/[token]", params: { token: CODE } });
    const invite = joinLinkFrom({ invite: "inv_Abc-123" });
    expect(joinLinkFrom(joinLinkParams(invite))).toEqual(invite);
    expect(joinLinkRoute(invite!)).toEqual({ pathname: "/join/[token]", params: { token: "inv_Abc-123" } });
  });
  it("ignores anything that is not a plain token", () => {
    expect(joinLinkFrom({})).toBeNull();
    expect(joinLinkFrom({ code: "../settings" })).toBeNull();
    expect(joinLinkFrom({ invite: "" })).toBeNull();
    expect(joinLinkFrom({ code: ["a", "b"] })).toBeNull();
    expect(joinLinkParams(null)).toEqual({});
  });
});
