"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type {
  GroupingStrategy,
  NonTaiwaneseScope,
  RegistrationMode,
  Tournament,
} from "@/lib/db/types";
import {
  GROUPING_STRATEGIES,
  strategyDescription,
  strategyLabel,
  strategyParts,
  type ClassifierKey,
} from "@/lib/classifiers";
import {
  LATE_FINISH_MIN,
  TIERS,
  TierOptionsSchema,
  clampGroupRounds,
  clampTeamCount,
  deriveFormat,
  estimateDayEnd,
  refereeCoverage,
  teamCountOptions,
  type Tier,
  type TierOption,
} from "@/lib/tournamentFormat";
import { describeFormat, tierLabel } from "@/lib/matchLabels";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { IntField, type IntFieldProps } from "@/components/admin/IntField";
import { OptionListEditor } from "@/components/admin/OptionListEditor";
import { intInputIssue, parseIntInput } from "@/lib/intInput";

interface Props {
  tournament: Tournament;
  /** Active players lacking each classifier's data, for the strategy hint (D14). */
  missingCounts: Record<ClassifierKey, number>;
  activeCount: number;
  /**
   * Why the mode can't change, or null (D6: registration has opened, or
   * registrations / teams exist). Worked out on the server — the PATCH
   * route enforces the same rule.
   */
  modeLock: string | null;
}

