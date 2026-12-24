"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Flag } from "lucide-react";
import type { Match, MatchSet, Team } from "@/lib/db/types";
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
import { currentSet } from "@/lib/currentSet";
import { pollWhileVisible } from "@/lib/pollWhileVisible";
import { STALE_VIEW_MESSAGE } from "@/lib/staleView";
import { FORFEIT_POINTS, forfeitRefusal } from "@/lib/forfeit";
import { readMatchState, type MatchState } from "./readMatchState";

interface Props {
  match: Match;
  teams: Team[];
  initialSets: MatchSet[];
  groupTimeLimitMin?: number | null;
  /** Referee mode (a player holds the phone): no forfeit button. */
  locked: boolean;
}

const MAX_SETS = 3;
// Another phone on the same match shows up within this.
const POLL_MS = 5_000;
// A request hanging on dead venue WiFi would otherwise keep every button
// disabled; past this it counts as failed and the screen is re-read.
const TIMEOUT_MS = 10_000;

/** A write the server answered with an error (its message is for the user). */
class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function findSet(sets: MatchSet[], no: number) {
  return sets.find((s) => s.set_no === no);
}

export function AdminScoreboard({
  match,
  teams,
  initialSets,
  groupTimeLimitMin,
  locked,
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
  // Sent with a status change so the server can refuse one based on a stale
  // screen (lib/staleView).
  const [winnerTeamId, setWinnerTeamId] = useState<string | null>(match.winner_team_id);
  const [activeSet, setActiveSet] = useState(() => currentSet(initialSets));
  const [pending, start] = useTransition();
  // Synchronous lock — protects against rapid double-taps where the button's
  // `disabled={pending}` hasn't re-rendered yet between the two click events.
  // Without this, two +1 taps in the same 16ms frame both fire bump() and the
  // server delta-applies +2 instead of +1.
  const inFlight = useRef(false);
  // Bumped when this phone starts a write. A poll that began before it must
  // not land on top of the optimistic score or the write's result.
  const actionSeq = useRef(0);

  const a = teamOrSource(match.team_a_id, match.team_a_from, teams);
  const b = teamOrSource(match.team_b_id, match.team_b_from, teams);

  function applyState(s: MatchState) {
    setSets(s.sets);
    setStatus(s.status);
    setServingTeamId(s.servingTeamId);
    setWinnerTeamId(s.winnerTeamId);
    setStartedAt(s.startedAt);
  }

  // A second phone scoring (or finishing) this match shows up here. Skipped
  // while this phone's own write is in flight.
  useEffect(
    () =>
      pollWhileVisible(async () => {
        const seq = actionSeq.current;
        if (inFlight.current) return POLL_MS;
        try {
          const s = await readMatchState(match.id);
          if (!inFlight.current && seq === actionSeq.current) applyState(s);
        } catch {
          // Keep the screen; the next poll tries again.
        }
        return POLL_MS;
      }),
    [match.id],
  );

  async function post(path: string, body: object): Promise<unknown> {
    const res = await fetch(`/api/match/${match.id}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(json.error ?? `HTTP ${res.status}`, res.status);
    return json;
  }

  // After a failed write (error, timeout, network): show what's stored. A
  // lost or timed-out response may still have been written, so neither the
  // optimistic guess nor a rollback can be trusted — rolling back and letting
  // the scorer tap again would count the point twice.
  async function recover(e: unknown) {
    const reason = e instanceof ApiError ? e.message : null;
    try {
      applyState(await readMatchState(match.id));
      toast.error(
        reason === STALE_VIEW_MESSAGE
          ? reason
          : `${reason ? `${reason}。` : "儲存失敗，"}已重新讀取比分，請確認後再操作`,
      );
    } catch {
      toast.error(
        `${reason ? `${reason}。` : "儲存失敗。"}網路有問題，無法重新讀取比分，畫面上的比分可能不是最新的`,
      );
    }
  }

  function act(optimistic: (() => void) | null, write: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    actionSeq.current += 1;
    optimistic?.();
    start(async () => {
      try {
        await write();
      } catch (e) {
        await recover(e);
      } finally {
        inFlight.current = false;
      }
    });
  }

  function bump(side: "a" | "b", delta: number) {
    const setNo = activeSet;
    act(
      () => {
        const current = findSet(sets, setNo) ?? {
          match_id: match.id,
          set_no: setNo,
          score_a: 0,
          score_b: 0,
          finished_at: null,
          updated_at: new Date().toISOString(),
        };
        setSets(
          upsertSet(sets, {
            ...current,
            score_a: side === "a" ? Math.max(0, current.score_a + delta) : current.score_a,
            score_b: side === "b" ? Math.max(0, current.score_b + delta) : current.score_b,
          }),
        );
        // Rally point: the scoring team gets the serve.
        if (delta > 0) setServingTeamId(side === "a" ? match.team_a_id : match.team_b_id);
      },
      async () => {
        const json = (await post("score", { action: "bump", side, delta, setNo })) as {
          sets: MatchSet[];
        };
        setSets(json.sets);
      },
    );
  }

  function setStatusAction(next: Match["status"], winnerSide?: "a" | "b") {
    act(null, async () => {
      await post("status", {
        status: next,
        winnerSide,
        expectedStatus: status,
        expectedWinnerTeamId: winnerTeamId,
      });
      setStatus(next);
      setWinnerTeamId(
        next === "finished" && winnerSide
          ? winnerSide === "a"
            ? match.team_a_id
            : match.team_b_id
          : next === "finished"
            ? winnerTeamId
            : null,
      );
      if (next === "live" && !startedAt) setStartedAt(new Date().toISOString());
      if (next === "finished") toast.success("已結束");
      router.refresh();
    });
  }

  // A no-show: the other side wins 25:0, 25:0 in one server step. The
  // result is re-read rather than guessed, like after a failed write.
  function forfeit(side: "a" | "b") {
    act(null, async () => {
      await post("forfeit", { forfeitSide: side });
      applyState(await readMatchState(match.id));
      toast.success(`已記錄 ${side === "a" ? a : b} 棄權`);
      router.refresh();
    });
  }

  function setServing(side: "a" | "b" | null) {
    const teamId = side === "a" ? match.team_a_id : side === "b" ? match.team_b_id : null;
    act(
      () => setServingTeamId(teamId),
      async () => {
        await post("serving", { side });
      },
    );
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
  const canForfeit =
    !locked &&
    forfeitRefusal({ status, teamAId: match.team_a_id, teamBId: match.team_b_id, sets }) === null;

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
        {canForfeit && (
          <ForfeitButton className="col-span-2" a={a} b={b} pending={pending} onConfirm={forfeit} />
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

// Only offered before any point is scored (lib/forfeit.ts). Pick the team
// that didn't show, then confirm; no PIN, 「重新開放」 takes it back.
function ForfeitButton({
  a,
  b,
  className,
  pending,
  onConfirm,
}: {
  a: string;
  b: string;
  className?: string;
  pending: boolean;
  onConfirm: (side: "a" | "b") => void;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"a" | "b" | null>(null);
  const name = side === "a" ? a : side === "b" ? b : null;
  const other = side === "a" ? b : a;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setSide(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={pending} className={className}>
          隊伍沒到：記錄棄權
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>記錄棄權</DialogTitle>
          <DialogDescription>
            {name ? (
              <>
                <span className="font-semibold text-foreground">{name}</span> 棄權，記為 0:2（每局 0:
                {FORFEIT_POINTS}），<span className="font-semibold text-foreground">{other}</span>{" "}
                勝。比賽會直接結束，要改回來請按「重新開放」。
              </>
            ) : (
              "哪一隊棄權？"
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          <Button variant={side === "a" ? "default" : "outline"} onClick={() => setSide("a")}>
            {a}
          </Button>
          <Button variant={side === "b" ? "default" : "outline"} onClick={() => setSide("b")}>
            {b}
          </Button>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={pending || !side}
            onClick={() => {
              if (!side) return;
              setOpen(false);
              setSide(null);
              onConfirm(side);
            }}
          >
            確認棄權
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
