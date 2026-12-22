// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addsUp, readReceiptParts, readReceiptText, rowsOf, seenFromCorners, type CorneredText, type ItemLine, type Seen, type SeenText } from "../src/lib/receiptText";
import { addReceipt, ownerOf, parseReceipts, receiptName, removeReceipt } from "../src/lib/receiptPhotos";
import sampleReads from "./fixtures/receipt-seen.json";
import browserReads from "./fixtures/receipt-seen-web.json";
import longReads from "./fixtures/receipt-seen-long.json";
import smallReads from "./fixtures/receipt-seen-small.json";
import smallApple from "./fixtures/receipt-seen-small-apple.json";

type Line = string | [label: string, price: string] | { text: string; big: true };

/**
 * A receipt as the phone's reader hands it over: one piece per printed
 * string, a label and its price as two pieces, each with where it sits.
 * `tilt` turns the whole photo by that many degrees.
 */
function photo(lines: Line[], tilt = 0): Seen {
  const width = 1200, pitch = 46;
  const angle = (tilt * Math.PI) / 180;
  const turn = (x: number, y: number): [number, number] => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
  const out: SeenText[] = [];
  const piece = (text: string, x: number, y: number, height: number) => {
    const wide = text.length * height * 0.55;
    out.push({ text, left: turn(x, y), right: turn(x + wide, y), height });
  };
  lines.forEach((line, index) => {
    const y = 80 + index * pitch;
    if (typeof line === "string") piece(line, 100, y, 30);
    else if (Array.isArray(line)) { piece(line[0], 100, y, 30); piece(line[1], 900, y + 4, 30); }
    else piece(line.text, 300, y, 54);
  });
  // The reader gives pieces in no promised order.
  return { width, height: 80 + lines.length * pitch, lines: out.reverse() };
}

const read = (lines: Line[], tilt = 0, monthFirst = false) => readReceiptText(photo(lines, tilt), { today: "2026-12-20", monthFirst });

const TESCO: Line[] = [
  { text: "TESCO", big: true }, "Extra", "Kensington W8 5SA", "www.tesco.com", "VAT NO. GB 220 4302 31",
  ["OAT MILK 1L", "£1.95"], ["BANANAS LOOSE", "£0.87"], "0.415 kg @ £2.10/kg", ["SOURDOUGH LOAF", "£2.20"], ["CHEDDAR 350G", "£3.75"],
  ["Cheddar Clubcard Price", "-£0.75"], ["WASHING UP LIQUID", "£1.50"], ["OLIVE OIL 500ML", "£6.50"], ["EGGS FREE RANGE 12", "£3.40"],
  ["SUBTOTAL", "£19.42"], ["TOTAL", "£19.42"], ["VISA DEBIT", "£19.42"], "************4821", "CONTACTLESS",
  ["TOTAL SAVINGS", "£0.75"], ["Clubcard points this visit", "19"], "20/12/26 14:32 3204 041 2217 5567",
];

