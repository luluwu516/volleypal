"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRightLeft, Pencil } from "lucide-react";
import type { GroupingStrategy, Registration, Team } from "@/lib/db/types";
import { displayName } from "@/lib/format/name";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  categoryIndex,
  classifiableFromRegistration,
  strategyParts,
  type Classifier,
} from "@/lib/classifiers";
import { teamNote } from "@/lib/teamBalancer";
import { useSkillStore } from "./SkillStore";

const ELEMENT_DOT: Record<string, string> = {
  fire: "bg-red-500/80",
  earth: "bg-amber-600/80",
  air: "bg-violet-400/80",
  water: "bg-cyan-500/80",
};

const TEMPERAMENT_STYLE: Record<string, { label: string; className: string }> = {
  NF: { label: "NF", className: "bg-purple-500/20 text-purple-200" },
  NT: { label: "NT", className: "bg-sky-500/20 text-sky-200" },
  SJ: { label: "SJ", className: "bg-green-500/20 text-green-200" },
  SP: { label: "SP", className: "bg-amber-500/20 text-amber-200" },
};

interface Member {
  registration_id: string;
  team_id: string;
}

interface Props {
  teams: Team[];
  registrations: Registration[];
  initialMembers: Member[];
  strategy: GroupingStrategy;
  disabled?: boolean;
}

// Chip colours by category position — every classifier has four categories
// (火土風水, NF NT SJ SP, 水木火金局, A B O AB).
const CATEGORY_CHIP = [
  "bg-red-500/20 text-red-200",
  "bg-amber-500/20 text-amber-200",
  "bg-violet-500/20 text-violet-200",
  "bg-cyan-500/20 text-cyan-200",
];

/** The player's category chip for the strategy's classifier; null for 均衡分隊. */
function playerChip(
  reg: Registration,
  classifier: Classifier | null,
): { label: string; className: string } | null {
  if (!classifier) return null;
  const p = classifiableFromRegistration(reg);
  const i = categoryIndex(classifier, p);
  if (i < 0) {
    return { label: "缺", className: "bg-muted text-muted-foreground" };
  }
  return {
    label: classifier.label(classifier.categories[i]),
    className: CATEGORY_CHIP[i % CATEGORY_CHIP.length],
  };
}

function computeMetrics(members: Registration[]) {
  const female = members.filter((m) => m.gender === "female").length;
  const male = members.filter((m) => m.gender === "male").length;
  const setters = members.filter((m) => m.position === "setter").length;
  const skills = members.map((m) => m.skill_level).filter((n): n is number => typeof n === "number");
  const avgSkill = skills.length > 0 ? skills.reduce((a, b) => a + b, 0) / skills.length : null;
  return { female, male, setters, avgSkill };
}

