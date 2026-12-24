"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Flag } from "lucide-react";
import type { Match, MatchSet, Team } from "@/lib/db/types";
import type { Source } from "@/lib/tournamentFormat";
import { rawMatchLabel, teamOrSource, refereeLabel } from "@/lib/matchLabels";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { MatchTimer } from "@/components/MatchTimer";
import { matchWinner } from "@/lib/matchWinner";

interface Props {
  match: Match;
  teams: Team[];
  initialSets: MatchSet[];
  groupTimeLimitMin?: number | null;
}

const MAX_SETS = 3;

function teamName(id: string | null, source: Source | null, teams: Team[]) {
  return teamOrSource(id, source, teams);
}

function findSet(sets: MatchSet[], no: number) {
  return sets.find((s) => s.set_no === no);
}

export function AdminScoreboard({
  match,
  teams,
  initialSets,
  groupTimeLimitMin,
}: Props) {
  const router = useRouter();
  const [sets, setSets] = useState<MatchSet[]>(
    [...initialSets].sort((a, b) => a.set_no - b.set_no),
  );
  const [status, setStatus] = useState(match.status);
  const [startedAt, setStartedAt] = useState<string | null>(match.started_at);
  const [servingTeamId, setServingTeamId] = useState<string | null>(
    match.serving_team_id,
  );
  // Default active tab: highest-set with any score, else 1
  const initialActive = (() => {
    const scored = [...sets]
      .reverse()
      .find((s) => s.score_a > 0 || s.score_b > 0);
    return scored?.set_no ?? 1;
  })();
  const [activeSet, setActiveSet] = useState(initialActive);
  const [pending, start] = useTransition();
  // Synchronous lock — protects against rapid double-taps where the button's
  // `disabled={pending}` hasn't re-rendered yet between the two click events.
  // Without this, two +1 taps in the same 16ms frame both fire bump() and the
  // server delta-applies +2 instead of +1.
  const inFlight = useRef(false);

  const a = teamName(match.team_a_id, match.team_a_from, teams);
  const b = teamName(match.team_b_id, match.team_b_from, teams);

  async function call(body: object) {
    const res = await fetch(`/api/match/${match.id}/score`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "Save failed");
    return json;
  }

  function bump(side: "a" | "b", delta: number) {
    if (inFlight.current) return;
    inFlight.current = true;
    const setNo = activeSet;
    const current = findSet(sets, setNo) ?? {
      match_id: match.id,
      set_no: setNo,
      score_a: 0,
      score_b: 0,
      finished_at: null,
      updated_at: new Date().toISOString(),
    };
    const optimistic = upsertSet(sets, {
      ...current,
      score_a: side === "a" ? Math.max(0, current.score_a + delta) : current.score_a,
      score_b: side === "b" ? Math.max(0, current.score_b + delta) : current.score_b,
    });
    setSets(optimistic);
    // Optimistic serve update: scoring team gets the serve (rally point)
    if (delta > 0) {
      const newServer =
        side === "a" ? match.team_a_id : match.team_b_id;
      setServingTeamId(newServer);
    }
    start(async () => {
      try {
        const json = await call({ action: "bump", side, delta, setNo });
        setSets(json.sets);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
        setSets(initialSets);
      } finally {
        inFlight.current = false;
      }
    });
  }

  function setStatusAction(next: Match["status"], winnerSide?: "a" | "b") {
    if (inFlight.current) return;
    inFlight.current = true;
    start(async () => {
      try {
        const res = await fetch(`/api/match/${match.id}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: next, winnerSide }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? "Save failed");
        }
        setStatus(next);
        if (next === "live" && !startedAt) setStartedAt(new Date().toISOString());
        if (next === "finished") toast.success("已結束");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      } finally {
        inFlight.current = false;
      }
    });
  }

  function setServing(side: "a" | "b" | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    const teamId = side === "a" ? match.team_a_id : side === "b" ? match.team_b_id : null;
    setServingTeamId(teamId);
    start(async () => {
      try {
        const res = await fetch(`/api/match/${match.id}/serving`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ side }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? "Save failed");
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
        setServingTeamId(match.serving_team_id);
      } finally {
        inFlight.current = false;
      }
    });
  }

  const current = findSet(sets, activeSet) ?? {
    match_id: match.id,
    set_no: activeSet,
    score_a: 0,
    score_b: 0,
    finished_at: null,
    updated_at: new Date().toISOString(),
  };

  // Sets won first, then total points (lib/matchWinner). The suggested
  // winner only labels the finish button; the organizer still confirms.
  const {
    setsA: setsWonA,
    setsB: setsWonB,
    pointsA: totalA,
    pointsB: totalB,
    winner: autoWinner,
    by: decidedBy,
  } = matchWinner(sets);
  const winnerReason =
    decidedBy === "sets" ? `勝局 ${setsWonA}:${setsWonB}` : decidedBy === "points" ? "勝局相同，總得分較高" : "";

  // Knockout match whose feeder game hasn't finished yet — either team slot
  // holds a source label like 「準決賽 1 勝者」 instead of a real team id.
  // Scoring/starting these leaves orphan match_sets and a serve pointer
  // that can't resolve, so gate all controls behind an explicit banner.
  const unresolvedTeams = !match.team_a_id || !match.team_b_id;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        <div className="flex items-center justify-between">
          <span>
            {rawMatchLabel(match)} · Court {match.court ?? "?"} · 狀態: {status}
          </span>
          <MatchTimer
            startedAt={startedAt}
            status={status}
            timeLimitMin={groupTimeLimitMin}
          />
        </div>
        <p>
          🦓 裁判：{refereeLabel(match, teams)}
        </p>
      </div>

      {unresolvedTeams && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          ⏳ 本場尚未確定隊伍(等待前一場結束)。前一場結束後再回來計分。
        </p>
      )}

      {/* Set tabs */}
      <Tabs
        value={String(activeSet)}
        onValueChange={(v) => setActiveSet(Number(v))}
      >
        <TabsList className="w-full">
          {Array.from({ length: MAX_SETS }, (_, i) => i + 1).map((n) => {
            const s = findSet(sets, n);
            const hasScore = s && (s.score_a > 0 || s.score_b > 0);
            return (
              <TabsTrigger key={n} value={String(n)} className="flex-1">
                Set {n}
                {hasScore && (
                  <span className="ml-1 text-[10px] text-muted-foreground tabular-nums">
                    {s!.score_a}-{s!.score_b}
                  </span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value={String(activeSet)} className="mt-4">
          <div className="rounded-2xl border p-4 grid grid-cols-2 gap-4">
            <Side
              name={a}
              score={current.score_a}
              onPlus={() => bump("a", 1)}
              onMinus={() => bump("a", -1)}
              disabled={pending || status !== "live" || unresolvedTeams}
            />
            <Side
              name={b}
              score={current.score_b}
              onPlus={() => bump("b", 1)}
              onMinus={() => bump("b", -1)}
              disabled={pending || status !== "live" || unresolvedTeams}
            />
          </div>
        </TabsContent>
      </Tabs>

      {/* Serving — admin only picks once at the start (captain coin toss).
          After that, the serve auto-flips to whoever just scored. */}
      <div className="rounded-lg border p-3">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">
            開球
          </p>
          <p className="text-xs text-muted-foreground">
            得分後自動換球
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={servingTeamId === match.team_a_id ? "default" : "outline"}
            size="sm"
            onClick={() => setServing("a")}
            disabled={pending || status === "finished" || unresolvedTeams}
          >
            🏐 {a}
          </Button>
          <Button
            variant={servingTeamId === match.team_b_id ? "default" : "outline"}
            size="sm"
            onClick={() => setServing("b")}
            disabled={pending || status === "finished" || unresolvedTeams}
          >
            🏐 {b}
          </Button>
        </div>
      </div>

      {/* Sets-won + total scores + auto winner */}
      <div className="rounded-lg border bg-muted/20 p-3 flex flex-col gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1 text-center">
            勝局數
          </p>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <p className="text-center text-2xl font-semibold tabular-nums text-amber-300">
              {setsWonA}
            </p>
            <p className="text-xl text-muted-foreground">:</p>
            <p className="text-center text-2xl font-semibold tabular-nums text-amber-300">
              {setsWonB}
            </p>
          </div>
        </div>
        <div>
          <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1 text-center">
            總得分
          </p>
          <div className="grid grid-cols-2 gap-3">
            <SideTotal name={a} total={totalA} winning={decidedBy === "points" && autoWinner === "a"} />
            <SideTotal name={b} total={totalB} winning={decidedBy === "points" && autoWinner === "b"} />
          </div>
        </div>
        {autoWinner ? (
          <p className="text-xs text-muted-foreground text-center">
            自動判定：{autoWinner === "a" ? a : b} 勝（{winnerReason}）
          </p>
        ) : (
          totalA > 0 && (
            <p className="text-xs text-amber-400 text-center">
              勝局數和總得分都相同，需手動決定勝負
            </p>
          )
        )}
      </div>

      {/* Status controls */}
      <div className="grid grid-cols-2 gap-2">
        {status === "pending" && (
          <Button
            className="col-span-2"
            onClick={() => setStatusAction("live")}
            disabled={pending || unresolvedTeams}
          >
            開始比賽
          </Button>
        )}
        {status === "live" && (
          <>
            {autoWinner ? (
              <FinishMatchButton
                className="col-span-2"
                triggerLabel={`結束比賽（${autoWinner === "a" ? a : b} 勝，${winnerReason}）`}
                winnerName={autoWinner === "a" ? a : b}
                pending={pending}
                onConfirm={() => setStatusAction("finished", autoWinner)}
              />
            ) : (
              <>
                <FinishMatchButton
                  triggerLabel={`${a} 勝`}
                  triggerVariant="outline"
                  winnerName={a}
                  pending={pending}
                  onConfirm={() => setStatusAction("finished", "a")}
                />
                <FinishMatchButton
                  triggerLabel={`${b} 勝`}
                  triggerVariant="outline"
                  winnerName={b}
                  pending={pending}
                  onConfirm={() => setStatusAction("finished", "b")}
                />
              </>
            )}
          </>
        )}
        {status === "finished" && (
          <Button
            variant="ghost"
            className="col-span-2"
            onClick={() => setStatusAction("live")}
            disabled={pending}
          >
            重新開放 (修正)
          </Button>
        )}
      </div>
    </div>
  );
}

function upsertSet(sets: MatchSet[], updated: MatchSet): MatchSet[] {
  const i = sets.findIndex((s) => s.set_no === updated.set_no);
  if (i === -1) return [...sets, updated].sort((a, b) => a.set_no - b.set_no);
  const out = [...sets];
  out[i] = updated;
  return out;
}

// Ends the match after a second tap. Wraps the previous one-click buttons
// because they were the easiest way to accidentally finish a live match —
// especially in the ambiguous "auto-winner + amber tied banner" state where
// the button is the only visible action.
function FinishMatchButton({
  triggerLabel,
  triggerVariant = "default",
  className,
  winnerName,
  pending,
  onConfirm,
}: {
  triggerLabel: string;
  triggerVariant?: "default" | "outline";
  className?: string;
  winnerName: string;
  pending: boolean;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant={triggerVariant}
          disabled={pending}
          className={className}
        >
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Flag className="size-5 text-amber-400" />
            <DialogTitle>結束比賽?</DialogTitle>
          </div>
          <DialogDescription>
            記為 <span className="font-semibold text-foreground">{winnerName}</span>{" "}
            勝出。比賽狀態會變成 finished，再修正需要「重新開放」。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            取消
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
            disabled={pending}
          >
            確認結束
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Side({
  name,
  score,
  onPlus,
  onMinus,
  disabled,
}: {
  name: string;
  score: number;
  onPlus: () => void;
  onMinus: () => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-sm font-medium truncate w-full text-center">{name}</p>
      {/* Score IS the +1 button. Ring + "+1" badge + active scale/bg make
          the tap affordance obvious; without them referees on their first
          match don't realise the number is interactive. */}
      <button
        type="button"
        onClick={onPlus}
        disabled={disabled}
        aria-label={`${name} 得分 +1`}
        className="relative w-full py-3 rounded-xl ring-1 ring-primary/40 bg-primary/5 hover:bg-primary/15 active:bg-primary/25 active:scale-[0.98] transition disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
      >
        <span className="absolute top-1.5 right-2 text-[10px] font-semibold uppercase tracking-wider text-brand-soft/80">
          點擊 +1
        </span>
        <span className="block text-6xl font-bold tabular-nums bg-gradient-to-br from-primary to-brand-to bg-clip-text text-transparent">
          {score}
        </span>
      </button>
      <Button
        variant="ghost"
        size="sm"
        onClick={onMinus}
        disabled={disabled || score === 0}
      >
        −1
      </Button>
    </div>
  );
}

function SideTotal({
  name,
  total,
  winning,
}: {
  name: string;
  total: number;
  winning: boolean;
}) {
  return (
    <div
      className={`rounded-md py-2 px-3 text-center ${
        winning ? "bg-amber-400/15 ring-1 ring-amber-400/40" : ""
      }`}
    >
      <p className="text-xs text-muted-foreground truncate">{name}</p>
      <p
        className={`text-3xl font-bold tabular-nums ${
          winning ? "text-amber-300" : ""
        }`}
      >
        {total}
        {winning && <span className="text-xs ml-1">👑</span>}
      </p>
    </div>
  );
}