describe("reading a receipt", () => {
  it("reads a supermarket receipt: the total, not the subtotal or the savings", () => {
    expect(read(TESCO)).toMatchObject({ amountMinor: 1942, amountSure: true, title: "Tesco", date: "2026-12-20", category: "Groceries", currency: "GBP" });
  });

  it("reads the same receipt from a photo taken at an angle", () => {
    expect(read(TESCO, 9)).toEqual(read(TESCO));
    expect(read(TESCO, -14)).toEqual(read(TESCO));
  });

  it("puts a label and its price back on one row", () => {
    const rows = rowsOf(photo([["TOTAL", "£19.42"], ["CASH", "£20.00"]], 11));
    expect(rows.map((row) => row.text)).toEqual(["TOTAL £19.42", "CASH £20.00"]);
  });

  it("takes what was charged, not the cash handed over or the change", () => {
    const got = read(["CORNER STORE", "12 Mill Lane", ["MILK", "1.20"], ["BREAD", "1.85"], ["TOTAL", "3.05"], ["CASH", "10.00"], ["CHANGE", "6.95"], "18 Dec 2026 09:14"]);
    expect(got.amountMinor).toBe(305);
    expect(got.title).toBe("Corner Store");
    expect(got.date).toBe("2026-12-18");
  });

  it("takes the last total when service is added after the first", () => {
    const got = read([{ text: "THE GOLDEN LION", big: true }, "Pub & Kitchen", ["2 x Fish and chips", "31.00"], ["1 x Pie of the day", "14.50"], ["Total", "45.50"],
      ["Service 12.5%", "5.69"], ["Total to pay", "51.19"], "Thank you", "19/12/2026 20:41"]);
    expect(got).toMatchObject({ amountMinor: 5119, amountSure: true, title: "The Golden Lion", date: "2026-12-19", category: "Food", currency: null });
  });

  it("finds a total printed above its price", () => {
    expect(read(["LUIGI'S", "Table 4", ["Margherita", "11.00"], ["Tiramisu", "6.50"], "TOTAL", "£17.50", "VAT included"]).amountMinor).toBe(1750);
  });

  it("reads a total the reader spelt with a nought, and a comma for the pence", () => {
    expect(read(["BOULANGERIE PAUL", ["Baguette", "1,40"], ["Croissant x2", "2,60"], ["T0TAL", "4,00 €"]]).amountMinor).toBe(400);
  });

  it("reads thousands", () => {
    expect(read(["OAK FURNITURE CO LTD", ["Sofa", "1,249.00"], ["Delivery", "49.00"], ["Amount due", "£1,298.00"]]).amountMinor).toBe(129800);
  });

  it("guesses the largest price when nothing says total, and says it is unsure", () => {
    const got = read(["SUNNY CAFE", ["Flat white", "3.40"], ["Toastie", "6.20"], ["", "9.60"], "Card ending 4821"]);
    expect(got.amountMinor).toBe(960);
    expect(got.amountSure).toBe(false);
    expect(got.category).toBe("Food");
  });

  it("never takes VAT, a percentage, a weight or a date for the total", () => {
    const got = read(["HARDWARE & SON", ["Paint 2.50 l", "18.00"], "VAT 20.00%", ["VAT", "3.00"], "Date 12.12.26", ["Total", "18.00"]]);
    expect(got.amountMinor).toBe(1800);
    expect(got.date).toBe("2026-12-12");
    expect(got.category).toBe("Household");
  });

  it("names a shop it knows from anywhere on the receipt when the logo wasn't read", () => {
    const got = read(["Store 2417 Holloway Road", "Tel 020 7946 0000", ["PASTA", "0.95"], ["TOTAL", "0.95"], "Sainsbury's Supermarkets Ltd", "Thank you for shopping with us"]);
    expect(got.title).toBe("Sainsbury’s");
    expect(got.category).toBe("Groceries");
  });

  it("tidies a name printed in capitals and leaves short ones alone", () => {
    expect(read(["GREEN LANE HARDWARE LTD", ["Screws", "4.00"], ["TOTAL", "4.00"]]).title).toBe("Green Lane Hardware");
    expect(read(["DEB'S FISH BAR", ["Cod", "8.00"], ["TOTAL", "8.00"]]).title).toBe("Deb’s Fish Bar");
    expect(read(["KFC", ["Bucket", "14.99"], ["TOTAL", "14.99"]]).title).toBe("KFC");
    expect(read(["JD SPORTS", ["Socks", "9.00"], ["TOTAL", "9.00"]]).title).toBe("JD Sports");
    expect(read(["BOULANGERIE DU PORT", ["Baguette", "1,40"], ["TOTAL", "1,40"]]).title).toBe("Boulangerie du Port");
  });

  it("skips the address, phone number and VAT number when looking for the name", () => {
    expect(read(["VAT No 123 4567 89", "Tel: 01234 567890", "14 High Street", "Bloom Florist", ["Tulips", "12.00"], ["Total", "12.00"]]).title).toBe("Bloom Florist");
  });

  it("reads dates the British way, the American way in a dollar commune, and whichever way is possible", () => {
    expect(read(["SHOP ONE", ["Total", "5.00"], "03/04/2026"]).date).toBe("2026-04-03");
    expect(read(["SHOP ONE", ["Total", "5.00"], "03/04/2026"], 0, true).date).toBe("2026-03-04");
    expect(read(["SHOP ONE", ["Total", "5.00"], "11/25/2026"]).date).toBe("2026-11-25");
    expect(read(["SHOP ONE", ["Total", "5.00"], "Dec 3, 2026"]).date).toBe("2026-12-03");
    expect(read(["SHOP ONE", ["Total", "5.00"], "2026-11-30 18:02"]).date).toBe("2026-11-30");
    expect(read(["SHOP ONE", ["Total", "5.00"], "03DEC26"]).date).toBe("2026-12-03");
  });

  it("keeps no date from the future or from more than a year ago", () => {
    expect(read(["SHOP ONE", ["Total", "5.00"], "Best before 01/03/2027"]).date).toBeNull();
    expect(read(["SHOP ONE", ["Total", "5.00"], "Est. 01/01/1998"]).date).toBeNull();
  });

  it("says which money a receipt is printed in, and nothing when its signs disagree or are missing", () => {
    expect(read(["CAFE", ["Flat white", "£3.40"], ["TOTAL", "£3.40"]]).currency).toBe("GBP");
    expect(read(["DINER", ["Pancakes", "$9.00"], ["TOTAL", "$9.00"]]).currency).toBe("USD");
    expect(read(["BOULANGERIE PAUL", ["Baguette", "1,40"], ["TOTAL EUR", "1,40"]]).currency).toBe("EUR");
    expect(read(["DUTY FREE", ["Chocolate", "£4.00"], ["TOTAL", "€4.60"]]).currency).toBeNull();
    expect(read(["CAFE", ["Flat white", "3.40"], ["TOTAL", "3.40"]]).currency).toBeNull();
  });

  it("gives nothing for a photo with no text, or text with no prices", () => {
    expect(read([])).toEqual({ amountMinor: null, amountSure: false, title: null, date: null, category: null, currency: null, items: null });
    expect(read(["Gone for lunch", "Back at two"]).amountMinor).toBeNull();
  });
});

