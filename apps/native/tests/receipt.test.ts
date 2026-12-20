// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readReceiptText, rowsOf, type Seen, type SeenText } from "../src/lib/receiptText";
import { addReceipt, parseReceipts, receiptName, removeReceipt } from "../src/lib/receiptPhotos";
import sampleReads from "./fixtures/receipt-seen.json";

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
    expect(read(TESCO)).toEqual({ amountMinor: 1942, amountSure: true, title: "Tesco", date: "2026-12-20", category: "Groceries", currency: "GBP" });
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
    expect(got).toEqual({ amountMinor: 5119, amountSure: true, title: "The Golden Lion", date: "2026-12-19", category: "Food", currency: null });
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
    expect(read([])).toEqual({ amountMinor: null, amountSure: false, title: null, date: null, category: null, currency: null });
    expect(read(["Gone for lunch", "Back at two"]).amountMinor).toBeNull();
  });
});

describe("receipt photos kept on the phone", () => {
  it("keeps one photo per bill and forgets it when removed", () => {
    const one = addReceipt({}, "exp-1", "receipt-a.jpg");
    const two = addReceipt(one, "exp-2", "receipt-b.jpg");
    expect(two).toEqual({ "exp-1": "receipt-a.jpg", "exp-2": "receipt-b.jpg" });
    expect(removeReceipt(two, "exp-1")).toEqual({ "exp-2": "receipt-b.jpg" });
    expect(removeReceipt(two, "exp-9")).toBe(two);
  });

  it("reads back only what looks like a saved photo", () => {
    expect(parseReceipts(JSON.stringify({ "exp-1": "receipt-a.jpg", "exp-2": 4, "": "x.jpg", "exp-3": "../../etc/passwd" }))).toEqual({ "exp-1": "receipt-a.jpg" });
    expect(parseReceipts("not json")).toEqual({});
    expect(parseReceipts(null)).toEqual({});
  });

  it("names a photo's file from the request that made the bill", () => {
    expect(receiptName("3f0c2d1e-aaaa-4bbb-8ccc-1234567890ab", "file:///tmp/ImagePicker/shot.PNG")).toBe("receipt-3f0c2d1e-aaaa-4bbb-8ccc-1234567890ab.png");
    expect(receiptName("abc", "file:///tmp/photo")).toBe("receipt-abc.jpg");
    expect(receiptName("a/b c", "x.heic")).toBe("receipt-abc.heic");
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
      expect(reads(name)).toEqual({ amountMinor: 8640, amountSure: true, title: "Tesco", date: "2026-12-20", category: "Groceries", currency: "GBP" });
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
