import { describe, it, expect } from "vitest";
import {
  composeBody,
  isValidLocationKey,
  locationLabel,
} from "../lib/emergency-broadcast/templates";

describe("isValidLocationKey", () => {
  it("accepts fixed keys", () => {
    expect(isValidLocationKey("sideline", 4)).toBe(true);
    expect(isValidLocationKey("entrance", 4)).toBe(true);
    expect(isValidLocationKey("other", 4)).toBe(true);
  });

  it("accepts court_N within num_courts range", () => {
    expect(isValidLocationKey("court_1", 4)).toBe(true);
    expect(isValidLocationKey("court_4", 4)).toBe(true);
  });

  it("rejects court_N beyond num_courts", () => {
    // 5th court doesn't exist for a 4-court tournament — must not fall
    // through to the composer where it would render "場地5".
    expect(isValidLocationKey("court_5", 4)).toBe(false);
    expect(isValidLocationKey("court_0", 4)).toBe(false);
  });

  it("rejects garbage keys", () => {
    expect(isValidLocationKey("court_abc", 4)).toBe(false);
    expect(isValidLocationKey("random", 4)).toBe(false);
    expect(isValidLocationKey("", 4)).toBe(false);
  });
});

describe("locationLabel", () => {
  it("renders court numbers", () => {
    expect(locationLabel("court_1")).toBe("場地1");
    expect(locationLabel("court_3")).toBe("場地3");
  });

  it("renders fixed keys", () => {
    expect(locationLabel("sideline")).toBe("場邊");
    expect(locationLabel("entrance")).toBe("入口處");
  });

  it("renders 'other' with free-text suffix, trimmed", () => {
    expect(locationLabel("other", "  停車場  ")).toBe("其他: 停車場");
    expect(locationLabel("other", "")).toBe("其他");
    expect(locationLabel("other", null)).toBe("其他");
  });
});

describe("composeBody", () => {
  // The whole sentence every phone shows, compared exactly: a missing
  // location, a stray "null" or a broken separator should all fail here.
  it("equipment, several items, on a court", () => {
    expect(
      composeBody({ issue: "equipment", location_key: "court_2", item_keys: ["whistle", "scoresheet"] }),
    ).toBe("🆘 球員廣播: 缺少比賽器材 · 需要 哨子、記錄單 · 地點 場地2");
  });

  it("injury, one item, at the sideline", () => {
    expect(composeBody({ issue: "injury", location_key: "sideline", item_keys: ["ice"] })).toBe(
      "🆘 球員廣播: 有人受傷 需要急救用品 · 需要 冰塊 · 地點 場邊",
    );
  });

  it("no items: the 需要 part is left out", () => {
    expect(composeBody({ issue: "equipment", location_key: "entrance", item_keys: [] })).toBe(
      "🆘 球員廣播: 缺少比賽器材 · 地點 入口處",
    );
  });

  it("'other' carries its free text, trimmed, for both item and location", () => {
    expect(
      composeBody({
        issue: "injury",
        location_key: "other",
        location_other: " 停車場 ",
        item_keys: ["other"],
        item_other: "止痛藥 ",
      }),
    ).toBe("🆘 球員廣播: 有人受傷 需要急救用品 · 需要 其他: 止痛藥 · 地點 其他: 停車場");
  });

  it("'other' with no free text reads 其他, never 'null' or an empty suffix", () => {
    // The API route rejects an empty item_other, but the composer must still
    // produce a clean sentence if it ever gets one.
    expect(
      composeBody({
        issue: "injury",
        location_key: "other",
        location_other: "",
        item_keys: ["other"],
        item_other: null,
      }),
    ).toBe("🆘 球員廣播: 有人受傷 需要急救用品 · 需要 其他 · 地點 其他");
  });
});