describe("receipt photos kept on the phone", () => {
  it("keeps a bill's photos, every part of a long receipt, and forgets them when removed", () => {
    const one = addReceipt({}, "exp-1", ["receipt-a.jpg"]);
    const two = addReceipt(one, "exp-2", ["receipt-b.jpg", "receipt-b-2.jpg", "receipt-b-3.jpg"]);
    expect(two).toEqual({ "exp-1": ["receipt-a.jpg"], "exp-2": ["receipt-b.jpg", "receipt-b-2.jpg", "receipt-b-3.jpg"] });
    expect(ownerOf(two, "receipt-b-2.jpg")).toBe("exp-2");
    expect(ownerOf(two, "receipt-z.jpg")).toBeNull();
    expect(removeReceipt(two, "exp-1")).toEqual({ "exp-2": ["receipt-b.jpg", "receipt-b-2.jpg", "receipt-b-3.jpg"] });
    expect(removeReceipt(two, "exp-9")).toBe(two);
    expect(addReceipt(two, "exp-3", [])).toBe(two);
  });

  it("reads back only what looks like a saved photo, including lists saved with one photo per bill", () => {
    expect(parseReceipts(JSON.stringify({ "exp-1": "receipt-a.jpg", "exp-2": 4, "": "x.jpg", "exp-3": "../../etc/passwd" }))).toEqual({ "exp-1": ["receipt-a.jpg"] });
    expect(parseReceipts(JSON.stringify({ "exp-1": ["receipt-a.jpg", "receipt-a-2.jpg", "../x.jpg", 7], "exp-2": [] }))).toEqual({ "exp-1": ["receipt-a.jpg", "receipt-a-2.jpg"] });
    expect(parseReceipts("not json")).toEqual({});
    expect(parseReceipts(null)).toEqual({});
  });

  it("names a photo's file from the request that made the bill, numbering a long receipt's later parts", () => {
    expect(receiptName("3f0c2d1e-aaaa-4bbb-8ccc-1234567890ab", "file:///tmp/ImagePicker/shot.PNG")).toBe("receipt-3f0c2d1e-aaaa-4bbb-8ccc-1234567890ab.png");
    expect(receiptName("abc", "file:///tmp/photo")).toBe("receipt-abc.jpg");
    expect(receiptName("a/b c", "x.heic")).toBe("receipt-abc.heic");
    expect(receiptName("abc", "file:///tmp/receipt-scan-1.jpg", 0)).toBe("receipt-abc.jpg");
    expect(receiptName("abc", "file:///tmp/receipt-scan-2.jpg", 1)).toBe("receipt-abc-2.jpg");
    expect(receiptName("abc", "file:///tmp/IMG_3.HEIC", 2)).toBe("receipt-abc-3.heic");
  });
});

