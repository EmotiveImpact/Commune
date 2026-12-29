// @vitest-environment node
import { describe, expect, it } from "vitest";
import { firstName } from "../src/data/names";

describe("firstName", () => {
  it("never calls someone who has gone just “Former”", () => {
    expect(firstName("Former member")).toBe("Former member");
    expect(firstName("A former member")).toBe("A former member");
    expect(firstName("Maya Ferreira")).toBe("Maya");
    expect(firstName("Jean Phil Boa")).toBe("Jean Phil");
  });
});
