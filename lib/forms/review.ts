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
  email_shared: "與已報名的人共用 email",
  wrong_form_for_mode: "表單類型與賽事不符",
  not_supported_yet: "功能尚未支援",
  processing_error: "處理時出錯",
  duplicate_team: "同一隊重複送出",
  email_in_other_team: "隊員已在別隊",
  team_size_out_of_range: "隊伍人數不符",
  missing_member_email: "隊員缺少 email",
  duplicate_email_in_roster: "名單內 email 重複",
  after_deadline: "截止後才送出",
  stuck: "處理中斷",
  reopened: "已復原",
};

/**
 * Reasons where 套用 (re-run, skipping that reason's check) can succeed.
 * For the rest the submission itself is the problem — re-running gives the
 * same answer — so the admin fixes it by hand and marks it done, or ignores
 * it.
 *   possible_duplicate → the admin has checked; they're different people
 *   email_shared → the admin has checked; it IS the registered person (a
 *     name change), so update the existing registration as usual
 *   processing_error / stuck → transient, or fixed since; just run it again
 *   not_supported_yet → becomes appliable once the feature ships
 *   duplicate_team → replace the existing team's roster with this one (D7)
 *   after_deadline → the admin takes a registration sent after closing
 *     (照樣加入). Recorded on the row (deadline_waived_at), so if the re-run
 *     then stops at another check, answering that one — or retrying an
 *     error — doesn't bring the deadline back. Only this decision is
 *     remembered: duplicate_team must be confirmed (preview + PIN) on every
 *     apply, and a remembered list of overruled reasons would let a retry of
 *     processing_error replace a roster without a PIN.
 *
 * Not here, on purpose:
 *   email_in_other_team → re-running gives the same answer; someone has to
 *     take the player off the other team first
 *   team_size_out_of_range → the team was already created; the admin edits
 *     the roster and marks it done (applying would create a second team)
 */
export const FORCEABLE_REASONS = new Set([
  "duplicate_team",
  "after_deadline",
  "possible_duplicate",
  "email_shared",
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
