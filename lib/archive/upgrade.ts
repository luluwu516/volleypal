/**
 * Brings a backup of any past format_version up to the current one (D5),
 * one step at a time: v1 → v2 → v3 … Each format change adds one pure
 * function to UPGRADES and leaves the older steps alone, so a 2026 file still
 * opens in 2030 by running through every step since.
 *
 * A file without format_version is v1 (2026, before the field existed).
 */

import { FORMAT_VERSION } from "../backup";
import { v1ToV2 } from "./v1";

export const CURRENT_FORMAT_VERSION = FORMAT_VERSION;

type Backup = Record<string, unknown>;

/** UPGRADES[n] turns a version-n backup into version n + 1. */
export const UPGRADES: Record<number, (b: Backup) => Backup> = {
  1: v1ToV2,
};

export type UpgradeResult =
  | { ok: true; backup: Backup; fromVersion: number }
  | { ok: false; error: string };

export function upgradeBackup(raw: Backup): UpgradeResult {
  const v = raw.format_version === undefined ? 1 : raw.format_version;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
    return { ok: false, error: `備份的格式版本「${String(v)}」不正確，這個檔案可能被改過或不是 VolleyPal 的備份。` };
  }
  if (v > CURRENT_FORMAT_VERSION) {
    return {
      ok: false,
      error: `這是格式版本 ${v} 的備份，比這個網站認得的版本 ${CURRENT_FORMAT_VERSION} 新。請先更新網站再打開。`,
    };
  }
  let backup = raw;
  for (let n = v; n < CURRENT_FORMAT_VERSION; n++) {
    const step = UPGRADES[n];
    if (!step) return { ok: false, error: `缺少格式版本 ${n} → ${n + 1} 的轉換。` };
    backup = step(backup);
  }
  return { ok: true, backup, fromVersion: v };
}
