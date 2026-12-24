import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pollWhileVisible } from "@/lib/pollWhileVisible";

// A stand-in for the browser's document: visibility plus its event.
class FakeDocument extends EventTarget {
  visibilityState: "visible" | "hidden" = "visible";
  set(state: "visible" | "hidden") {
    this.visibilityState = state;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

let doc: FakeDocument;
beforeEach(() => {
  vi.useFakeTimers();
  doc = new FakeDocument();
  vi.stubGlobal("document", doc);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("pollWhileVisible", () => {
  it("polls at the returned delay, stops while hidden, polls at once when shown", async () => {
    const tick = vi.fn(async () => 10_000);
    const stop = pollWhileVisible(tick);
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).toHaveBeenCalledTimes(2);

    doc.set("hidden");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(2);

    doc.set("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).toHaveBeenCalledTimes(4);

    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(4);
  });

  it("a page opened in the background waits until it is shown", async () => {
    doc.visibilityState = "hidden";
    const tick = vi.fn(async () => 10_000);
    pollWhileVisible(tick);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).not.toHaveBeenCalled();
    doc.set("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("uses each delay the tick returns (backoff)", async () => {
    const delays = [5_000, 20_000, 5_000];
    const tick = vi.fn(async () => delays.shift() ?? 5_000);
    pollWhileVisible(tick);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it("hidden and shown again within the delay: the old timer doesn't start a second loop", async () => {
    const tick = vi.fn(async () => 1_000);
    pollWhileVisible(tick);
    await vi.advanceTimersByTimeAsync(0);
    doc.set("hidden");
    await vi.advanceTimersByTimeAsync(300);
    doc.set("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(2);
    // One call per 1 000 ms from here, not two.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(tick).toHaveBeenCalledTimes(5);
  });

  it("hidden and shown again during a slow tick doesn't start a second loop", async () => {
    let finish!: () => void;
    const tick = vi.fn(
      () => new Promise<number>((r) => (finish = () => r(10_000))),
    );
    pollWhileVisible(tick);
    doc.set("hidden");
    doc.set("visible");
    expect(tick).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).toHaveBeenCalledTimes(2);
  });
});