/**
 * What Apple's reader really gave for six sample receipt photos (drawn for the
 * purpose, shot at a slant, one faint), recorded on a Mac with
 * modules/receipt-text/tests/run.sh. Its habits are in here: a price read
 * level while its label carries the slant, "1, 63" with a space, a split line.
 */
describe("what Apple's reader gave for the sample photos", () => {
  const seen = sampleReads as unknown as Record<string, Seen>;
  const reads = (name: string) => readReceiptText(seen[name], { today: "2026-12-20" });

  it("reads a supermarket receipt, photographed or scanned", () => {
    for (const name of ["supermarket.jpg", "supermarket-scanned.jpg"]) {
      expect(reads(name)).toMatchObject({ amountMinor: 8640, amountSure: true, title: "Tesco", date: "2026-12-20", category: "Groceries", currency: "GBP" });
    }
  });
  it("takes the total to pay at a pub, after service", () => {
    expect(reads("pub.jpg")).toMatchObject({ amountMinor: 10643, amountSure: true, title: "The Golden Lion", date: "2026-12-19", category: "Food" });
  });
  it("takes the total on a faint corner shop receipt, never the cash handed over or the change", () => {
    expect(reads("corner-shop-faint.jpg")).toMatchObject({ amountMinor: 1109, amountSure: true, title: "Park Street News", date: "2026-12-18" });
  });
  it("says a receipt in euros is in euros", () => {
    expect(reads("bakery-euros.jpg")).toMatchObject({ amountMinor: 3120, title: "Boulangerie du Port", date: "2026-12-17", category: "Food", currency: "EUR" });
  });
  it("offers the largest figure, unsure, when no line says total", () => {
    expect(reads("cafe-no-total.jpg")).toMatchObject({ amountMinor: 1700, amountSure: false, title: "Sunny Side Cafe", category: "Food" });
  });
});

