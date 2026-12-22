import { describe, expect, it } from "vitest";
import { noteKind, readNote, ruleLines, writeNote } from "../src/lib/noteKinds";

describe("note kinds", () => {
  it("reads the web's kinds, the old phone kind and Landlord", () => {
    expect(noteKind("Wi-Fi")).toBe("wifi");
    expect(noteKind("Keys / door")).toBe("keys");
    expect(noteKind("Codes")).toBe("keys");
    expect(noteKind("Landlord")).toBe("contacts");
    expect(noteKind(undefined)).toBe("other");
    expect(noteKind("Something new")).toBe("other");
  });

  it("writes only the chosen kind's fields, under the web's labels", () => {
    const draft = { ...readNote(null), title: "Wi-Fi", values: { Network: "Park-5G", Password: "plantpot", Phone: "0207" } };
    const out = writeNote(draft, null);
    expect(out).toMatchObject({ title: "Wi-Fi", pill: "Wi-Fi", facts: [["Network", "Park-5G"], ["Password", "plantpot"]] });
  });

  it("keeps extra details and the web's own facts through an edit", () => {
    const note = { id: "n", title: "Landlord", pill: "Landlord", body: "Weekdays only",
      facts: [["Contact name", "Sarah"], ["Phone", "020 7946 0182"], ["Meter", "Under the stairs"], ["Who can see", "Everyone in this commune"], ["This Hub", "Pinned"]] as Array<[string, string]> };
    const draft = readNote(note);
    expect(draft.kind).toBe("contacts");
    expect(draft.values).toMatchObject({ "Contact name": "Sarah", Role: "Landlord", Phone: "020 7946 0182" });
    expect(draft.extra).toEqual([["Meter", "Under the stairs"]]);
    const out = writeNote(draft, note);
    expect(out).toMatchObject({ pill: "Contacts", lede: "Weekdays only", body: "Weekdays only" });
    expect("facts" in out && out.facts).toEqual([["Contact name", "Sarah"], ["Role", "Landlord"], ["Phone", "020 7946 0182"], ["Meter", "Under the stairs"],
      ["Who can see", "Everyone in this commune"], ["This Hub", "Pinned"]]);
  });

  it("asks for something to save", () => {
    expect(writeNote({ ...readNote(null), title: "" }, null)).toEqual({ error: "Give the note a title." });
    expect(writeNote({ kind: "rules", title: "House rules", values: {}, extra: [], body: " " }, null)).toEqual({ error: "Write down at least one rule." });
    expect(writeNote({ kind: "other", title: "Meter", values: {}, extra: [["Meter", ""]], body: "" }, null)).toEqual({ error: "Each extra detail needs a label and what it says." });
  });

  it("reads house rules one a line", () => {
    expect(ruleLines("- Quiet after 11\n\n2. Shoes off\n• Guests: ask first")).toEqual(["Quiet after 11", "Shoes off", "Guests: ask first"]);
  });
});
