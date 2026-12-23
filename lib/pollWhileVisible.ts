/**
 * Calls `tick` now, then again after the delay it returns, but only while
 * the page is visible. Hidden (another tab, screen locked, app in the
 * background) → no requests; visible again → one call right away, then the
 * timer resumes. Returns a stop function for useEffect cleanup.
 *
 * Why: every open phone polls, and on the free Vercel / Supabase plans a
 * match day's requests are counted against the month. A phone in a pocket
 * with the page open would otherwise poll all day for nobody.
 *
 * `tick` handles its own errors and returns the next delay (so a caller can
 * back off after failures).
 */
export function pollWhileVisible(tick: () => Promise<number>): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let stopped = false;
  const visible = () => document.visibilityState === "visible";

  const run = async () => {
    timer = null;
    if (stopped || running || !visible()) return;
    running = true;
    const delay = await tick();
    running = false;
    if (!stopped && visible()) timer = setTimeout(run, delay);
  };

  const onVisibility = () => {
    if (!visible()) {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    } else if (timer === null) {
      void run();
    }
  };

  document.addEventListener("visibilitychange", onVisibility);
  void run();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