export function TeamsBoard({
  teams,
  registrations,
  initialMembers,
  strategy,
  disabled = false,
}: Props) {
  const router = useRouter();
  const { classifier, mode } = strategyParts(strategy);
  // Ratings come through the shared store so re-rating a player in the roster
  // below moves this board's per-player Lv and team average on the same tap,
  // instead of waiting for a server round trip to carry the number up here.
  const { withSkill } = useSkillStore();
  const regById = useMemo(
    () => new Map(registrations.map((r) => [r.id, withSkill(r)])),
    [registrations, withSkill],
  );

  // Local mirror of team_members → team_id so we can move without a page
  // refresh. Server confirms via PATCH; on failure we roll back this map.
  const [assignment, setAssignment] = useState<Map<string, string>>(
    () => new Map(initialMembers.map((m) => [m.registration_id, m.team_id])),
  );

  const membersByTeam = useMemo(() => {
    const out = new Map<string, Registration[]>();
    for (const [regId, teamId] of assignment) {
      const reg = regById.get(regId);
      if (!reg) continue;
      const list = out.get(teamId) ?? [];
      list.push(reg);
      out.set(teamId, list);
    }
    return out;
  }, [assignment, regById]);

  // Cross-team imbalance for the top warning banner
  const teamSizes = teams.map((t) => (membersByTeam.get(t.id) ?? []).length);
  const maxSize = teamSizes.length > 0 ? Math.max(...teamSizes) : 0;
  const minSize = teamSizes.length > 0 ? Math.min(...teamSizes) : 0;
  const diff = maxSize - minSize;
  // *_together may leave sizes 2 apart on purpose (D15) to keep categories
  // whole; everything else evens out to within 1.
  const imbalanced = teams.length > 0 && diff > (mode === "together" ? 2 : 1);

  async function move(registrationId: string, targetTeamId: string) {
    const prev = assignment.get(registrationId);
    if (!prev || prev === targetTeamId) return;
    // Optimistic
    setAssignment((old) => {
      const next = new Map(old);
      next.set(registrationId, targetTeamId);
      return next;
    });
    try {
      const res = await fetch(
        `/api/admin/team-members/${registrationId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetTeamId }),
        },
      );
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "移動失敗");
      }
    } catch (e) {
      setAssignment((old) => {
        const next = new Map(old);
        next.set(registrationId, prev);
        return next;
      });
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }

  if (teams.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {imbalanced && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          ⚠ 各隊人數差異 {diff} (最多 {maxSize} 人,最少 {minSize} 人)
        </p>
      )}
      {teams.map((t) => {
        const teamMembers = membersByTeam.get(t.id) ?? [];
        const metrics = computeMetrics(teamMembers);
        // Computed from who is on the team now, so a manual move shows up
        // here at once (and nothing needs storing).
        const note = teamNote(
          strategy,
          teamMembers.map(classifiableFromRegistration),
        );
        return (
          <Card key={t.id}>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2 min-w-0">
                {t.element && (
                  <span
                    className={`size-2.5 rounded-full shrink-0 ${ELEMENT_DOT[t.element] ?? "bg-muted"}`}
                  />
                )}
                {t.temperament && TEMPERAMENT_STYLE[t.temperament] && (
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wider ${TEMPERAMENT_STYLE[t.temperament].className}`}
                  >
                    {TEMPERAMENT_STYLE[t.temperament].label}
                  </span>
                )}
                <span className="truncate">{t.name}</span>
                {!disabled && (
                  <RenamePopover
                    team={t}
                    onRenamed={() => router.refresh()}
                  />
                )}
              </CardTitle>
              <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
                {/* Amber when this team is short of the fullest one — a seat
                    opened by 退回候補 is otherwise a silent 7 among 8s. */}
                <span
                  className={
                    teamMembers.length < maxSize ? "text-amber-400" : undefined
                  }
                >
                  {teamMembers.length} 人
                </span>
                {metrics.avgSkill != null && (
                  <span title="平均實力">Lv {metrics.avgSkill.toFixed(1)}</span>
                )}
                <span title="女">♀ {metrics.female}</span>
                <span title="男">♂ {metrics.male}</span>
                {metrics.setters > 0 && (
                  <span title="舉球員">🙌🏻 {metrics.setters}</span>
                )}
              </div>
              {note && (
                <p className="text-xs text-amber-300/90">{note}</p>
              )}
            </CardHeader>
            <CardContent className="pt-0">
              {teamMembers.length === 0 ? (
                <p className="text-xs text-muted-foreground">沒有成員</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {teamMembers.map((m) => {
                    const chip = playerChip(m, classifier);
                    return (
                      <li
                        key={m.id}
                        className="flex items-center justify-between text-sm border-t border-border/40 first:border-t-0 py-1.5"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {chip && (
                            <span
                              className={`shrink-0 rounded px-1 py-0.5 text-[10px] font-semibold ${chip.className}`}
                            >
                              {chip.label}
                            </span>
                          )}
                          <span className="font-medium truncate">{displayName(m)}</span>
                          {m.gender && (
                            <span className="text-xs text-muted-foreground shrink-0">
                              {m.gender === "female"
                                ? "♀"
                                : m.gender === "male"
                                  ? "♂"
                                  : "·"}
                            </span>
                          )}
                          {m.position === "setter" && (
                            <span className="text-xs shrink-0">🙌🏻</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                          <span className="tabular-nums">
                            Lv{m.skill_level ?? "?"}
                          </span>
                          <MovePopover
                            currentTeamId={t.id}
                            teams={teams}
                            membersByTeam={membersByTeam}
                            onMove={(targetTeamId) => move(m.id, targetTeamId)}
                            disabled={disabled}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function RenamePopover({
  team,
  onRenamed,
}: {
  team: Team;
  onRenamed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(team.name);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === team.name) {
      setOpen(false);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/teams/${team.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "改名失敗");
      }
      setOpen(false);
      onRenamed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setName(team.name);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="shrink-0 size-9 -m-1 grid place-items-center rounded text-muted-foreground hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label="改名"
        >
          <Pencil className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2" align="start">
        <form onSubmit={save} className="flex flex-col gap-2">
          <p className="text-[11px] text-muted-foreground uppercase tracking-wider">
            隊伍名稱
          </p>
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
            maxLength={60}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <div className="flex gap-2 justify-end">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setOpen(false)}
              disabled={busy}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={busy || !name.trim()}>
              {busy ? "儲存…" : "儲存"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function MovePopover({
  currentTeamId,
  teams,
  membersByTeam,
  onMove,
  disabled,
}: {
  currentTeamId: string;
  teams: Team[];
  membersByTeam: Map<string, Registration[]>;
  onMove: (targetTeamId: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const targets = teams.filter((t) => t.id !== currentTeamId);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="size-9 -m-1 grid place-items-center rounded hover:bg-white/10 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label="移動到其他隊伍"
        >
          <ArrowRightLeft className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-1" align="end">
        <p className="px-2 py-1.5 text-[11px] text-muted-foreground uppercase tracking-wider">
          移動到
        </p>
        <ul className="flex flex-col">
          {targets.map((t) => {
            const size = (membersByTeam.get(t.id) ?? []).length;
            return (
              <li key={t.id}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-between font-normal"
                  onClick={() => {
                    onMove(t.id);
                    setOpen(false);
                  }}
                >
                  <span className="flex items-center gap-2">
                    {t.element && (
                      <span
                        className={`size-2 rounded-full ${ELEMENT_DOT[t.element] ?? "bg-muted"}`}
                      />
                    )}
                    {t.temperament && (
                      <span className="text-[9px] font-semibold tracking-wider text-muted-foreground">
                        {t.temperament}
                      </span>
                    )}
                    {t.name}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {size}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
