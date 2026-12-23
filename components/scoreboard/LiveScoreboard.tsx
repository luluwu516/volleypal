"use client";

import { useEffect, useRef, useState } from "react";
import { WifiOff } from "lucide-react";
import type { Match, MatchSet, Tournament } from "@/lib/db/types";
import { pollWhileVisible } from "@/lib/pollWhileVisible";
import type { Source } from "@/lib/tournamentFormat";
import { matchLabel, refereeLabel, teamOrSource } from "@/lib/matchLabels";
import { MatchTimer } from "@/components/MatchTimer";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { fmtTime } from "@/lib/formatTime";

// Small hook wrapping navigator.onLine. Tells us whether the device thinks
// it has connectivity so we can differentiate "server error" from "you're
// on airplane mode and there's nothing we can do".
function useOnline(): boolean {
  const [online, setOnline] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

type TeamName = { id: string; name: string };

// /api/scores sends only these columns (it is public and CDN-cached).
interface ApiPayload {
  tournament: Pick<Tournament, "num_courts" | "group_stage_time_limit_min"> | null;
  teams: TeamName[];
  matches: Match[];
  sets: MatchSet[];
}

const BASE_POLL_MS = 5_000;
const MAX_POLL_MS = 60_000;

export function LiveScoreboard() {
  const [data, setData] = useState<ApiPayload | null>(null);
  // stale = we're currently in a network-blip state but showing the last-good data.
  const [stale, setStale] = useState(false);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const online = useOnline();
  // Track first-fetch state via ref so the polling effect doesn't re-subscribe
  // every time we get a new payload.
  const hasDataRef = useRef(false);

  useEffect(() => {
    let alive = true;
    let failCount = 0;

    // Exponential backoff on repeated failures so we don't hammer the server
    // during a real outage; snap back to 5s once we get one good response.
    // Paused while the page is hidden (pollWhileVisible).
    const nextDelay = () =>
      Math.min(BASE_POLL_MS * Math.max(1, failCount ** 2), MAX_POLL_MS);

    const fetchOnce = async (): Promise<number> => {
      try {
        const res = await fetch("/api/scores", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!alive) return nextDelay();
        if (json.error) throw new Error(json.error);
        // Keep last-good data on the screen; only replace after a successful fetch
        setData(json);
        setStale(false);
        setInitialError(null);
        hasDataRef.current = true;
        failCount = 0;
      } catch (e) {
        if (!alive) return nextDelay();
        failCount += 1;
        // On the very first fetch, we have no data to fall back to — surface the
        // error. On subsequent failures, keep whatever's on screen and flag stale.
        setStale(true);
        if (!hasDataRef.current) {
          setInitialError(e instanceof Error ? e.message : "fetch failed");
        }
      }
      return nextDelay();
    };
    const stop = pollWhileVisible(fetchOnce);
    return () => {
      alive = false;
      stop();
    };
    // retryTick is included so pressing "再試一次" while offline actually
    // re-runs the fetch loop from scratch.
  }, [retryTick]);

  // Cold-start with no data. Distinguish "device is offline" (actionable)
  // from "we hit the server but it failed" (server-side issue).
  if (!data && initialError) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
        <div className="size-14 rounded-full bg-muted/40 grid place-items-center">
          <WifiOff className="size-6 text-muted-foreground" />
        </div>
        <p className="text-sm font-medium">
          {online ? "無法載入即時比分" : "目前離線"}
        </p>
        <p className="text-xs text-muted-foreground max-w-xs leading-relaxed">
          {online
            ? "伺服器暫時沒有回應,請稍後再試。"
            : "檢查一下手機的網路連線,連上後點下方按鈕重試。"}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setInitialError(null);
            setRetryTick((t) => t + 1);
          }}
        >
          再試一次
        </Button>
      </div>
    );
  }
  if (!data)
    return (
      <p className="text-sm text-muted-foreground text-center py-6">
        載入中…
      </p>
    );

  const liveMatches = data.matches.filter((m) => m.status === "live");
  const upcoming = data.matches
    .filter((m) => m.status === "pending")
    .slice(0, 4);

  const setsByMatch = new Map<string, MatchSet[]>();
  for (const s of data.sets) {
    const list = setsByMatch.get(s.match_id) ?? [];
    list.push(s);
    setsByMatch.set(s.match_id, list);
  }

  // One slot per court so Court 1 is always first, Court 2 second, etc.
  // Fixed positions keep users oriented and expose the 「接下來」 section
  // above the fold instead of hiding it below a tall vertical stack.
  // If num_courts isn't set (partial DB state), fall back to whatever live
  // matches we have, sorted by court.
  const numCourts = data.tournament?.num_courts ?? 0;
  const courtSlots =
    numCourts > 0
      ? Array.from({ length: numCourts }, (_, i) => {
          const court = i + 1;
          return { court, match: liveMatches.find((m) => m.court === court) };
        })
      : [...liveMatches]
          .sort((a, b) => (a.court ?? 99) - (b.court ?? 99))
          .map((m) => ({ court: m.court ?? 0, match: m }));

  const anyLive = liveMatches.length > 0;

  return (
    <div className="flex flex-col gap-4">
      {stale && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 text-center">
          {online
            ? "⚠ 網路連線不穩定,顯示為上次成功載入的資料"
            : "⚠ 目前離線,顯示為上次成功載入的資料"}
        </p>
      )}
      {!anyLive && numCourts === 0 && (
        <div className="pt-6">
          <EmptyState
            glyph="⏸"
            title="目前沒有進行中的比賽"
            body="賽程開始後,場上的分數會即時更新在這裡。"
          />
        </div>
      )}
      {courtSlots.length > 0 && (
        // Edge-to-edge horizontal scroll: negate the layout's px-4 with -mx-4
        // then pad back so the first card still aligns with content. `basis`
        // leaves ~1.5rem of the next card peeking to signal swipeability.
        <div
          className="-mx-4 flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-pl-4 pl-4 pr-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {courtSlots.map((slot) => (
            <div
              key={slot.court}
              className="snap-start shrink-0 basis-[calc(100%-2rem)]"
            >
              {slot.match ? (
                <ScoreCard
                  match={slot.match}
                  teams={data.teams}
                  sets={(setsByMatch.get(slot.match.id) ?? []).sort(
                    (a, b) => a.set_no - b.set_no,
                  )}
                  timeLimitMin={
                    slot.match.stage === "group"
                      ? data.tournament?.group_stage_time_limit_min ?? null
                      : null
                  }
                />
              ) : (
                <IdleCourtCard court={slot.court} />
              )}
            </div>
          ))}
        </div>
      )}
      {upcoming.length > 0 && (
        <section className="mt-4">
          <h3 className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
            接下來
          </h3>
          <ul className="flex flex-col gap-2">
            {upcoming.map((m) => (
              <li
                key={m.id}
                className="rounded-lg border p-3 flex flex-col gap-1 text-sm"
              >
                {/* Unresolved slots read "銀級準決賽 1 勝者", long enough to
                    squeeze the time into two lines; the time never wraps. */}
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words">
                    {teamName(m.team_a_id, m.team_a_from, data.teams)} vs{" "}
                    {teamName(m.team_b_id, m.team_b_from, data.teams)}
                  </span>
                  <span className="text-muted-foreground text-xs shrink-0 whitespace-nowrap pt-0.5">
                    Court {m.court ?? "?"}
                    {m.scheduled_at && ` · ${fmtTime(m.scheduled_at)}`}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {matchLabel(m)} · 🦓 裁判：{refereeLabel(m, data.teams)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function teamName(
  id: string | null,
  source: Source | null,
  teams: TeamName[],
): string {
  return teamOrSource(id, source, teams);
}

function IdleCourtCard({ court }: { court: number }) {
  return (
    <div className="h-full rounded-2xl border-2 border-dashed border-zinc-600/70 bg-zinc-500/10 p-6 min-h-[240px] flex flex-col items-center justify-center gap-2 text-center">
      <p className="text-[11px] uppercase tracking-widest text-zinc-400 font-medium">
        Court {court}
      </p>
      <p className="text-lg font-semibold text-zinc-300">目前無比賽</p>
    </div>
  );
}

function ScoreCard({
  match,
  teams,
  sets,
  timeLimitMin,
}: {
  match: Match;
  teams: TeamName[];
  sets: MatchSet[];
  timeLimitMin: number | null;
}) {
  const sortedSets = [...sets].sort((a, b) => a.set_no - b.set_no);
  const isLive = match.status === "live";
  const currentSet =
    sortedSets[sortedSets.length - 1] ??
    ({ score_a: 0, score_b: 0, set_no: 1 } as MatchSet);
  const a = teamName(match.team_a_id, match.team_a_from, teams);
  const b = teamName(match.team_b_id, match.team_b_from, teams);
  const serving = match.serving_team_id;

  // Ensure we always render 3 columns (Set 1/2/3) for consistent layout
  const displaySets = [1, 2, 3].map(
    (n) =>
      sortedSets.find((s) => s.set_no === n) ?? {
        match_id: match.id,
        set_no: n,
        score_a: 0,
        score_b: 0,
        finished_at: null,
        updated_at: "",
      },
  );

  return (
    <div
      className={`rounded-2xl border p-4 flex flex-col gap-4 ${
        isLive
          ? "border-primary/40 bg-primary/5"
          : "border-border/50"
      }`}
    >
      <div className="flex items-center justify-between text-xs">
        <span
          className={`font-semibold uppercase tracking-wider ${
            isLive ? "text-brand-strong" : "text-muted-foreground"
          }`}
        >
          {isLive ? "● Live" : match.status} · Court {match.court ?? "?"} · Set{" "}
          {currentSet.set_no}
        </span>
        <MatchTimer
          startedAt={match.started_at}
          status={match.status}
          timeLimitMin={timeLimitMin}
        />
      </div>
      <p className="text-[11px] text-muted-foreground text-center">
        {matchLabel(match)} · 🦓 裁判：{refereeLabel(match, teams)}
      </p>

      {/* Team names + ball possession */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="text-center min-w-0">
          <p className="text-base font-semibold truncate">{a}</p>
          <p
            className={`text-base h-5 ${
              serving === match.team_a_id ? "" : "invisible"
            }`}
          >
            🏐
          </p>
        </div>
        <p className="text-sm text-muted-foreground">vs</p>
        <div className="text-center min-w-0">
          <p className="text-base font-semibold truncate">{b}</p>
          <p
            className={`text-base h-5 ${
              serving === match.team_b_id ? "" : "invisible"
            }`}
          >
            🏐
          </p>
        </div>
      </div>

      {/* Current set big score */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <p className="text-center text-6xl font-bold tabular-nums bg-gradient-to-br from-primary to-brand-to bg-clip-text text-transparent">
          {currentSet.score_a}
        </p>
        <p className="text-3xl text-muted-foreground">:</p>
        <p className="text-center text-6xl font-bold tabular-nums bg-gradient-to-br from-primary to-brand-to bg-clip-text text-transparent">
          {currentSet.score_b}
        </p>
      </div>

      {/* Per-set table */}
      <div className="border-t border-border/30 pt-3">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground uppercase tracking-wider">
              <th className="text-left font-normal py-1 w-1/4"></th>
              {displaySets.map((s) => (
                <th
                  key={s.set_no}
                  className={`text-center font-normal py-1 ${
                    s.set_no === currentSet.set_no && isLive
                      ? "text-brand-strong"
                      : ""
                  }`}
                >
                  Set {s.set_no}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="py-1 truncate text-xs">{a}</td>
              {displaySets.map((s) => {
                const isCurrent = s.set_no === currentSet.set_no && isLive;
                const won =
                  !isCurrent && s.score_a > 0 && s.score_a > s.score_b;
                return (
                  <td
                    key={s.set_no}
                    className={`text-center tabular-nums py-1 ${
                      isCurrent
                        ? "font-bold text-brand-soft"
                        : won
                          ? "font-semibold text-amber-300"
                          : "text-muted-foreground"
                    }`}
                  >
                    {s.score_a || (isCurrent ? "0" : "—")}
                  </td>
                );
              })}
            </tr>
            <tr>
              <td className="py-1 truncate text-xs">{b}</td>
              {displaySets.map((s) => {
                const isCurrent = s.set_no === currentSet.set_no && isLive;
                const won =
                  !isCurrent && s.score_b > 0 && s.score_b > s.score_a;
                return (
                  <td
                    key={s.set_no}
                    className={`text-center tabular-nums py-1 ${
                      isCurrent
                        ? "font-bold text-brand-soft"
                        : won
                          ? "font-semibold text-amber-300"
                          : "text-muted-foreground"
                    }`}
                  >
                    {s.score_b || (isCurrent ? "0" : "—")}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
