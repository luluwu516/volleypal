import type { Match, Team } from "@/lib/db/types";
import { TIERS, type Tier } from "@/lib/tournamentFormat";
import { teamOrSource as teamLabel } from "@/lib/matchLabels";

interface Props {
  matches: Match[];
  teams: Team[];
}

// Interim headings, one section per tier the schedule has. The D12 wording
// with places (「銀級（5-8 名）」) comes with the bracket UI step.
const TIER_HEADING: Record<Tier, string> = {
  gold: "🥇 金級",
  silver: "🥈 銀級",
  bronze: "🥉 銅級",
};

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
            ? "border-orange-500/50 bg-orange-500/5"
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
      {m.referee_team_id && !isCanceled && (
        <p className="text-xs text-muted-foreground mt-1">
          🦓 {teamLabel(m.referee_team_id, null, teams)}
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
  const finalTitle = "決賽";
  const thirdTitle = "季軍戰";
  const tiedRankLabel = "並列第 3";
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
          {semis.map((m, i) => (
            <MatchCard
              key={m.id}
              m={m}
              teams={teams}
              title={`準決賽 ${i + 1}`}
              accent={accent}
            />
          ))}
        </div>
      )}
      <div className="flex flex-col gap-3">
        {final && (
          <MatchCard m={final} teams={teams} title={finalTitle} accent={accent} />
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

export function Bracket({ matches, teams }: Props) {
  const knockout = matches.filter((m) => m.stage === "knockout");
  const tiers = TIERS.filter((t) => knockout.some((m) => m.tier === t));

  if (tiers.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-6">
        淘汰賽尚未建立。預賽結束後將自動填入。
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {tiers.map((tier) => (
        <section key={tier}>
          <h3 className={`text-sm font-semibold mb-2 ${ACCENT_TEXT[tier]}`}>
            {TIER_HEADING[tier]}
          </h3>
          <BracketSection
            matches={knockout.filter((m) => m.tier === tier)}
            teams={teams}
            tier={tier}
          />
        </section>
      ))}
    </div>
  );
}
