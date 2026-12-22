import { NextResponse } from "next/server";
import { requireUnlockedAdmin } from "./getSession";
import type { AdminSession } from "./session";

/**
 * requireUnlockedAdmin() for a route handler: the session, or the 401 / 403
 * response to return. (It throws a Response, which route handlers don't turn
 * into a reply on their own.)
 */
export async function unlockedAdminOr(): Promise<{ sess: AdminSession } | { response: Response }> {
  try {
    return { sess: await requireUnlockedAdmin() };
  } catch (e) {
    if (e instanceof Response) return { response: e };
    throw e;
  }
}

/** A thrown value's message, including Supabase's PostgrestError (not an Error). */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e && "message" in e) return String((e as { message: unknown }).message);
  return "error";
}

export const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
