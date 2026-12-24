import type { Match, MatchSet, Team } from "@/lib/db/types";
import { TIERS, type Tier } from "@/lib/tournamentFormat";
import {
  bracketMatchTitle,
  byGroupRecordLabel,
  refereeLabel,
  teamOrSource as teamLabel,
  tiedPlacesLabel,
  tierLabel,
} from "@/lib/matchLabels";
import { formatOfSchedule, placementBands, type PlacementBand } from "@/lib/ranking-helpers";
import type { RankOptions } from "@/lib/ranking";

interface Props {
  matches: Match[];
  sets: MatchSet[];
  teams: Team[];
  /** How pools rank (D24 with the tournament's tie orders; v1 for 2026
   *  archives). Default: D24 with no decided ties. */
  rank?: RankOptions;
}

const TIER_EMOJI: Record<Tier, string> = { gold: "🥇", silver: "🥈", bronze: "🥉" };

function MatchCard({
  m,
  teams,
  title,
  accent,
}: {
  m: Match;
  teams: Team[];
  title: string;
  accent: Tier;
}) {
  const isLive = m.status === "live";
  const isFinished = m.status === "finished";
  const isCanceled = m.status === "canceled";
  const accentBorder = ACCENT_BORDER[accent];
  return (
    <div
      className={`rounded-lg border p-3 ${
        isCanceled
          ? "border-dashed border-red-500/40 bg-red-500/5 opacity-70"
          : isLive
            ? "border-primary/50 bg-primary/5"
            : isFinished
              ? `${accentBorder} opacity-80`
              : accentBorder
      }`}
    >
      <div
        className={`text-xs uppercase mb-2 ${
          ACCENT_TEXT[accent]
        }`}
      >
        {title}
        {isCanceled && (
          <span className="ml-1.5 normal-case text-red-300">· 已取消</span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <Row
          name={teamLabel(m.team_a_id, m.team_a_from, teams)}
          struck={isCanceled}
        />
        <Row
          name={teamLabel(m.team_b_id, m.team_b_from, teams)}
          struck={isCanceled}
        />
      </div>
      {(m.referee_team_id || m.referee_from) && !isCanceled && !isFinished && (
        <p className="text-xs text-muted-foreground mt-1">
          🦓 {refereeLabel(m, teams)}
        </p>
      )}
    </div>
  );
}

const ACCENT_BORDER: Record<Tier, string> = {
  gold: "border-amber-400/40",
  silver: "border-slate-300/30",
  bronze: "border-orange-700/40",
};
const ACCENT_TEXT: Record<Tier, string> = {
  gold: "text-amber-300/80",
  silver: "text-slate-300/80",
  bronze: "text-orange-400/80",
};

function Row({ name, struck }: { name: string; struck?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span
        className={`text-sm ${
          struck ? "line-through text-muted-foreground" : ""
        }`}
      >
        {name}
      </span>
    </div>
  );
}

function loserOf(m: Match): string | null {
  if (!m.winner_team_id || !m.team_a_id || !m.team_b_id) return null;
  return m.winner_team_id === m.team_a_id ? m.team_b_id : m.team_a_id;
}

function BracketSection({
  matches,
  teams,
  tier,
}: {
  /** This tier's knockout matches only. */
  matches: Match[];
  teams: Team[];
  tier: Tier;
}) {
  const accent = tier;
  const thirdTitle = bracketMatchTitle({ tier, round: "third_place", slot: 1 });
  const tiedRankLabel = tiedPlacesLabel(tier);
  const semis = matches
    .filter((m) => m.round === "semifinal")
    .sort((a, b) => a.slot - b.slot);
  const final = matches.find((m) => m.round === "final");
  const thirdRow = matches.find((m) => m.round === "third_place");
  // "Present" = a live placement match that will actually be played. A
  // canceled row is kept in the DB (so users still see the match was cut)
  // but for bracket-fill purposes it's treated the same as "row doesn't
  // exist" — semi losers get displayed as tied.
  const third =
    thirdRow && thirdRow.status !== "canceled" ? thirdRow : undefined;
  if (semis.length === 0 && !final) return null;

  // Placement match missing (skipped by settings, or canceled by admin) →
  // display the two semi losers as tied. Only meaningful once both semis
  // have finished; until then we just hide the tile.
  const bothSemisFinished =
    semis.length === 2 && semis.every((m) => m.status === "finished");
  const showTied = !third && bothSemisFinished;
  const wasCanceled = thirdRow?.status === "canceled";
  const tiedLosers = showTied
    ? semis
        .map((m) => loserOf(m))
        .filter((id): id is string => Boolean(id))
    : [];

  return (
    // A 2-team tier (no semis: one match straight off the group standings)
    // would leave the semis column as an empty half, so it goes
    // single-column instead.
    <div
      className={
        semis.length === 0
          ? "flex flex-col gap-3"
          : "grid grid-cols-2 gap-3 items-center"
      }
    >
      {semis.length > 0 && (
        <div className="flex flex-col gap-3">
          {semis.map((m) => (
            <MatchCard
              key={m.id}
              m={m}
              teams={teams}
              title={bracketMatchTitle(m)}
              accent={accent}
            />
          ))}
        </div>
      )}
      <div className="flex flex-col gap-3">
        {final && (
          <MatchCard m={final} teams={teams} title={bracketMatchTitle(final)} accent={accent} />
        )}
        {third && (
          <MatchCard m={third} teams={teams} title={thirdTitle} accent={accent} />
        )}
        {wasCanceled && !showTied && (
          <div
            className={`rounded-lg border border-dashed p-3 opacity-70 ${ACCENT_BORDER[accent]}`}
          >
            <div className="text-xs uppercase mb-1 text-red-300">
              {thirdTitle}已取消
            </div>
            <p className="text-[11px] text-muted-foreground">
              準決賽結束後兩隊並列
            </p>
          </div>
        )}
        {showTied && (
          <div
            className={`rounded-lg border border-dashed p-3 ${ACCENT_BORDER[accent]}`}
          >
            <div
              className={`text-xs uppercase mb-2 ${ACCENT_TEXT[accent]}`}
            >
              {tiedRankLabel}
              {wasCanceled && (
                <span className="ml-1.5 normal-case text-[10px] text-red-300">
                  · {thirdTitle}已取消
                </span>
              )}
            </div>
            {tiedLosers.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                準決賽結束後顯示
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {tiedLosers.map((id) => (
                  <Row
                    key={id}
                    name={
                      teams.find((t) => t.id === id)?.name ?? id.slice(0, 6)
                    }
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Teams placed by group record: an unplayed tier, or the ranks below bronze. */
function PlacementSection({ band, teams }: { band: PlacementBand; teams: Team[] }) {
  return (
    <div className="rounded-lg border border-dashed border-border/60 p-3">
      <p className="text-[11px] text-muted-foreground mb-2">
        {band.tier ? "不打淘汰賽，" : ""}
        {byGroupRecordLabel(band.places)}
      </p>
      {band.rows === null ? (
        <p className="text-xs text-muted-foreground">
          {band.waitingForTie ? "預賽有同分，等主辦決定名次後公布" : "預賽結束後公布"}
        </p>
      ) : (
        <ol className="flex flex-col gap-1">
          {band.rows.map((r) => (
            <li key={r.teamId} className="flex items-baseline gap-2 text-sm">
              <span className="w-10 shrink-0 tabular-nums text-muted-foreground">第 {r.place}</span>
              <span className="flex-1 min-w-0 break-words">{teamLabel(r.teamId, null, teams)}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {r.tie && (
                  <span className={`mr-1.5 ${r.tie.decided ? "" : "text-amber-300"}`}>
                    {r.tie.decided ? "主辦決定" : "同分，待主辦決定"}
                  </span>
                )}
                {r.group} 組 #{r.rank}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * One section per tier, in place order, with D12's wording: 「🥈 銀級（5-8 名）」.
 * The layout is read off the generated matches (formatOfSchedule), not the
 * settings: settings edited after generation don't change the schedule.
 * Tiers set not to play and the ranks below bronze appear in their place in
 * the order, listing teams and places by group record once the groups end.
 */
export function Bracket({ matches, teams, sets, rank }: Props) {
  const knockout = matches.filter((m) => m.stage === "knockout");
  const format = formatOfSchedule(matches);
  const bands = placementBands(matches, sets, rank);

  if (!format || knockout.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-6">
        淘汰賽尚未建立。預賽結束後將自動填入。
      </p>
    );
  }

  const unbracketed = bands.find((b) => b.tier === null);
  return (
    <div className="flex flex-col gap-6">
      {format.tiers.map((t) => {
        const band = bands.find((b) => b.tier === t.tier);
        const tierMatches = knockout.filter((m) => m.tier === t.tier);
        if (!band && tierMatches.length === 0) return null;
        return (
          <section key={t.tier}>
            <h3 className={`text-sm font-semibold mb-2 ${ACCENT_TEXT[t.tier]}`}>
              {TIER_EMOJI[t.tier]} {tierLabel(t)}
            </h3>
            {band ? (
              <PlacementSection band={band} teams={teams} />
            ) : (
              <BracketSection matches={tierMatches} teams={teams} tier={t.tier} />
            )}
          </section>
        );
      })}
      {/* Knockout rows for a tier the schedule's own format doesn't have
          (hand-made data); shown rather than silently dropped. */}
      {TIERS.filter((tier) => !format.tiers.some((t) => t.tier === tier))
        .filter((tier) => knockout.some((m) => m.tier === tier))
        .map((tier) => (
          <section key={tier}>
            <h3 className={`text-sm font-semibold mb-2 ${ACCENT_TEXT[tier]}`}>{TIER_EMOJI[tier]}</h3>
            <BracketSection matches={knockout.filter((m) => m.tier === tier)} teams={teams} tier={tier} />
          </section>
        ))}
      {unbracketed && (
        <section>
          <h3 className="text-sm font-semibold mb-2 text-muted-foreground">
            {unbracketed.places[0]}-{unbracketed.places[1]} 名
          </h3>
          <PlacementSection band={unbracketed} teams={teams} />
        </section>
      )}
    </div>
  );
}
