import type { SessionOptions } from "iron-session";

export interface AdminSession {
  adminId: string;
  adminName: string;
  loggedInAt: number;
  // Referee-mode lock. When true, server blocks non-scoring admin writes and
  // client renders admin pages with controls disabled. Unlocked via PIN re-entry.
  locked?: boolean;
  // Optional pin-to-match — restricts scoring to a specific matchId when set.
  lockedMatchId?: string;
}

/** One match day. Enforced from loggedInAt, not just the cookie lifetime. */
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24;

/**
 * Whether a session logged in at `loggedInAt` has outlived its day.
 *
 * The cookie's maxAge alone isn't enough: iron-session keeps the sealed value
 * valid for its own ttl (14 days by default), and every save() — entering
 * referee mode, say — re-issues the cookie with a fresh maxAge. So a session
 * whose cookie keeps getting re-saved never expired. A session without a
 * login time can't be dated, so it counts as expired.
 */
export function sessionExpired(loggedInAt: number | undefined, now: number): boolean {
  return typeof loggedInAt !== "number" || now - loggedInAt > SESSION_MAX_AGE_SEC * 1000;
}

export const sessionOptions: SessionOptions = {
  cookieName: "volleypal_admin",
  password: process.env.SESSION_COOKIE_SECRET || "",
  // The sealed value stops unsealing after a day too, not only the cookie.
  ttl: SESSION_MAX_AGE_SEC,
  cookieOptions: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // One tournament day. Shorter TTL narrows the window if the device
    // gets left behind or picked up by someone after the event.
    maxAge: SESSION_MAX_AGE_SEC,
  },
};

export function assertSessionConfigured() {
  if (!process.env.SESSION_COOKIE_SECRET || process.env.SESSION_COOKIE_SECRET.length < 32) {
    throw new Error(
      "SESSION_COOKIE_SECRET is missing or too short (need 32+ chars). " +
        "Generate with `openssl rand -hex 32`.",
    );
  }
}
