"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Shuffle } from "lucide-react";
import type { Registration, Team } from "@/lib/db/types";
import { reviewSections, scheduleTeamCountIssue, teamWaiverProgress } from "@/lib/teamReview";
import { seedIntoGroups } from "@/lib/scheduler";
import { Button } from "@/components/ui/button";
import { useWaiverStore } from "./WaiverStore";
import { TeamReviewCard } from "./TeamReviewCard";
import type { ReviewSettings, ReviewTeam } from "./teamReviewClient";

/**
 * Team mode's /admin/teams (D7): teams are confirmed as a whole, waivers are
 * a reminder, rosters are edited by admins. Unconfirmed teams sit on top —
 * they're what needs doing.
 */
export function TeamReviewBoard({
  teams,
  registrations,
  members,
  settings,
  numGroups,
}: {
  teams: Team[];
  registrations: Registration[];
  members: { team_id: string; registration_id: string }[];
  settings: ReviewSettings;
  numGroups: number;
}) {
  const { signedAt } = useWaiverStore();
  const regById = new Map(registrations.map((r) => [r.id, r]));
  const rosterOf = (t: Team) =>
    members
      .filter((m) => m.team_id === t.id)
      .map((m) => regById.get(m.registration_id))
      .filter((r): r is Registration => Boolean(r))
      .sort(
        (a, b) =>
          Number(b.id === t.captain_registration_id) - Number(a.id === t.captain_registration_id) ||
          a.name.localeCompare(b.name, "zh-Hant"),
      );
  const all: ReviewTeam[] = teams.map((team) => ({ team, roster: rosterOf(team) }));
  const byId = new Map(all.map((t) => [t.team.id, t]));
  const { pending, confirmed } = reviewSections(teams);
  const pendingTeams = pending.map((t) => byId.get(t.id)!);
  const confirmedTeams = confirmed.map((t) => byId.get(t.id)!);

  const confirmedForeign = confirmedTeams.reduce(
    (n, t) => n + t.roster.filter((r) => !r.is_taiwanese).length,
    0,
  );
  const unsignedTeams = all
    .map((t) => ({
      t,
      w: teamWaiverProgress(
        t.roster.map((r) => r.id),
        new Set(t.roster.filter((r) => signedAt(r.id)).map((r) => r.id)),
      ),
    }))
    .filter(({ w }) => w.signed < w.total);

  if (teams.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        還沒有隊伍。隊長送出隊伍報名表後會出現在這裡。
      </p>
    );
  }

  const card = (t: ReviewTeam) => (
    <TeamReviewCard
      // The name is in the key so the rename field starts from the new name
      // after a refresh.
      key={`${t.team.id}:${t.team.name}`}
      t={t}
      all={all}
      settings={settings}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground tabular-nums">
        已確認 {confirmedTeams.length} / {teams.length} 隊 ·{" "}
        {settings.scope === "tournament" ? (
          <span className={confirmedForeign > settings.maxForeign ? "text-amber-400" : ""}>
            已確認非台灣 {confirmedForeign}/{settings.maxForeign}
          </span>
        ) : settings.scope === "team" ? (
          <>非台灣每隊 ≤ {settings.maxForeign}</>
        ) : (
          <>已確認非台灣 {confirmedForeign}</>
        )}
      </p>

      {unsignedTeams.length > 0 && (
        <section className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
          <h2 className="text-xs font-semibold text-amber-300 mb-1.5">
            waiver 未簽齊（{unsignedTeams.length} 隊）
          </h2>
          <ul className="flex flex-col gap-1.5 text-xs">
            {unsignedTeams.map(({ t, w }) => (
              <li key={t.team.id}>
                <span className="font-medium">{t.team.name}</span>{" "}
                <span className="tabular-nums text-amber-300">
                  {w.signed}/{w.total}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · 還沒簽：
                  {t.roster
                    .filter((r) => w.unsigned.includes(r.id))
                    .map((r) => r.name)
                    .join("、")}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            只是提醒：不影響確認，也不影響上場，比賽當天到現場再請他們補簽。
          </p>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          未確認（{pendingTeams.length}）
        </h2>
        {pendingTeams.length === 0 ? (
          <p className="text-xs text-muted-foreground">沒有待確認的隊伍。</p>
        ) : (
          pendingTeams.map(card)
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          已確認（{confirmedTeams.length}）
        </h2>
        {confirmedTeams.length === 0 ? (
          <p className="text-xs text-muted-foreground">還沒有確認付款的隊伍。</p>
        ) : (
          confirmedTeams.map(card)
        )}
      </section>

      {confirmedTeams.length > 0 && (
        <SeedOrder
          // Remount when the confirmed set or its order changes on the server.
          key={confirmedTeams.map((t) => t.team.id).join(",")}
          teams={confirmedTeams.map((t) => t.team)}
          numGroups={numGroups}
        />
      )}
    </div>
  );
}

/**
 * The order the schedule snake-drafts confirmed teams into groups (team mode
 * has no skill ratings). Moves are saved one at a time; 抽籤 shuffles on the
 * server. Shows the groups this order would give.
 */
function SeedOrder({
  teams,
  numGroups,
}: {
  teams: Team[];
  numGroups: number;
}) {
  const router = useRouter();
  // `pending` covers the refresh after a save: until the new order is back,
  // `ids` is the old one, and a move computed from it would silently undo
  // the save that just went through (the server only checks the set).
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const blocked = busy || pending;
  const ids = teams.map((t) => t.id);
  const nameOf = new Map(teams.map((t) => [t.id, t.name]));
  const countIssue = scheduleTeamCountIssue(teams.length, numGroups);
  const groupOf = new Map(
    countIssue ? [] : seedIntoGroups(ids, numGroups).map((s) => [s.id, s.groupLabel]),
  );

  async function save(action: "order" | "draw", order: string[]) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/teams/seeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ids: order }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.message ?? json.error ?? `HTTP ${res.status}`);
      if (action === "draw") toast.success("已抽籤，順序已更新");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      startTransition(() => router.refresh());
    }
  }

  function move(i: number, d: -1 | 1) {
    const order = [...ids];
    [order[i], order[i + d]] = [order[i + d], order[i]];
    void save("order", order);
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          分組順序
        </h2>
        <Button size="sm" variant="outline" onClick={() => save("draw", ids)} disabled={blocked}>
          <Shuffle className="size-4" />
          隨機抽籤
        </Button>
      </div>
      <ol className="flex flex-col divide-y divide-border/40 rounded-lg border border-border/40">
        {ids.map((id, i) => (
          <li key={id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
            <span className="w-5 text-right tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="flex-1 truncate">{nameOf.get(id)}</span>
            {groupOf.get(id) && (
              <span className="shrink-0 text-xs text-muted-foreground">{groupOf.get(id)} 組</span>
            )}
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="往上"
              onClick={() => move(i, -1)}
              disabled={blocked || i === 0}
            >
              <ArrowUp className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="往下"
              onClick={() => move(i, 1)}
              disabled={blocked || i === ids.length - 1}
            >
              <ArrowDown className="size-4" />
            </Button>
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-muted-foreground">
        產生賽程時依這個順序蛇行分組（{numGroups === 4 ? "A B C D D C B A…" : "A B B A…"}），強隊排前面就會分在不同組。
        {countIssue ? ` ${countIssue}，還不能排賽程。` : ""}已有賽程的話，改順序要重新產生賽程才會套用。
      </p>
    </section>
  );
}
