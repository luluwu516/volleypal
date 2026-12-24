import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { buildFullSchedule, seedIntoGroups } from "@/lib/scheduler";
import { deriveFormat, TierOptionsSchema } from "@/lib/tournamentFormat";
import { findAdminByPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";
import { confirmedSeedOrder, scheduleTeamCountIssue } from "@/lib/teamReview";
import { errorText, jsonError } from "@/lib/auth/guard";
import { SCHEDULE_STARTED_MESSAGE } from "@/lib/scheduler";

const Body = z.object({
  tournamentId: z.string().uuid(),
  numCourts: z.number().int().min(1).max(8),
  matchDurationMin: z.number().int().min(10).max(180),
  startsAt: z.string(),
  pin: z.string().min(4).max(32).optional(),
});

export async function POST(req: Request) {
  try {
    return await generate(req);
  } catch (e) {
    console.error("schedule generate failed", e);
    return jsonError(errorText(e), 500);
  }
}

async function generate(req: Request) {
  const sess = await getAdminSession();
  if (!sess.adminId) return jsonError("unauthorized", 401);
  if (sess.locked) return jsonError("locked", 403);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || Number.isNaN(Date.parse(parsed.data.startsAt))) {
    return jsonError("場地數、每場時間或起始時間格式不正確", 400);
  }
  const body = parsed.data;
  const db = supabaseAdmin();

  // Once any match is live or finished the schedule can't be regenerated
  // (2026-12 decision). Regenerating used to keep finished matches, which
  // collided with the knockout's unique position index (after the delete had
  // already run — wiping the rest of the day) and doubled every played group
  // fixture. After kickoff the schedule changes one match at a time: cancel /
  // restore, referee, assigning a knockout team.
  const { count: startedCount, error: sErr } = await db
    .from("matches")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", body.tournamentId)
    .in("status", ["live", "finished"]);
  if (sErr) throw sErr;
  if ((startedCount ?? 0) > 0) return jsonError(SCHEDULE_STARTED_MESSAGE, 409);

  // Regeneration guard: if the tournament already has a schedule, require the
  // logged-in admin to re-enter their PIN. Prevents fat-finger regenerations
  // that would wipe the schedule (referees, cancellations etc.).
  const { count: existingCount, error: cErr } = await db
    .from("matches")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", body.tournamentId);
  if (cErr) throw cErr;
  if ((existingCount ?? 0) > 0) {
    if (!body.pin) {
      return NextResponse.json(
        { error: "pin_required", message: "已有賽程，請輸入 PIN 確認重排" },
        { status: 401 },
      );
    }
    if (!(await tryRateLimit(`schedule-regen:${clientIp(req)}`, 5, 60))) {
      return jsonError("嘗試次數過多，請稍後再試", 429);
    }
    const admin = await findAdminByPin(body.pin);
    if (!admin || admin.id !== sess.adminId) return jsonError("PIN 不正確", 401);
  }

  // Size, groups and per-tier options live on the tournament row so the
  // choices persist across regens; the bracket is derived from them.
  const { data: tournamentRow, error: trErr } = await db
    .from("tournaments")
    .select("num_teams, num_groups, group_rounds, tier_options, registration_mode")
    .eq("id", body.tournamentId)
    .maybeSingle();
  if (trErr) throw trErr;
  if (!tournamentRow) return jsonError("找不到賽事", 404);
  // Team mode (D7): the schedule is the confirmed teams, in the admin's
  // seed order, and the team count follows them (2026-12 decision) — the
  // settings' count is only an estimate there. Unconfirmed teams may never
  // pay, so they stay out.
  const teamMode = tournamentRow.registration_mode === "team";
  let teamIdsBySeed: string[] | null = null;
  if (teamMode) {
    const { data: teamRows, error: tmErr } = await db
      .from("teams")
      .select("id, name, seed, confirmed_at, created_at")
      .eq("tournament_id", body.tournamentId);
    if (tmErr) throw tmErr;
    const confirmed = confirmedSeedOrder(teamRows ?? []);
    const issue = scheduleTeamCountIssue(confirmed.length, tournamentRow.num_groups);
    if (issue) {
      return NextResponse.json({ error: issue }, { status: 400 });
    }
    teamIdsBySeed = confirmed.map((t) => t.id);
    tournamentRow.num_teams = confirmed.length;
  }

  const tierOptions = TierOptionsSchema.safeParse(tournamentRow.tier_options ?? []);
  if (!tierOptions.success) {
    return NextResponse.json(
      { error: "賽事設定的分級選項格式不正確，請到賽事設定檢查" },
      { status: 400 },
    );
  }
  let format;
  try {
    format = deriveFormat({
      numTeams: tournamentRow.num_teams,
      numGroups: tournamentRow.num_groups,
      groupRounds: tournamentRow.group_rounds,
      tierOptions: tierOptions.data,
    });
  } catch {
    return NextResponse.json(
      { error: `${tournamentRow.num_teams} 隊無法平均分成 ${tournamentRow.num_groups} 組，請到賽事設定修改` },
      { status: 400 },
    );
  }

  const { data: teams, error: tErr } = teamIdsBySeed
    ? { data: teamIdsBySeed.map((id) => ({ id })), error: null }
    : await db
        .from("teams")
        .select("id, seed")
        .eq("tournament_id", body.tournamentId)
        .order("seed", { ascending: true, nullsFirst: false });
  if (tErr) throw tErr;
  if (!teams || teams.length !== format.numTeams) {
    return NextResponse.json(
      {
        error: `賽事設定為 ${format.numTeams} 隊 (目前有 ${teams?.length ?? 0} 隊)。請先重新分隊,或到賽事設定改隊伍數。`,
      },
      { status: 400 },
    );
  }

  // Snake-draft seeds into groups (A B B A … / A B C D D C B A …): keeps
  // same-element sub-teams apart, and puts seeds 1–4 in A–D so the 4-group
  // crossover (A–D, B–C) is 1 v 4 and 2 v 3. See seedIntoGroups().
  const schedule = buildFullSchedule({
    teams: seedIntoGroups(teams.map((t) => t.id), format.numGroups),
    format,
    numCourts: body.numCourts,
    matchDurationMin: body.matchDurationMin,
    startsAt: new Date(body.startsAt),
  });

  // Nothing has started (checked above), so the whole schedule goes. Only
  // pending / canceled rows are deleted, so a match a phone started in the
  // moment since the check survives rather than losing its score.
  const { error: delErr } = await db
    .from("matches")
    .delete()
    .eq("tournament_id", body.tournamentId)
    .in("status", ["pending", "canceled"]);
  if (delErr) throw delErr;

  // Knockout referees are planned now as referee_from (D13) and resolved to
  // a team by autoFill, the same way as the teams.
  const rows = [...schedule.groupMatches, ...schedule.knockoutMatches].map((m) => ({
    tournament_id: body.tournamentId,
    stage: m.stage,
    group_label: m.groupLabel,
    tier: m.tier,
    round: m.round,
    slot: m.slot,
    court: m.court,
    scheduled_at: m.scheduledAt.toISOString(),
    team_a_id: m.teamAId,
    team_b_id: m.teamBId,
    team_a_from: m.teamAFrom,
    team_b_from: m.teamBFrom,
    referee_team_id: m.refereeTeamId,
    referee_from: m.refereeFrom,
    status: "pending",
  }));
  const { error: insErr } = await db.from("matches").insert(rows);
  if (insErr) throw insErr;

  // Also persist the chosen settings on the tournament
  const { error: tUpdErr } = await db
    .from("tournaments")
    .update({
      num_courts: body.numCourts,
      match_duration_min: body.matchDurationMin,
      ...(teamMode ? { num_teams: format.numTeams } : {}),
    })
    .eq("id", body.tournamentId);
  if (tUpdErr) throw tUpdErr;

  return NextResponse.json({ ok: true, matches: rows.length });
}
