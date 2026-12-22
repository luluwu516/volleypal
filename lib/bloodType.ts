import type { BloodType } from "./db/types";

export const BLOOD_TYPES: readonly BloodType[] = ["A", "B", "O", "AB"];

/**
 * A blood-type answer from the registration form (D23), or null for "don't
 * know" and anything unrecognised. Players type it every way: 「A型」「a」
 * 「AB 型」「type O」, full-width 「Ｏ型」. NFKC folds full-width letters; the
 * words around the type are dropped and what's left must be exactly a type —
 * stripping to the letters A/B/O instead would read 「unknown」 as O.
 */
export function normalizeBloodType(raw: string | null | undefined): BloodType | null {
  if (!raw) return null;
  const core = raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/BLOOD|TYPE|血型|型|[\s:：.()（）-]/g, "");
  return (BLOOD_TYPES as readonly string[]).includes(core) ? (core as BloodType) : null;
}
