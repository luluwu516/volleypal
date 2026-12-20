/**
 * Vocabulary for the admin review list (D21). Shared by the webhook, the
 * admin route and the UI, so a reason code means one thing everywhere.
 */

import type { FormType } from "@/lib/db/types";

export const FORM_TYPE_LABEL: Record<FormType, string> = {
  registration: "個人報名",
  team_registration: "隊伍報名",
  waiver: "Waiver",
};

/** What each review_reason means, in the admin's words. */
export const REVIEW_REASON_LABEL: Record<string, string> = {
  parse_error: "內容無法解析",
  unknown_form_type: "未知的表單類型",
  missing_name: "缺少姓名",
  possible_duplicate: "可能重複報名",
  wrong_form_for_mode: "表單類型與賽事不符",
  not_supported_yet: "功能尚未支援",
  processing_error: "處理時出錯",
  stuck: "處理中斷",
  reopened: "已復原",
};

/**
 * Reasons where 套用 (re-run with force) can succeed. For the rest the
 * submission itself is the problem — re-running gives the same answer — so
 * the admin fixes it by hand and marks it done, or ignores it.
 *   possible_duplicate → the admin has checked; they're different people
 *   processing_error / stuck → transient, or fixed since; just run it again
 *   not_supported_yet → becomes appliable once the feature ships
 */
export const FORCEABLE_REASONS = new Set([
  "possible_duplicate",
  "processing_error",
  "stuck",
  "not_supported_yet",
]);

/**
 * A row still at 'received' this long after arriving was stored but never
 * processed — the request died between the two steps.
 */
export const STUCK_AFTER_MS = 5 * 60 * 1000;

/** 'received' rows that arrived before this are stuck. */
export function stuckCutoff(now: Date = new Date()): string {
  return new Date(now.getTime() - STUCK_AFTER_MS).toISOString();
}

export type ReviewAction = "apply" | "ignore" | "resolve" | "reopen";
