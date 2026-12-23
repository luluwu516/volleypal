import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { listMatchSets } from "@/lib/db/repository";
import { errorText } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

// Polled every few seconds by each phone on /live. Public and the same for
// everyone, so the CDN may serve one copy for 3 s (errors are not cached).
// Only what the scoreboard shows: the tournament row also holds the response
// sheet ids and tie_orders, which RLS hides from the public on purpose, so
// it is never sent whole; teams are only those in the matches sent (an
// unconfirmed team-mode entry is not public either).
export async function GET() {
  try {
    const db = supabaseAdmin();
    const { data: tournament, error: tErr } = await db
      .from("tournaments")
      .select("id, num_courts, group_stage_time_limit_min")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (tErr) throw tErr;
    if (!tournament) {
      return NextResponse.json(
        { tournament: null, matches: [], teams: [], sets: [] },
        { headers: { "Cache-Control": "public, s-maxage=3" } },
      );
    }
    const [teams, matches] = await Promise.all([
      db.from("teams").select("id, name").eq("tournament_id", tournament.id),
      db
        .from("matches")
        .select("*")
        .eq("tournament_id", tournament.id)
        .in("status", ["live", "pending"])
        .order("scheduled_at", { ascending: true, nullsFirst: false }),
    ]);
    if (teams.error) throw teams.error;
    if (matches.error) throw matches.error;
    const sets = await listMatchSets((matches.data ?? []).map((m) => m.id as string));
    const shown = new Set(
      (matches.data ?? []).flatMap((m) => [m.team_a_id, m.team_b_id, m.referee_team_id]),
    );
    return NextResponse.json(
      {
        tournament: {
          num_courts: tournament.num_courts,
          group_stage_time_limit_min: tournament.group_stage_time_limit_min,
        },
        teams: (teams.data ?? []).filter((t) => shown.has(t.id)),
        matches: matches.data ?? [],
        sets,
      },
      { headers: { "Cache-Control": "public, s-maxage=3" } },
    );
  } catch (e) {
    return NextResponse.json({ error: errorText(e) }, { status: 500 });
  }
}