describe("reading what was bought", () => {
  const seen = sampleReads as unknown as Record<string, Seen>;
  const reads = (name: string) => readReceiptText(seen[name], { today: "2026-12-20" });
  const names = (lines: ItemLine[]) => lines.map((line) => line.units > 1 ? `${line.name} ${line.unit + 1}/${line.units}` : line.name);

  it("reads every line of the pub receipt, one line for each thing, and keeps the service apart", () => {
    const got = reads("pub.jpg");
    expect(names(got.items!.lines)).toEqual(["Fish and chips 1/2", "Fish and chips 2/2", "Pie of the day", "Halloumi burger", "Pale ale pint 1/3", "Pale ale pint 2/3",
      "Pale ale pint 3/3", "Lemonade", "Sticky toffee pudding 1/2", "Sticky toffee pudding 2/2"]);
    expect(got.items!.lines.map((line) => line.minor)).toEqual([1550, 1550, 1450, 1350, 580, 580, 580, 320, 750, 750]);
    expect(got.items!.extras).toEqual([{ kind: "service", name: "Service 12.5%", minor: 1183 }]);
    expect(addsUp(got.items!, got.amountMinor!)).toEqual({ itemsMinor: 9460, extrasMinor: 1183, offByMinor: 0 });
  });

  it("adds up on every sample photo Apple's reader saw", () => {
    for (const name of Object.keys(seen)) {
      const got = reads(name);
      expect(addsUp(got.items!, got.amountMinor!).offByMinor, name).toBe(0);
    }
  });

  it("puts a weighed thing's price with it, never the price a kilo, and takes a discount off the line above", () => {
    const lines = reads("supermarket.jpg").items!.lines;
    expect(lines.find((line) => line.name === "Bananas loose")?.minor).toBe(87);
    expect(lines.some((line) => /kg @/.test(line.name))).toBe(false);
    expect(lines.find((line) => line.name === "Mature cheddar 550G")?.minor).toBe(425);
  });

  it("counts a few at the end only when they cost the same each, and keeps a pack size as it is", () => {
    const lines = reads("bakery-euros.jpg").items!.lines;
    expect(names(lines)).toEqual(["Baguette tradition 1/2", "Baguette tradition 2/2", "Croissant 1/4", "Croissant 2/4", "Croissant 3/4", "Croissant 4/4",
      "Tarte aux pommes", "Café crème 1/3", "Café crème 2/3", "Café crème 3/3"]);
    expect(reads("supermarket.jpg").items!.lines.find((line) => line.name.startsWith("Chopped tomatoes"))).toMatchObject({ name: "Chopped tomatoes X6", units: 1, minor: 330 });
  });

  it("shares the pennies of an uneven count so the lines still come to what was printed", () => {
    const got = read([["3 x Pint", "14.00"], ["TOTAL", "14.00"]]);
    expect(got.items!.lines.map((line) => line.minor)).toEqual([467, 467, 466]);
  });

  it("reads '2 @ 1.50' and a price printed on the row under its name", () => {
    const got = read([["Cola 2 @ 1.50", "3.00"], "BANANAS LOOSE", ["0.415 kg @ £2.10/kg", "£0.87"], "Garlic bread", "4.50", ["TOTAL", "8.37"]]);
    expect(names(got.items!.lines)).toEqual(["Cola 1/2", "Cola 2/2", "Bananas loose", "Garlic bread"]);
    expect(addsUp(got.items!, got.amountMinor!).offByMinor).toBe(0);
  });

  it("keeps a tip, a fee and a discount at the foot as extras, and the discount below zero", () => {
    const got = read([["Pizza", "12.00"], ["Salad", "8.00"], ["Subtotal", "20.00"], ["Discount 10%", "-2.00"], ["Delivery fee", "2.99"], ["Tip", "3.00"], ["TOTAL", "23.99"]]);
    expect(got.items!.extras).toEqual([{ kind: "discount", name: "Discount 10%", minor: -200 }, { kind: "fee", name: "Delivery fee", minor: 299 }, { kind: "service", name: "Tip", minor: 300 }]);
    expect(addsUp(got.items!, 2399).offByMinor).toBe(0);
  });

  it("says how far off it is when a line was missed", () => {
    const got = read([["Pizza", "12.00"], ["TOTAL", "20.00"]]);
    expect(addsUp(got.items!, got.amountMinor!).offByMinor).toBe(800);
  });

  it("never takes the card line, the cash, the change or the VAT for something bought", () => {
    const got = reads("corner-shop-faint.jpg");
    expect(names(got.items!.lines)).toEqual(["Milk 2L", "Bread white", "Tea bags 80", "Light bulb E27", "Foil 10M"]);
    expect(got.items!.extras).toEqual([]);
  });

  it("finds nothing bought on a receipt with only a total", () => {
    expect(read([["TOTAL", "12.00"], ["VISA", "12.00"]]).items).toBeNull();
  });
});

/**
 * What the browser's reader (PP-OCRv6 tiny, web-reader/) really gave for the
 * same six photos, recorded through the built reader in Chromium. It reads a
 * piece of text as four corners rather than two edges, and once took the C of
 * a typewriter font for a small c.
 */
