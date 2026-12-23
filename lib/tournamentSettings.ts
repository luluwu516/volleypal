import { isValidTeamCount } from "./tournamentFormat";

/** The stored settings the cross-field rules compare against. */
export interface SettingsPairs {
  min_team_size: number;
  max_team_size: number;
  num_teams: number;
  num_groups: number;
  max_active_participants: number;
  max_non_taiwanese: number;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
}

/**
 * The first cross-field rule a settings PATCH breaks, or null. Each rule
 * runs only when the request sends one of its fields (stored values that
 * were already off don't block an unrelated save), and a field the request
 * doesn't send keeps its stored value, so changing one half of a pair is
 * still checked against the other half.
 */
export function settingsIssue(
  patch: Partial<SettingsPairs>,
  current: SettingsPairs,
): string | null {
  const sent = (k: keyof SettingsPairs) => patch[k] !== undefined;
  const v = <K extends keyof SettingsPairs>(k: K): SettingsPairs[K] =>
    patch[k] !== undefined ? (patch[k] as SettingsPairs[K]) : current[k];

  if (sent("min_team_size") || sent("max_team_size")) {
    const min = v("min_team_size");
    const max = v("max_team_size");
    if (min > max) return `每隊人數下限 ${min} 不能大於上限 ${max}`;
  }
  // D11: the teams must split evenly into the groups.
  if (sent("num_teams") || sent("num_groups")) {
    const teams = v("num_teams");
    const groups = v("num_groups");
    if (!isValidTeamCount(teams, groups)) {
      return `${teams} 隊無法平均分成 ${groups} 組（每組至少 2 隊）`;
    }
  }
  if (sent("max_active_participants") || sent("max_non_taiwanese")) {
    if (v("max_non_taiwanese") > v("max_active_participants")) {
      return "非台灣配額不能超過總人數上限";
    }
  }
  if (sent("registration_opens_at") || sent("registration_closes_at")) {
    const opens = v("registration_opens_at");
    const closes = v("registration_closes_at");
    if (opens && closes && Date.parse(opens) >= Date.parse(closes)) {
      return "報名截止時間要晚於開始時間";
    }
  }
  return null;
}
