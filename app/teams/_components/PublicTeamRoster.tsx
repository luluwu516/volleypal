import type { GroupingStrategy, Registration, Team } from "@/lib/db/types";
import { displayName } from "@/lib/format/name";
import {
  categoryIndex,
  classifiableFromRegistration,
  strategyParts,
} from "@/lib/classifiers";

// Dot colour by category position (every classifier has four categories).
const CATEGORY_DOT = ["bg-red-500", "bg-amber-500", "bg-violet-400", "bg-cyan-500"];

interface Member {
  team_id: string;
  registration_id: string;
}

// Public-safe view — shows name, setter marker, and the per-strategy attribute
// tag (the strategy's category: 火象, NF, 水局; none for 均衡分隊 or the 血型
// strategies). Deliberately hides skill, gender, birthday, email, phone, the
// raw MBTI type and blood type — those stay admin-only.
export function PublicTeamRoster({
  teams,
  members,
  registrations,
  strategy,
}: {
  teams: Team[];
  members: Member[];
  registrations: Registration[];
  /** null = no tags (team mode: captains built the teams). */
  strategy: GroupingStrategy | null;
}) {
  // Blood type stays admin-only (2026-12 decision): unlike 星座 / MBTI / 生肖
  // it reads as health data, so under the 血型 strategies players get no tag
  // here at all.
  const strategyClassifier = strategy ? strategyParts(strategy).classifier : null;
  const classifier = strategyClassifier?.key === "blood_type" ? null : strategyClassifier;
  const regById = new Map(registrations.map((r) => [r.id, r]));
  const membersByTeam = new Map<string, Registration[]>();
  for (const m of members) {
    const r = regById.get(m.registration_id);
    if (!r) continue;
    const list = membersByTeam.get(m.team_id) ?? [];
    list.push(r);
    membersByTeam.set(m.team_id, list);
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {teams.map((t) => {
        const roster = (membersByTeam.get(t.id) ?? []).slice().sort((a, b) =>
          displayName(a).localeCompare(displayName(b), "zh-Hant"),
        );
        return (
          <div
            key={t.id}
            className="rounded-lg border border-border/50 overflow-hidden"
          >
            <div
              className="px-3 py-2 flex items-center justify-between border-b border-border/40"
              style={{
                background: t.color ? `${t.color}22` : undefined,
                borderLeft: t.color ? `3px solid ${t.color}` : undefined,
              }}
            >
              <span className="font-semibold text-sm">{t.name}</span>
              <span className="text-xs text-muted-foreground">
                {roster.length} 人
              </span>
            </div>
            <ul className="divide-y divide-border/30">
              {roster.length === 0 ? (
                <li className="px-3 py-2 text-xs text-muted-foreground">
                  尚無成員
                </li>
              ) : (
                roster.map((r) => {
                  const i = classifier
                    ? categoryIndex(classifier, classifiableFromRegistration(r))
                    : -1;
                  const attrLabel =
                    classifier && i >= 0 ? classifier.label(classifier.categories[i]) : null;
                  const attrDotClass = i >= 0 ? CATEGORY_DOT[i % CATEGORY_DOT.length] : null;
                  return (
                    <li
                      key={r.id}
                      className="px-3 py-2 flex items-center gap-2 text-sm"
                    >
                      <span className="w-4 text-center" title={r.position ?? ""}>
                        {r.position === "setter" ? "🙌🏻" : ""}
                      </span>
                      <span className="flex-1 truncate">{displayName(r)}</span>
                      {attrLabel && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          {attrDotClass && (
                            <span
                              className={`size-1.5 rounded-full ${attrDotClass}`}
                              aria-hidden
                            />
                          )}
                          {attrLabel}
                        </span>
                      )}
                    </li>
                  );
                })
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