describe("what the browser's reader gave for the same photos", () => {
  const web = browserReads as unknown as Record<string, { width: number; height: number; boxes: CorneredText[] }>;
  const apple = sampleReads as unknown as Record<string, Seen>;
  const today = { today: "2026-12-20" };

  it("turns four corners into the middle of each side and the height", () => {
    const seen = seenFromCorners(100, 50, [{ text: "TOTAL", corners: [[10, 10], [60, 14], [60, 24], [10, 20]] }]);
    expect(seen.lines).toEqual([{ text: "TOTAL", left: [10, 15], right: [60, 19], height: 10 }]);
  });

  it("finds the same total, shop, date, money and items as Apple's reader on every photo", () => {
    expect(Object.keys(web).sort()).toEqual(Object.keys(apple).sort());
    for (const name of Object.keys(apple)) {
      const { width, height, boxes } = web[name];
      expect(readReceiptText(seenFromCorners(width, height, boxes), today), name).toEqual(readReceiptText(apple[name], today));
    }
  });
});

describe("a long receipt in parts", () => {
  // A made-up 46-item shop, read by the browser's reader: the whole receipt in
  // one photo, three squared-up scans that overlap by a few lines (each with a
  // line cut in half at the join), the middle scanned twice, the three scans
  // stacked into one picture, and three ordinary photos at an angle.
  const long = longReads as unknown as Record<string, { width: number; height: number; boxes: CorneredText[] }>;
  const seen = (name: string) => seenFromCorners(long[name].width, long[name].height, long[name].boxes);
  const today = { today: "2026-12-21" };
  const whole = readReceiptText(seen("whole.jpg"), today);
  const sum = (items: NonNullable<typeof whole.items>) => addsUp(items, 10851);
  // Each photo is read afresh, so a name can come back a letter different ("500G", "50OG"); every price and count must match.
  const shape = (reading: typeof whole) => ({ ...reading, items: { extras: reading.items?.extras, lines: reading.items?.lines.map(({ name: _name, ...rest }) => rest) } });
  const sameAsWhole = (reading: typeof whole) => {
    expect(shape(reading)).toEqual(shape(whole));
    const names = (r: typeof whole) => r.items!.lines.map((line) => line.name.toLowerCase());
    expect(names(reading).filter((name, index) => name === names(whole)[index]).length).toBeGreaterThanOrEqual(50);
  };

  it("reads the whole receipt from one photo taken further back", () => {
    expect(whole).toMatchObject({ amountMinor: 10851, amountSure: true, title: "Harrow & Field", date: "2026-12-21" });
    expect(whole.items!.lines).toHaveLength(55);
    expect(sum(whole.items!).offByMinor).toBe(0);
  });

  it("joins three photos where their lines repeat, so each thing counts once", () => {
    const joined = readReceiptParts(["part1.jpg", "part2.jpg", "part3.jpg"].map(seen), today);
    expect(joined).toMatchObject({ parts: 3, unjoined: 0 });
    sameAsWhole(joined.reading);
  });

  it("joins them in whatever order they were taken", () => {
    for (const order of [["part3.jpg", "part1.jpg", "part2.jpg"], ["part1.jpg", "part3.jpg", "part2.jpg"], ["part2.jpg", "part3.jpg", "part1.jpg"]]) {
      sameAsWhole(readReceiptParts(order.map(seen), today).reading);
    }
  });

  it("joins ordinary photos at an angle, and a mix of the two", () => {
    sameAsWhole(readReceiptParts(["shot1.jpg", "shot2.jpg", "shot3.jpg"].map(seen), today).reading);
    sameAsWhole(readReceiptParts(["part1.jpg", "shot2.jpg", "part3.jpg"].map(seen), today).reading);
  });

  it("counts a part photographed twice once", () => {
    const again = readReceiptParts(["part1.jpg", "part2.jpg", "part2-again.jpg", "part3.jpg"].map(seen), today);
    expect(again.unjoined).toBe(0);
    sameAsWhole(again.reading);
  });

  it("says when two photos share no line, and the adding-up shows what is missing", () => {
    const gap = readReceiptParts(["part1.jpg", "part3.jpg"].map(seen), today);
    expect(gap.unjoined).toBe(1);
    expect(gap.reading.amountMinor).toBe(10851);
    expect(sum(gap.reading.items!).offByMinor).toBe(5370);
  });

  it("would count the shared lines twice if the photos were stacked into one picture", () => {
    const stacked = readReceiptText(seen("stacked.jpg"), today);
    expect(sum(stacked.items!).offByMinor).toBeLessThan(0);
  });

  it("reads one photo the same either way", () => {
    expect(readReceiptParts([seen("whole.jpg")], today)).toEqual({ reading: whole, parts: 1, unjoined: 0 });
  });

  it("joins made-up parts whose shared rows sit at different sizes", () => {
    const lines: Line[] = [{ text: "CORNER SHOP", big: true }, ...Array.from({ length: 18 }, (_, n): Line => [`THING NUMBER ${n + 1}`, `£${n + 1}.00`]), ["TOTAL", "£171.00"]];
    const top = photo(lines.slice(0, 12)), bottom = photo(lines.slice(9), 3);
    // The second photo was taken closer: everything on it is half as big again.
    const closer = { ...bottom, lines: bottom.lines.map((line) => ({ ...line, left: [line.left[0] * 1.5, line.left[1] * 1.5] as [number, number], right: [line.right[0] * 1.5, line.right[1] * 1.5] as [number, number], height: line.height * 1.5 })) };
    const joined = readReceiptParts([top, closer], { today: "2026-12-20" });
    expect(joined.unjoined).toBe(0);
    expect(joined.reading.items!.lines.map((line) => line.name)).toEqual(Array.from({ length: 18 }, (_, n) => `Thing number ${n + 1}`));
    expect(joined.reading.amountMinor).toBe(17100);
  });

  it("knows a weighed line when the reader misses its @", () => {
    const shop = read([{ text: "MARKET", big: true }, ["BANANAS LOOSE", "£0.92"], "0.440 kg £2.10/kg", ["BREAD", "£1.35"], ["TOTAL", "£2.27"]]);
    expect(shop.items!.lines.map((line) => [line.name, line.minor])).toEqual([["Bananas loose", 92], ["Bread", 135]]);
  });
});