export function TournamentSettingsForm({
  tournament,
  missingCounts,
  activeCount,
  modeLock,
}: Props) {
  const router = useRouter();
  const [name, setName] = useState(tournament.name);
  const [year, setYear] = useState(String(tournament.year));
  const [strategy, setStrategy] = useState<GroupingStrategy>(
    tournament.grouping_strategy,
  );
  const savedGroups = tournament.num_groups === 4 ? 4 : 2;
  const [numGroups, setNumGroups] = useState<2 | 4>(savedGroups);
  const tierOptionsParsed = TierOptionsSchema.safeParse(tournament.tier_options ?? []);
  const savedTiers = toTierSwitches(tierOptionsParsed.success ? tierOptionsParsed.data : []);
  // All three tiers are kept even when the current size has fewer, so trying
  // a smaller team count and back doesn't lose a tier's switches.
  const [tierSwitches, setTierSwitches] = useState(savedTiers);
  const savedStart = (tournament.day_starts_at ?? DEFAULT_START).slice(0, 5);
  const [dayStartsAt, setDayStartsAt] = useState(savedStart);
  const [numTeams, setNumTeams] = useState(
    clampTeamCount(tournament.num_teams, savedGroups),
  );
  const [groupRounds, setGroupRounds] = useState(
    clampGroupRounds(tournament.group_rounds),
  );
  const [numCourts, setNumCourts] = useState(String(tournament.num_courts));
  const [matchDuration, setMatchDuration] = useState(
    String(tournament.match_duration_min),
  );
  const [groupTimeLimit, setGroupTimeLimit] = useState(
    String(tournament.group_stage_time_limit_min ?? 0),
  );
  const [maxActive, setMaxActive] = useState(
    String(tournament.max_active_participants),
  );
  const [maxNonTw, setMaxNonTw] = useState(String(tournament.max_non_taiwanese));
  const [regMode, setRegMode] = useState<RegistrationMode>(tournament.registration_mode);
  const [minTeamSize, setMinTeamSize] = useState(String(tournament.min_team_size));
  const [maxTeamSize, setMaxTeamSize] = useState(String(tournament.max_team_size));
  const teamMode = regMode === "team";
  const [nonTwScope, setNonTwScope] = useState<NonTaiwaneseScope>(
    tournament.non_taiwanese_scope ?? "none",
  );
  const [allowBroadcast, setAllowBroadcast] = useState(
    tournament.allow_player_broadcast,
  );
  const [rulesUrl, setRulesUrl] = useState(tournament.rules_doc_url ?? "");
  const [regUrl, setRegUrl] = useState(tournament.registration_form_url ?? "");
  const [waiverUrl, setWaiverUrl] = useState(tournament.waiver_url ?? "");
  const [regSheet, setRegSheet] = useState(tournament.registration_sheet_id ?? "");
  const [waiverSheet, setWaiverSheet] = useState(tournament.waiver_sheet_id ?? "");
  const [address, setAddress] = useState(tournament.venue_address ?? "");
  const [transport, setTransport] = useState(tournament.venue_transport ?? "");
  const [lunch, setLunch] = useState(tournament.venue_lunch_options ?? "");
  const [drink, setDrink] = useState(tournament.venue_drink_options ?? "");
  const [dinnerName, setDinnerName] = useState(
    tournament.dinner_venue_name ?? "",
  );
  const [dinnerAddress, setDinnerAddress] = useState(
    tournament.dinner_venue_address ?? "",
  );
  const [nearby, setNearby] = useState(tournament.venue_nearby ?? "");
  const [busy, setBusy] = useState(false);

  const yearField: IntFieldProps = {
    id: "year", label: "賽事年份", value: year, onChange: setYear, min: 2000, max: 2100,
  };
  const minTeamSizeField: IntFieldProps = {
    id: "minTeamSize", label: "每隊人數下限", value: minTeamSize, onChange: setMinTeamSize, min: 1, max: 30,
  };
  const maxTeamSizeField: IntFieldProps = {
    id: "maxTeamSize", label: "每隊人數上限", value: maxTeamSize, onChange: setMaxTeamSize, min: 1, max: 30,
  };
  const courtsField: IntFieldProps = {
    id: "courts", label: "場地數", value: numCourts, onChange: setNumCourts, min: 1, max: 6,
  };
  const durationField: IntFieldProps = {
    id: "duration", label: "每場長度 (分)", value: matchDuration, onChange: setMatchDuration, min: 10, max: 120,
  };
  const timeLimitField: IntFieldProps = {
    id: "limit", label: "預賽單場時間上限 (分)", value: groupTimeLimit, onChange: setGroupTimeLimit, min: 0, max: 120,
  };
  const maxActiveField: IntFieldProps = {
    id: "maxActive", label: "總球員數上限", value: maxActive, onChange: setMaxActive, min: 8, max: 200,
  };
  const maxNonTwField: IntFieldProps = {
    id: "maxNonTw",
    label: nonTwScope === "team" ? "每隊非台灣人上限" : "非台灣人上限",
    value: maxNonTw,
    onChange: setMaxNonTw,
    min: 0,
    max: parseIntInput(maxActive) ?? undefined,
  };
  // The ones on screen, top to bottom: save() stops at the first blank one.
  const shownIntFields = [
    yearField,
    ...(teamMode ? [minTeamSizeField, maxTeamSizeField] : []),
    courtsField,
    durationField,
    timeLimitField,
    maxActiveField,
    ...(nonTwScope !== "none" ? [maxNonTwField] : []),
  ];
  const timeLimitMin = parseIntInput(groupTimeLimit);

  // The PATCH body, in the shape the route takes. Only the fields that
  // differ from `baseline` are sent: an admin saving the lunch list from a
  // page opened hours ago must not send back the stale values of everything
  // else (re-enabling the player broadcast someone just turned off, or
  // undoing the team count the scheduler wrote).
  // Number fields are compared as numbers, so retyping the same value is no
  // change. A blank one is null here; save() never sends it.
  const values = {
    name,
    year: parseIntInput(year),
    grouping_strategy: strategy,
    num_teams: numTeams,
    num_groups: numGroups,
    group_rounds: groupRounds,
    tier_options: fromTierSwitches(tierSwitches),
    day_starts_at: dayStartsAt,
    num_courts: parseIntInput(numCourts),
    match_duration_min: parseIntInput(matchDuration),
    // null means "no limit" in this column, so blank has to be undefined.
    group_stage_time_limit_min: timeLimitMin === null ? undefined : timeLimitMin || null,
    max_active_participants: parseIntInput(maxActive),
    max_non_taiwanese: parseIntInput(maxNonTw),
    non_taiwanese_scope: nonTwScope,
    registration_mode: regMode,
    min_team_size: parseIntInput(minTeamSize),
    max_team_size: parseIntInput(maxTeamSize),
    allow_player_broadcast: allowBroadcast,
    rules_doc_url: rulesUrl.trim() || null,
    registration_form_url: regUrl.trim() || null,
    waiver_url: waiverUrl.trim() || null,
    registration_sheet_id: regSheet.trim() || null,
    waiver_sheet_id: waiverSheet.trim() || null,
    venue_address: address || null,
    venue_transport: transport || null,
    venue_lunch_options: lunch || null,
    venue_drink_options: drink || null,
    dinner_venue_name: dinnerName || null,
    dinner_venue_address: dinnerAddress || null,
    venue_nearby: nearby || null,
  };
  // What the inputs started from (the tournament prop at mount, run through
  // the same shaping), moved forward on each save. Not the live prop: after
  // router.refresh() it may carry another admin's change, and comparing
  // against it would make this page's stale input look like an edit.
  const [baseline, setBaseline] = useState(values);
  // Emptied, then hidden by switching the mode or the quota scope: the
  // organizer can't see it to fix it, so it keeps its saved value.
  const hiddenBlank = (k: string, v: unknown) =>
    v === null &&
    ((!teamMode && (k === "min_team_size" || k === "max_team_size")) ||
      (nonTwScope === "none" && k === "max_non_taiwanese"));
  const changes = Object.fromEntries(
    Object.entries(values).filter(
      ([k, v]) =>
        !hiddenBlank(k, v) &&
        JSON.stringify(v) !== JSON.stringify(baseline[k as keyof typeof values]),
    ),
  );
  const dirty = Object.keys(changes).length > 0;

  // The team-count options are multiples of the group count, so switching
  // groups snaps the count to the nearest one that splits evenly.
  function changeNumGroups(g: 2 | 4) {
    setNumGroups(g);
    const n = clampTeamCount(numTeams, g);
    if (n !== numTeams) {
      setNumTeams(n);
      toast.info(`隊伍數已改為 ${n} 隊`, { description: `${numTeams} 隊無法平均分成 ${g} 組。` });
    }
  }

  async function save() {
    if (!dirty) {
      toast.info("沒有變更");
      return;
    }
    for (const f of shownIntFields) {
      const issue = intInputIssue(f.label, f.value);
      if (issue) {
        toast.error(issue);
        // The save bar floats, so the field may be screens away.
        document.getElementById(f.id)?.focus();
        return;
      }
    }
    if (teamMode && Number(minTeamSize) > Number(maxTeamSize)) {
      toast.error("每隊人數下限不能大於上限");
      return;
    }
    if (nonTwScope === "tournament" && Number(maxNonTw) > Number(maxActive)) {
      toast.error("非台灣配額不能超過總人數上限");
      return;
    }
    const sent = { ...baseline, ...changes };
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/tournament/${tournament.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "儲存失敗");
      }
      toast.success("已儲存");
      setBaseline(sent);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    // Wrapper div bounds the sticky save button's containing block so it
    // stops floating exactly when scrolled past the Card — the export
    // section below is a sibling of this wrapper, safe from overlap.
    <div className="flex flex-col gap-3">
    {/* gap-2 + py-3 override the shadcn Card defaults (gap-6 + py-6) so
        this form fits an iPhone SE viewport with less scrolling. */}
    <Card className="gap-2 py-3">
      <CardHeader className="pb-1">
        <CardTitle className="text-base">
          {tournament.name} · {tournament.year}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3 min-w-0">
        <div>
          <Label htmlFor="name">賽事名稱</Label>
          <Input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>
        <div>
          <IntField {...yearField} />
        </div>
        <RegistrationModeField
          mode={regMode}
          onMode={setRegMode}
          lock={modeLock}
          minTeamSize={minTeamSizeField}
          maxTeamSize={maxTeamSizeField}
        />
        <TournamentSizeSection
          numTeams={numTeams}
          onNumTeams={setNumTeams}
          numGroups={numGroups}
          onNumGroups={changeNumGroups}
          groupRounds={groupRounds}
          onGroupRounds={setGroupRounds}
          tierSwitches={tierSwitches}
          onTierSwitches={setTierSwitches}
          tierOptionsInvalid={!tierOptionsParsed.success}
          teamMode={teamMode}
        />

        {/* Team mode has no team building: captains bring their rosters (D7). */}
        {!teamMode && (
          <StrategyField
            strategy={strategy}
            onStrategy={setStrategy}
            numTeams={numTeams}
            missingCounts={missingCounts}
            activeCount={activeCount}
          />
        )}

        <div>
          <IntField {...courtsField} />
        </div>
        <div>
          <IntField {...durationField} />
        </div>
        <MatchDaySection
          numTeams={numTeams}
          numGroups={numGroups}
          groupRounds={groupRounds}
          tierSwitches={tierSwitches}
          numCourts={parseIntInput(numCourts)}
          matchDuration={parseIntInput(matchDuration)}
          dayStartsAt={dayStartsAt}
          onDayStartsAt={setDayStartsAt}
        />
        <div>
          <IntField {...timeLimitField} />
          <p className="text-xs text-muted-foreground mt-1">
            時間到當下比分高的一方獲勝。留 0 = 不限時，照正規規則打到三戰兩勝。
          </p>
        </div>

        <div className="border-t border-border/40 pt-2">
          <p className="text-xs uppercase text-muted-foreground mb-2 tracking-wider">
            報名人數上限
          </p>
          <div className="flex flex-col gap-3">
            <div>
              <IntField {...maxActiveField} />
            </div>
            <div>
              <Label htmlFor="nonTwScope">非台灣人名額</Label>
              <select
                id="nonTwScope"
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                value={nonTwScope}
                onChange={(e) => setNonTwScope(e.target.value as NonTaiwaneseScope)}
              >
                <option value="none">不限</option>
                <option value="tournament">整個賽事的上限</option>
                <option value="team">每隊的上限</option>
              </select>
            </div>
            {nonTwScope !== "none" && (
              <div>
                <IntField {...maxNonTwField} />
                <p className="text-xs text-muted-foreground mt-1">
                  {teamMode
                    ? nonTwScope === "team"
                      ? "確認隊伍時檢查該隊名單。"
                      : "確認隊伍時檢查：已確認的隊伍加上這隊，全賽事非台灣人不能超過上限。"
                    : nonTwScope === "team"
                      ? "一鍵分隊時每隊最多排這麼多人，排不出來會告訴你原因。確認報名時不檢查。"
                      : "硬上限 — 超過就進候補,不管台灣人有沒有滿。台灣人補足剩下的名額。"}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-border/40 pt-2">
          <p className="text-xs uppercase text-muted-foreground mb-2 tracking-wider">
            緊急廣播
          </p>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowBroadcast}
              onChange={(e) => setAllowBroadcast(e.target.checked)}
              className="size-5 mt-0.5 rounded border-input accent-emerald-500 shrink-0"
            />
            <span className="flex-1">
              <span className="text-sm font-medium">
                開放球員緊急廣播
              </span>
              <span className="block text-xs text-muted-foreground mt-0.5">
                球員可從 App 底部 🚨 送出「缺器材 / 有人受傷」廣播。只在比賽日
                當天開放（其他日子不顯示按鈕），沒填比賽日就不會開放。比賽日當天也
                可以關閉：關閉後新的廣播被擋,已發出的廣播照原本流程過期或手動刪除。
              </span>
            </span>
          </label>
        </div>

        <div className="border-t border-border/40 pt-2">
          <p className="text-xs uppercase text-muted-foreground mb-2 tracking-wider">
            比賽詳情連結
          </p>
          <div className="flex flex-col gap-3">
            <div>
              <Label htmlFor="rules">競賽規章 URL</Label>
              <Input
                id="rules"
                type="url"
                placeholder="https://docs.google.com/..."
                value={rulesUrl}
                onChange={(e) => setRulesUrl(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="reg">報名表單 URL</Label>
              <Input
                id="reg"
                type="url"
                placeholder="https://forms.gle/..."
                value={regUrl}
                onChange={(e) => setRegUrl(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="waiver">場館 Waiver URL</Label>
              <Input
                id="waiver"
                type="url"
                placeholder="https://forms.gle/... 或 PDF 連結"
                value={waiverUrl}
                onChange={(e) => setWaiverUrl(e.target.value)}
              />
            </div>
            {/* D9: read by 與 Google Sheet 對帳 through the service account. */}
            <div>
              <Label htmlFor="regsheet">
                {teamMode ? "隊伍報名表" : "報名表"}的回應試算表（對帳用）
              </Label>
              <Input
                id="regsheet"
                placeholder="貼上試算表網址或 ID"
                value={regSheet}
                onChange={(e) => setRegSheet(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="waiversheet">Waiver 的回應試算表（對帳用）</Label>
              <Input
                id="waiversheet"
                placeholder="貼上試算表網址或 ID"
                value={waiverSheet}
                onChange={(e) => setWaiverSheet(e.target.value)}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                兩份試算表都要「共用」給這個部署的 service account（檢視者）。
              </p>
            </div>
          </div>
        </div>

        <div className="border-t border-border/40 pt-2">
          <p className="text-xs uppercase text-muted-foreground mb-2 tracking-wider">
            場館資訊
          </p>
          <div className="flex flex-col gap-3">
            <div>
              <Label htmlFor="address">場館地址（用於導航按鈕）</Label>
              <Input
                id="address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="例如：123 Main St, Los Angeles, CA 90001"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <div>
              <Label htmlFor="transport">交通</Label>
              <textarea
                id="transport"
                rows={2}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                value={transport}
                onChange={(e) => setTransport(e.target.value)}
                placeholder="例如：地鐵 7 號線 XX 站 5 號出口 步行 8 分鐘"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <div>
              <Label htmlFor="nearby">其他補給</Label>
              <textarea
                id="nearby"
                rows={2}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                value={nearby}
                onChange={(e) => setNearby(e.target.value)}
                placeholder="例如:旁邊 7-11,急救藥局在轉角"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
          </div>
        </div>

        <div className="border-t border-border/40 pt-2">
          <p className="text-xs uppercase text-muted-foreground mb-2 tracking-wider">
            食物選擇
          </p>
          <div className="flex flex-col gap-3">
            <div>
              <Label htmlFor="dinnerName">晚餐餐廳名稱</Label>
              <Input
                id="dinnerName"
                value={dinnerName}
                onChange={(e) => setDinnerName(e.target.value)}
                placeholder="例如:鼎泰豐"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <div>
              <Label htmlFor="dinnerAddr">晚餐餐廳地址（用於導航）</Label>
              <Input
                id="dinnerAddr"
                value={dinnerAddress}
                onChange={(e) => setDinnerAddress(e.target.value)}
                placeholder="例如:1108 S Baldwin Ave, Arcadia, CA 91007"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <div>
              <Label>午餐選擇</Label>
              <OptionListEditor
                value={lunch}
                onChange={setLunch}
                namePlaceholder="例如 Chick-fil-A"
              />
            </div>
            <div>
              <Label>飲料選擇</Label>
              <OptionListEditor
                value={drink}
                onChange={setDrink}
                namePlaceholder="例如 TP Tea"
              />
            </div>
          </div>
        </div>

        </div>
      </CardContent>
    </Card>

    {/* Floating save bar — mirrors the pattern used by 一鍵分隊 on
        /admin/teams. Sticks above BottomNav (≈4rem) + safe-area, and
        stops naturally at the wrapper div's bottom so the JSON/CSV
        export section below never gets covered. */}
    <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] bg-background/80 backdrop-blur-sm py-2 -mx-4 px-4 border-t border-border/30 flex items-center gap-2">
      <Button
        onClick={save}
        disabled={busy}
        className="flex-1"
      >
        {busy ? "儲存中…" : "儲存"}
      </Button>
      {dirty && !busy && (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/40 px-2 py-1 text-[11px] text-amber-200">
          <span className="size-1.5 rounded-full bg-amber-400 animate-pulse" />
          有未儲存變更
        </span>
      )}
    </div>
    </div>
  );
}

const DEFAULT_START = "09:00";

type TierSwitches = Record<Tier, { play: boolean; thirdPlace: boolean }>;

/** tier_options (only deviations listed) → one row per tier. */
function toTierSwitches(options: TierOption[]): TierSwitches {
  const out = {} as TierSwitches;
  for (const tier of TIERS) {
    const o = options.find((x) => x.tier === tier);
    out[tier] = { play: tier === "gold" || o?.play !== false, thirdPlace: o?.third_place !== false };
  }
  return out;
}

/** Back to tier_options, listing only what differs from the defaults (play,
 *  with a third-place match), so an untouched tier stays out of the column. */
function fromTierSwitches(s: TierSwitches): TierOption[] {
  const out: TierOption[] = [];
  for (const tier of TIERS) {
    const o: TierOption = { tier };
    if (tier !== "gold" && !s[tier].play) o.play = false;
    if (!s[tier].thirdPlace) o.third_place = false;
    if (o.play !== undefined || o.third_place !== undefined) out.push(o);
  }
  return out;
}

const SELECT_CLASS =
  "w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

/**
 * Tournament SIZE and FORMAT — teams, groups (D11), group rounds, and each
 * tier's switches (D19). All numbers: deriveFormat() turns them into the
 * bracket, so there is no list of formats to pick from. They were once a
 * "format" enum with entries like "8 teams, gold only", which meant a new
 * enum value and a migration every time a roster was a different size.
 */
function TournamentSizeSection({
  numTeams,
  onNumTeams,
  numGroups,
  onNumGroups,
  groupRounds,
  onGroupRounds,
  tierSwitches,
  onTierSwitches,
  tierOptionsInvalid,
  teamMode,
}: {
  teamMode: boolean;
  numTeams: number;
  onNumTeams: (n: number) => void;
  numGroups: 2 | 4;
  onNumGroups: (g: 2 | 4) => void;
  groupRounds: number;
  onGroupRounds: (n: number) => void;
  tierSwitches: TierSwitches;
  onTierSwitches: (s: TierSwitches) => void;
  tierOptionsInvalid: boolean;
}) {
  // numTeams comes from teamCountOptions(numGroups), so this can't throw.
  const format = deriveFormat({
    numTeams,
    numGroups,
    groupRounds,
    tierOptions: fromTierSwitches(tierSwitches),
  });
  const setTier = (tier: Tier, patch: Partial<TierSwitches[Tier]>) =>
    onTierSwitches({ ...tierSwitches, [tier]: { ...tierSwitches[tier], ...patch } });

  return (
    <div className="border-t border-border/40 pt-2">
      <p className="text-xs uppercase text-muted-foreground mb-2 tracking-wider">
        賽事規模與賽制
      </p>
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-3 gap-2">
          <div>
            <Label htmlFor="numgroups">分組</Label>
            <select
              id="numgroups"
              className={SELECT_CLASS}
              value={numGroups}
              onChange={(e) => onNumGroups(Number(e.target.value) === 4 ? 4 : 2)}
            >
              <option value={2}>2 組</option>
              <option value={4}>4 組</option>
            </select>
          </div>
          <div>
            {/* Team mode schedules the confirmed teams, however many there
                are (2026-12 decision); this only drives the estimate. */}
            <Label htmlFor="numteams">{teamMode ? "預計隊數" : "隊伍數"}</Label>
            <select
              id="numteams"
              className={SELECT_CLASS}
              value={numTeams}
              onChange={(e) => onNumTeams(Number(e.target.value))}
            >
              {teamCountOptions(numGroups).map((n) => (
                <option key={n} value={n}>
                  {n} 隊
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="grouprounds">預賽</Label>
            <select
              id="grouprounds"
              className={SELECT_CLASS}
              value={groupRounds}
              onChange={(e) => onGroupRounds(Number(e.target.value))}
            >
              <option value={1}>單循環</option>
              <option value={2}>雙循環</option>
            </select>
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground">
          {describeFormat(format)}
        </p>

        <div className="rounded-md border border-border/60 text-xs">
          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 px-3 py-1.5 text-[11px] text-muted-foreground border-b border-border/40">
            <span>淘汰賽分級</span>
            <span className="w-10 text-center">進行</span>
            <span className="w-12 text-center">季軍戰</span>
          </div>
          {format.tiers.map((t) => {
            const sw = tierSwitches[t.tier];
            return (
              <div
                key={t.tier}
                className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 px-3 py-2 border-b border-border/20 last:border-b-0"
              >
                <span>
                  {tierLabel(t)}
                  <span className="block text-[11px] text-muted-foreground">
                    {!t.played
                      ? "不打，依預賽成績排名"
                      : t.size === 2
                        ? "一場定名次"
                        : t.thirdPlace
                          ? "準決賽、決賽、季軍戰"
                          : "準決賽、決賽，準決賽敗隊並列"}
                  </span>
                </span>
                <input
                  type="checkbox"
                  aria-label={`${tierLabel(t)} 進行`}
                  className="size-5 w-10 accent-emerald-500"
                  checked={t.tier === "gold" || sw.play}
                  // Gold is always played (D19): it is the tournament.
                  disabled={t.tier === "gold"}
                  onChange={(e) => setTier(t.tier, { play: e.target.checked })}
                />
                <input
                  type="checkbox"
                  aria-label={`${tierLabel(t)} 季軍戰`}
                  className="size-5 w-12 accent-emerald-500"
                  checked={t.size === 4 && t.played && sw.thirdPlace}
                  // A 2-team tier is one match; an unplayed one has none.
                  disabled={t.size !== 4 || !t.played}
                  onChange={(e) => setTier(t.tier, { thirdPlace: e.target.checked })}
                />
              </div>
            );
          })}
          {format.unbracketed && (
            <div className="px-3 py-2 text-muted-foreground">
              {format.unbracketed.places[0]}-{format.unbracketed.places[1]} 名：
              不打淘汰賽，依預賽成績排名
            </div>
          )}
        </div>
        {tierOptionsInvalid && (
          <p className="text-xs text-amber-400">
            資料庫裡的分級選項格式不正確，目前以預設值（各級都打、都打季軍戰）顯示；儲存後會改正。
          </p>
        )}

        {teamMode ? (
          <p className="text-[11px] text-muted-foreground">
            隊伍報名的賽程只排已確認付款的隊伍，隊數以產生賽程時的已確認隊數為準；這裡的預計隊數只用來估算結束時間。
            改分組或各級開關後重新產生賽程才會套用，會清掉未完成的賽程。
          </p>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            改隊伍數或分組後要重新「一鍵分隊」再「產生賽程」才會套用；只改各級開關的話重新產生賽程即可。
            兩者都會清掉現有的隊伍或未完成的賽程。
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The first match's time and D11's estimated end. Recomputed on every
 * keystroke from the unsaved values, so the organizer can see the effect of
 * a court, a group count or a tier switch before saving. The reason to
 * resize is almost always the venue booking, and this is the number being
 * checked against it.
 */
function MatchDaySection({
  numTeams,
  numGroups,
  groupRounds,
  tierSwitches,
  numCourts,
  matchDuration,
  dayStartsAt,
  onDayStartsAt,
}: {
  numTeams: number;
  numGroups: 2 | 4;
  groupRounds: number;
  tierSwitches: TierSwitches;
  /** null while the field is blank. */
  numCourts: number | null;
  matchDuration: number | null;
  dayStartsAt: string;
  onDayStartsAt: (v: string) => void;
}) {
  const format = deriveFormat({
    numTeams,
    numGroups,
    groupRounds,
    tierOptions: fromTierSwitches(tierSwitches),
  });

  return (
    <div className="flex flex-col gap-2">
      <div>
        <Label htmlFor="daystart">第一場開打時間</Label>
        <Input
          id="daystart"
          type="time"
          step={300}
          value={dayStartsAt}
          onChange={(e) => onDayStartsAt(e.target.value)}
        />
        <p className="text-xs text-muted-foreground mt-1">
          用來估算結束時間，也是產生賽程時的預設開始時間。
        </p>
      </div>

      {numCourts !== null && numCourts > 0 && matchDuration !== null && matchDuration > 0 ? (
        <DayEstimate
          format={format}
          numTeams={numTeams}
          numGroups={numGroups}
          courts={numCourts}
          duration={matchDuration}
          dayStartsAt={dayStartsAt}
        />
      ) : (
        <p className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          填好場地數和每場長度後，這裡會顯示預估結束時間。
        </p>
      )}
    </div>
  );
}

/** The estimate itself; only rendered with a usable court count and length. */
function DayEstimate({
  format,
  numTeams,
  numGroups,
  courts,
  duration,
  dayStartsAt,
}: {
  format: ReturnType<typeof deriveFormat>;
  numTeams: number;
  numGroups: 2 | 4;
  courts: number;
  duration: number;
  dayStartsAt: string;
}) {
  const end = estimateDayEnd(format, courts, duration, dayStartsAt || DEFAULT_START);
  const refs = refereeCoverage(numTeams, courts, numGroups);
  const lateHour = `${Math.floor(LATE_FINISH_MIN / 60)}:${String(LATE_FINISH_MIN % 60).padStart(2, "0")}`;

  return (
    <>
      <div
        className={
          "rounded-md border px-3 py-2 text-xs flex flex-wrap gap-x-4 gap-y-1 tabular-nums " +
          (end.late
            ? "border-amber-500/40 bg-amber-500/10 text-amber-100"
            : "border-border/60 bg-muted/30")
        }
      >
        <span>
          預估結束 <span className="font-semibold text-sm">{end.label}</span>
        </span>
        <span>
          總場數 <span className="font-semibold">{format.totalMatches}</span>
        </span>
        <span>
          時段 <span className="font-semibold">{end.slots}</span>
        </span>
        <span>
          佔用場地{" "}
          <span className="font-semibold">{formatSpan(end.slots * duration)}</span>
        </span>
        {end.late && (
          <span className="w-full">
            ⚠ 會打到 {lateHour} 之後。可以改成 4 組、加場地、縮短每場時間，或關掉下面級別的季軍戰／整個級別。
          </span>
        )}
        <span className={"w-full text-[11px] " + (end.late ? "" : "text-muted-foreground")}>
          以 {courts} 個場地、每場 {duration} 分、中間不休息計。預賽排程還有「不連續兩場」的休息限制，實際可能再多一個時段。
        </span>
      </div>

      {!refs.ok && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          ⚠ 同時開 {refs.concurrent} 場會用掉 {refs.playing} 隊,只剩{" "}
          {refs.resting} 隊能當裁判,但需要 {refs.concurrent} 隊。部分預賽會排
          不到裁判(賽程的裁判欄會是空的),要現場自己找人。
          {numTeams} 隊最多用 {refs.maxCourts} 個場地;
          {courts} 個場地需要 ≥ {refs.minTeams} 隊。
        </p>
      )}
    </>
  );
}

/** "3 小時 30 分" from a minute count; drops the hours part under an hour. */
function formatSpan(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} 分`;
  return m === 0 ? `${h} 小時` : `${h} 小時 ${m} 分`;
}

/**
 * 分隊策略 (D14): every strategy works with any team count, so nothing is
 * disabled. What the organizer needs to see instead is which field the
 * strategy reads and how many confirmed players lack it — they become
 * fill-ins (D23), which is fine for one or two and a reason to pick another
 * strategy for a dozen.
 */
function StrategyField({
  strategy,
  onStrategy,
  numTeams,
  missingCounts,
  activeCount,
}: {
  strategy: GroupingStrategy;
  onStrategy: (s: GroupingStrategy) => void;
  numTeams: number;
  missingCounts: Record<ClassifierKey, number>;
  activeCount: number;
}) {
  const { classifier } = strategyParts(strategy);
  const missing = classifier ? missingCounts[classifier.key] : 0;
  return (
    <div>
      <Label htmlFor="strategy">分隊策略</Label>
      <select
        id="strategy"
        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        value={strategy}
        onChange={(e) => onStrategy(e.target.value as GroupingStrategy)}
      >
        {GROUPING_STRATEGIES.map((s) => (
          <option key={s} value={s}>
            {strategyLabel(s)}
          </option>
        ))}
      </select>
      <p className="text-[11px] text-muted-foreground mt-1">
        {strategyDescription(strategy)}，分成 {numTeams} 隊。
      </p>
      {classifier ? (
        <p
          className={`text-[11px] mt-0.5 ${missing > 0 ? "text-amber-400" : "text-muted-foreground"}`}
        >
          需要：{classifier.fieldLabel}。正式名單 {activeCount} 人中
          {missing > 0
            ? ` ${missing} 人缺資料，會排在最後補到人數少的隊伍，並在分隊結果上標示。`
            : "沒有人缺資料。"}
        </p>
      ) : (
        <p className="text-[11px] text-muted-foreground mt-0.5">不需要生日、MBTI 或血型。</p>
      )}
      <p className="text-[11px] text-muted-foreground mt-0.5">
        改動後下次「一鍵分隊」才會套用。
      </p>
    </div>
  );
}

/**
 * 報名方式 (D6). Fixed once registration opens or anything is registered
 * (lib/registrationMode). Team size bounds (D7) only matter in team mode, so
 * they only show there.
 */
function RegistrationModeField({
  mode,
  onMode,
  lock,
  minTeamSize,
  maxTeamSize,
}: {
  mode: RegistrationMode;
  onMode: (m: RegistrationMode) => void;
  /** Why it can't be switched, or null. */
  lock: string | null;
  minTeamSize: IntFieldProps;
  maxTeamSize: IntFieldProps;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Label htmlFor="regMode">報名方式</Label>
        <select
          id="regMode"
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
          value={mode}
          disabled={lock !== null}
          onChange={(e) => onMode(e.target.value as RegistrationMode)}
        >
          <option value="individual">個人報名（主辦分隊）</option>
          <option value="team">隊伍報名（隊長代報整隊）</option>
        </select>
        <p className="text-[11px] text-muted-foreground mt-1">
          {lock ?? "報名開始後，或已有任何報名資料時，就不能切換。"}
        </p>
      </div>
      {mode === "team" && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <IntField {...minTeamSize} />
          </div>
          <div>
            <IntField {...maxTeamSize} />
          </div>
          <p className="col-span-2 text-[11px] text-muted-foreground -mt-1">
            含隊長。報名表送出的人數不在範圍內時，隊伍照樣建立，但會列入待處理。
          </p>
        </div>
      )}
    </div>
  );
}
