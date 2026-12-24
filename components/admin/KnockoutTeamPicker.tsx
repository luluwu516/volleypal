"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown } from "lucide-react";
import type { Match, Team } from "@/lib/db/types";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { teamOrSource } from "@/lib/matchLabels";

interface Props {
  match: Match;
  side: "a" | "b";
  slotMatches: Match[];
  teams: Team[];
}

/**
 * One side of a pending knockout match on /admin/scheduler: shows the team or
 * its source, and lets the admin assign a team by hand or clear the side.
 * Either way the side's source is dropped, so autoFill leaves it alone.
 *
 * The other side's team isn't offered. A team playing another court in the
 * same slot is flagged, not hidden: the admin may be about to move matches.
 */
export function KnockoutTeamPicker({ match, side, slotMatches, teams }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const currentId = side === "a" ? match.team_a_id : match.team_b_id;
  const from = side === "a" ? match.team_a_from : match.team_b_from;
  const otherId = side === "a" ? match.team_b_id : match.team_a_id;

  const playingElsewhere = new Set<string>();
  for (const m of slotMatches) {
    if (m.id === match.id || m.status === "canceled") continue;
    if (m.team_a_id) playingElsewhere.add(m.team_a_id);
    if (m.team_b_id) playingElsewhere.add(m.team_b_id);
  }

  function pick(teamId: string | null) {
    setOpen(false);
    // Clearing a side that still has a source is a change: it drops the source.
    if (teamId === currentId && (teamId !== null || !from)) return;
    startTransition(async () => {
      try {
        const res = await fetch(`/api/admin/schedule/match/${match.id}/team`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ side, teamId }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(j.error ?? "更新失敗");
        }
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={pending}
          className="inline-flex items-center gap-1 rounded border border-border/40 px-2 py-1 text-sm min-h-9 max-w-full text-left break-words hover:bg-white/5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label="指派隊伍"
        >
          <span className={currentId ? "" : "text-muted-foreground"}>
            {teamOrSource(currentId, from, teams)}
          </span>
          <ChevronDown className="size-3 opacity-60 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-60 p-1" align="start">
        <p className="px-2 py-1.5 text-[11px] text-muted-foreground uppercase tracking-wider">
          指派隊伍
        </p>
        <ul className="flex flex-col max-h-72 overflow-y-auto">
          <li>
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start font-normal text-muted-foreground"
              onClick={() => pick(null)}
            >
              清除（待定）
            </Button>
          </li>
          {teams
            .filter((t) => t.id !== otherId)
            .map((t) => (
              <li key={t.id}>
                <Button
                  variant="ghost"
                  size="sm"
                  className={`w-full justify-between font-normal ${t.id === currentId ? "bg-white/5" : ""}`}
                  onClick={() => pick(t.id)}
                >
                  <span className="truncate">{t.name}</span>
                  {playingElsewhere.has(t.id) && (
                    <span className="text-[10px] text-amber-400 shrink-0">本時段已在別場</span>
                  )}
                </Button>
              </li>
            ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
