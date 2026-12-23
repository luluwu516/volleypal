import bcrypt from "bcryptjs";
import { supabaseAdmin } from "../supabase/server";

export { newPinProblem } from "./pinRules";

export interface AdminRecord {
  id: string;
  name: string;
}

/**
 * Login takes a PIN and nothing else, so the PIN *is* the identity: this
 * compares it against every active admin's hash and the match is who's
 * logging in. Disabled admins (D18) can't match.
 *
 * Constant-ish time: checks every admin regardless.
 */
export async function findAdminByPin(pin: string): Promise<AdminRecord | null> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("admins")
    .select("id, name, pin_hash")
    .is("disabled_at", null);
  if (error) throw error;
  let match: AdminRecord | null = null;
  for (const row of data ?? []) {
    const ok = await bcrypt.compare(pin, row.pin_hash);
    if (ok && !match) {
      match = { id: row.id, name: row.name };
    }
  }
  return match;
}

export async function hashPin(pin: string): Promise<string> {
  return bcrypt.hash(pin, 10);
}

/**
 * Whether another admin already uses this PIN. Two admins sharing a PIN
 * would make login ambiguous (first match wins), so it's refused — without
 * saying whose it is. Disabled admins are included: their PIN still names
 * them in the table, and it's no loss to avoid it.
 */
export async function pinInUse(pin: string, exceptAdminId?: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from("admins").select("id, pin_hash");
  if (error) throw error;
  let used = false;
  for (const row of data ?? []) {
    if (row.id === exceptAdminId) continue;
    if (await bcrypt.compare(pin, row.pin_hash)) used = true;
  }
  return used;
}

/** Does this PIN belong to this (active) admin? For re-confirming an action. */
export async function verifyAdminPin(adminId: string, pin: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from("admins")
    .select("pin_hash")
    .eq("id", adminId)
    .is("disabled_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  return bcrypt.compare(pin, data.pin_hash);
}
