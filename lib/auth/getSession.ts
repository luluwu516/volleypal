import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getIronSession } from "iron-session";
import { sessionOptions, type AdminSession } from "./session";
import { supabaseAdmin } from "../supabase/server";

/**
 * Is this admin still allowed in? One primary-key read; memoised per
 * request so a page and its layout don't both pay for it.
 *
 * Fails open on a database error, like the rate limiter: during an outage no
 * write can succeed anyway, and failing closed would log every admin out of
 * match day at the moment they most need to see what's going on.
 */
const adminIsActive = cache(async (adminId: string): Promise<boolean> => {
  const { data, error } = await supabaseAdmin()
    .from("admins")
    .select("disabled_at")
    .eq("id", adminId)
    .maybeSingle();
  if (error) {
    console.error("admin status check failed; allowing", error);
    return true;
  }
  return data !== null && data.disabled_at === null;
});

/**
 * The admin session from the cookie, with `adminId` cleared if that admin
 * has since been disabled or deleted (D18).
 *
 * v1 trusted the cookie alone, so a removed admin kept working until it
 * expired (24h). Every route and page reads the session through here and
 * already treats a missing `adminId` as logged out, so checking here makes
 * disabling take effect on the very next request everywhere.
 *
 * The cookie itself isn't destroyed — Server Components can't write cookies.
 * It's harmless: it no longer authenticates, and the next login replaces it.
 */
export async function getAdminSession() {
  const store = await cookies();
  const sess = await getIronSession<AdminSession>(store, sessionOptions);
  if (sess.adminId && !(await adminIsActive(sess.adminId))) {
    const s = sess as Partial<AdminSession>;
    delete s.adminId;
    delete s.adminName;
    delete s.locked;
    delete s.lockedMatchId;
  }
  return sess;
}

/**
 * For admin pages. proxy.ts only checks that a cookie exists (it can't
 * decrypt it on the edge), so without this a disabled admin's cookie would
 * still render pages full of registrations.
 */
export async function requireAdminPage() {
  const sess = await getAdminSession();
  if (!sess.adminId) redirect("/admin/login");
  return sess as typeof sess & AdminSession;
}

export async function requireAdminSession(): Promise<AdminSession> {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    throw new Response("Unauthorized", { status: 401 });
  }
  return sess as AdminSession;
}

// Write endpoints that should be disabled in referee mode (everything except scoring).
export async function requireUnlockedAdmin(): Promise<AdminSession> {
  const sess = await requireAdminSession();
  if (sess.locked) {
    throw new Response("Locked", { status: 403 });
  }
  return sess;
}

// Scoring endpoints — allowed when locked, but if locked-to-match is set,
// the request's matchId must match.
export async function requireMatchScoringSession(
  matchId: string,
): Promise<AdminSession> {
  const sess = await requireAdminSession();
  if (sess.locked && sess.lockedMatchId && sess.lockedMatchId !== matchId) {
    throw new Response("Locked to another match", { status: 403 });
  }
  return sess;
}