describe("small pictures and other tills", () => {
  // Two receipts saved from web pages, each a few hundred pixels tall, read by
  // the browser's reader after drawing them 2000 pixels long, and the American
  // one as it was read before, at its own size. Private codes were left out.
  const small = smallReads as unknown as Record<string, { width: number; height: number; boxes: CorneredText[] }>;
  const seen = (name: string) => seenFromCorners(small[name].width, small[name].height, small[name].boxes);
  const today = { today: "2026-12-20" };
  const named = (lines: ItemLine[]) => lines.map((line) => [line.name, line.minor]);

  it("reads every item on an American receipt, without the tax code after each price, and the sales tax added on top", () => {
    const shop = readReceiptText(seen("trader-joes.png"), today);
    expect(shop.amountMinor).toBe(4559);
    expect(shop.currency).toBe("USD");
    expect(shop.items!.lines).toHaveLength(14);
    expect(named(shop.items!.lines).slice(0, 3)).toEqual([["Jasmine bush 6\"", 899], ["Recycled bath tissue 2PLY", 499], ["Milk half gallon lon fat 2%", 249]]);
    expect(shop.items!.extras).toEqual([{ kind: "fee", name: "State tax", minor: 126 }]);
    expect(addsUp(shop.items!, 4559).offByMinor).toBe(0);
  });

  it("reads the same two receipts from Apple's reader, enlarged the same way", () => {
    // Read on a Mac with the phone's own Swift code (modules/receipt-text/tests/run.sh).
    const apple = smallApple as unknown as Record<string, Seen>;
    const shop = readReceiptText(apple["trader-joes.png"], today);
    expect(shop.amountMinor).toBe(4559);
    expect(shop.items!.lines).toHaveLength(14);
    // It read the tax as $1.25, so the check finds a cent missing.
    expect(shop.items!.extras).toEqual([{ kind: "fee", name: "State tax", minor: 125 }]);
    expect(addsUp(shop.items!, 4559).offByMinor).toBe(1);
    const steak = readReceiptText(apple["black-hide.png"], today);
    expect(steak.amountMinor).toBe(33400);
    // "39:0" is read as 39.0; "85.0" came out as "850" with no point, so the eye fillet is missing and the check says £83.
    expect(named(steak.items!.lines)).toEqual([["Entrée platter", 3900], ["Striploin 300G", 7800], ["Rib eye 350G", 9800], ["Cheddar mash", 1050], ["Cheddar mash", 1050], ["Red wine", 1500]]);
    expect(addsUp(steak.items!, 33400).offByMinor).toBe(8300);
  });

  it("keeps the lines apart when the reader boxes several lines as one", () => {
    const rows = rowsOf(seen("trader-joes-small.png"));
    expect(rows.some((row) => /SLICED BLACK OLIVES/.test(row.text) && /SUBTOTAL/.test(row.text))).toBe(false);
    expect(rows.find((row) => /SUBTOTAL/.test(row.text))!.text.length).toBeLessThan(80);
  });

  it("reads prices printed with one figure after the point, and a time with a dot is never one", () => {
    const steak = readReceiptText(seen("black-hide.png"), today);
    expect(steak.amountMinor).toBe(33400);
    expect(steak.title).toBe("Black Hide");
    // The reader took a 96.0 for 98.0, so it comes out £2 over: the adding-up check says so.
    expect(named(steak.items!.lines)).toEqual([["Entrée platter", 3900], ["Striploin 300G", 7800], ["Eyefillet 270G", 8500], ["Ib eye 350G", 9800], ["Cheooar mash", 1050], ["Cheooar mash", 1050], ["Red wne", 1500]]);
    expect(addsUp(steak.items!, 33400).offByMinor).toBe(-200);
  });

  it("only reads one-place figures as prices when the receipt prints its prices that way", () => {
    const mixed = read([{ text: "DELI", big: true }, ["HAM 0.5 KG", "£4.50"], ["SPRITZ 12.5", "£6.00"], ["TOTAL", "£10.50"]]);
    expect(named(mixed.items!.lines)).toEqual([["Ham 0.5 kg", 450], ["Spritz 12.5", 600]]);
    const tenths = read([{ text: "GRILL", big: true }, "Time: 19.05", ["1 BURGER", "16.5"], ["2 CHIPS", "9.0"], ["1 COLA", "4:5"], ["TOTAL", "30.0"]]);
    expect(tenths.amountMinor).toBe(3000);
    // Apple's reader took the point of "4.5" for a colon.
    expect(named(tenths.items!.lines)).toEqual([["Burger", 1650], ["Chips", 450], ["Chips", 450], ["Cola", 450]]);
  });

  it("drops the code a till prints after a price, but not a weight", () => {
    const codes = read([{ text: "MARKET", big: true }, ["BREAD", "£1.35 A"], ["MILK", "0.95 B"], ["APPLES", "1.20 kg"], ["TOTAL", "£2.30"]]);
    expect(named(codes.items!.lines)).toEqual([["Bread", 135], ["Milk", 95]]);
  });

  it("leaves VAT out where prices already include it", () => {
    const pub = read([{ text: "THE CROWN", big: true }, ["2 PINTS", "£11.00"], ["CRISPS", "£1.50"], ["TOTAL", "£12.50"], ["VAT 20%", "£2.08"]]);
    expect(pub.items!.extras).toEqual([]);
    const shop = read([{ text: "CORNER STORE", big: true }, ["SODA", "$2.00"], ["CHIPS", "$3.00"], ["SUBTOTAL", "$5.00"], ["TAX", "$0.44"], ["TOTAL", "$5.44"]]);
    expect(shop.items!.extras).toEqual([{ kind: "fee", name: "Tax", minor: 44 }]);
  });

  it("ends the list at a Subtotal the reader misspelt", () => {
    const misread = read([{ text: "CAFE", big: true }, ["TEA", "£2.00"], ["SCONE", "£3.00"], ["Subtotw", "£5.00"], ["TOTAL", "£5.00"]]);
    expect(named(misread.items!.lines)).toEqual([["Tea", 200], ["Scone", 300]]);
  });
});
