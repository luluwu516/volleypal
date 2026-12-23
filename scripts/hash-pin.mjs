#!/usr/bin/env node
/**
 * Fallback for adding an admin from the SQL editor, for when nobody can log
 * in to do it from 管理員與 PIN (/admin/admins) — e.g. a fresh database with
 * no admins yet. Same rules as the app: 6–12 digits, unique (checking
 * uniqueness is on you here).
 *
 * Usage:
 *   node scripts/hash-pin.mjs 123456 Alice
 *   node scripts/hash-pin.mjs 654321 Bob
 *
 * Output is an INSERT statement you can paste into the Supabase SQL editor.
 * Do NOT commit real PINs anywhere — generate and paste once.
 */
import bcrypt from "bcryptjs";

const [, , pin, name] = process.argv;
if (!pin || !name) {
  console.error("Usage: node scripts/hash-pin.mjs <pin> <name>");
  process.exit(1);
}
if (!/^\d{6,12}$/.test(pin)) {
  console.error("PIN must be 6–12 digits");
  process.exit(1);
}

const hash = await bcrypt.hash(pin, 10);
console.log(
  `insert into admins (name, pin_hash) values ('${name.replace(/'/g, "''")}', '${hash}');`,
);
