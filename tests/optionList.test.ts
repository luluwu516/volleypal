import { describe, expect, it } from "vitest";
import { isHttpUrl, parseOptions, serializeOptions } from "@/lib/optionList";

describe("parseOptions", () => {
  it("only an http(s) address after | becomes a link", () => {
    expect(parseOptions("Chick-fil-A | https://example.com/a\nTP Tea")).toEqual([
      { name: "Chick-fil-A", url: "https://example.com/a" },
      { name: "TP Tea", url: "" },
    ]);
    for (const line of ["Pizza | Hut", "X | javascript:alert(1)", "Y | data:text/html,hi"]) {
      expect(parseOptions(line)).toEqual([{ name: line, url: "" }]);
    }
  });

  it("round-trips what the editor writes", () => {
    const raw = "A | https://a.example\nPizza | Hut\nB";
    expect(serializeOptions(parseOptions(raw))).toBe(raw);
  });
});

describe("isHttpUrl", () => {
  it("needs a scheme and a host", () => {
    expect(isHttpUrl("https://docs.google.com/x")).toBe(true);
    expect(isHttpUrl("HTTP://a.b")).toBe(true);
    expect(isHttpUrl("https://")).toBe(false);
    expect(isHttpUrl("www.example.com")).toBe(false);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
  });
});
