import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import {
  getCurrentTournament,
  listTeams,
  countActiveRegistrations,
} from "@/lib/db/repository";
import { Hero } from "@/components/Hero";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  ExternalLink,
  FileText,
  ClipboardList,
  Bus,
  ShoppingBag,
  UtensilsCrossed,
  CupSoda,
  Utensils,
  ShieldCheck,
  Users,
} from "lucide-react";
import { NavigateButton } from "@/components/NavigateButton";
import { EmptyState } from "@/components/EmptyState";
import { VenueOptionList } from "@/components/VenueOptionList";
import { RosterCountdown } from "@/components/RosterCountdown";
import { getLogoSrc } from "@/lib/db/repository";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export const revalidate = 30;

export default async function HomePage() {
  const tournament = await safe(getCurrentTournament, null);
  const teamMode = tournament?.registration_mode === "team";
  // Team mode: a team exists as soon as its form arrives, but only confirmed
  // teams are ever shown (/teams), so only they count here.
  const teamCount = tournament
    ? await safe(
        async () =>
          (await listTeams(tournament.id)).filter((t) => !teamMode || t.confirmed_at)
            .length,
        0,
      )
    : 0;
  const logoSrc = tournament ? await safe(() => getLogoSrc(tournament.id), null) : null;

  // Roster-full notice on the registration link. The cap is only enforced at
  // the admin-confirm step — the Google Form itself never closes — so a full
  // roster means "you'll land on the waitlist", not "don't bother". Falls
  // back to not-full on a count error so we never wrongly discourage a
  // signup. Individual mode only: team mode has no player cap (confirming a
  // team makes all its members active, past any max_active_participants).
  const activeCount =
    tournament && !teamMode
      ? await safe(() => countActiveRegistrations(tournament.id), 0)
      : 0;
  const rosterFull = Boolean(
    tournament && !teamMode && activeCount >= tournament.max_active_participants,
  );

  // Roster gate: derive one of four states for the accordion body so the
  // page still fully SSRs. Countdown ticker (client component) only mounts
  // when we're inside the last 24h window.
  const now = new Date();
  const publishAt = tournament?.teams_public_at
    ? new Date(tournament.teams_public_at)
    : null;
  const msUntilPublish = publishAt ? publishAt.getTime() - now.getTime() : null;
  const rosterState: "no-teams" | "no-time" | "waiting" | "live" = !tournament
    ? "no-teams"
    : teamCount === 0
      ? "no-teams"
      : !publishAt
        ? "no-time"
        : msUntilPublish !== null && msUntilPublish <= 0
          ? "live"
          : "waiting";

  return (
    <div className="flex flex-col gap-4">
      <Hero title={tournament?.name ?? "VolleyPal"} logoSrc={logoSrc} />

      {/* Before the first tournament row exists. Players can land here, so
          no setup instructions: the SQL lives in the go-live notes. */}
      {!tournament && (
        <EmptyState
          glyph="🏐"
          title="賽事資料準備中"
          body="主辦方還在設定今年的賽事，請稍後再回來看看。"
        />
      )}

      {tournament && (
        <>
          <section>
            <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
              比賽詳情
            </h2>
            <Accordion type="single" collapsible className="rounded-lg border">
              <AccordionItem value="rules">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <FileText className="size-4 text-brand-strong" />
                    競賽規章
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4 text-sm text-muted-foreground">
                  {tournament.rules_doc_url ? (
                    <a
                      href={tournament.rules_doc_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-purple-300 hover:text-purple-200 underline"
                    >
                      開啟 Google 文件
                      <ExternalLink className="size-3.5" />
                    </a>
                  ) : (
                    "尚未提供"
                  )}
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="registration">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <ClipboardList className="size-4 text-brand-strong" />
                    報名連結
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4 text-sm text-muted-foreground flex flex-col gap-2">
                  {rosterFull && (
                    <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                      ⚠ 正取名額已滿
                      <span className="block mt-1 text-amber-100/80">
                        現在報名將列入候補,如有人退報會依報名順序遞補。
                      </span>
                    </p>
                  )}
                  {tournament.registration_form_url ? (
                    <a
                      href={tournament.registration_form_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-purple-300 hover:text-purple-200 underline"
                    >
                      前往報名表單
                      <ExternalLink className="size-3.5" />
                    </a>
                  ) : (
                    "尚未開放報名"
                  )}
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="roster">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <Users className="size-4 text-brand-strong" />
                    隊伍名單
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4 text-sm text-muted-foreground flex flex-col gap-2">
                  {rosterState === "no-teams" && (
                    <p>
                      {teamMode
                        ? "還沒有確認的隊伍,請等待主辦公布時間。"
                        : "尚未分隊,請等待主辦公布時間。"}
                    </p>
                  )}
                  {rosterState === "no-time" && (
                    <p>
                      {teamMode
                        ? "名單尚未公開,公開時間尚未安排。"
                        : "已分隊完成,公開時間尚未安排。"}
                    </p>
                  )}
                  {rosterState === "waiting" && publishAt && (
                    <>
                      <p>
                        預計公開:
                        <span className="ml-1 text-foreground font-medium">
                          {/* Abbreviation from the app's time zone (PST, PDT…). */}
                          {formatInTimeZone(publishAt, TZ, "MM/dd HH:mm (zzz)")}
                        </span>
                      </p>
                      {msUntilPublish !== null &&
                        msUntilPublish <= 24 * 60 * 60 * 1000 && (
                          <div className="flex items-center gap-2">
                            <span className="text-xs">剩餘</span>
                            <RosterCountdown
                              publishIso={tournament.teams_public_at!}
                            />
                          </div>
                        )}
                    </>
                  )}
                  {rosterState === "live" && (
                    <Link
                      href="/teams"
                      className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 underline"
                    >
                      查看隊伍名單
                      <ExternalLink className="size-3.5" />
                    </Link>
                  )}
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </section>

          <section>
            <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
              場館資訊
            </h2>
            <Accordion type="single" collapsible className="rounded-lg border">
              <AccordionItem value="transport">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <Bus className="size-4 text-purple-400" />
                    場館交通
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4 flex flex-col gap-3">
                  {tournament.venue_transport ? (
                    <p className="text-sm text-muted-foreground whitespace-pre-line">
                      {tournament.venue_transport}
                    </p>
                  ) : !tournament.venue_address ? (
                    <p className="text-sm text-muted-foreground">尚未提供</p>
                  ) : null}
                  {tournament.venue_address ? (
                    <NavigateButton address={tournament.venue_address} />
                  ) : null}
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="waiver">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="size-4 text-brand-strong" />
                    場館 Waiver
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4 text-sm text-muted-foreground">
                  {tournament.waiver_url ? (
                    <a
                      href={tournament.waiver_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-brand-soft hover:text-foreground underline"
                    >
                      簽署場館 Waiver
                      <ExternalLink className="size-3.5" />
                    </a>
                  ) : (
                    "尚未提供"
                  )}
                </AccordionContent>
              </AccordionItem>
              {tournament.venue_nearby && (
                <AccordionItem value="nearby">
                  <AccordionTrigger className="px-4">
                    <span className="flex items-center gap-2">
                      <ShoppingBag className="size-4 text-purple-400" />
                      其他補給
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="px-4 text-sm text-muted-foreground whitespace-pre-line">
                    {tournament.venue_nearby}
                  </AccordionContent>
                </AccordionItem>
              )}
            </Accordion>
          </section>

          <section>
            <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
              食物選擇
            </h2>
            <Accordion type="single" collapsible className="rounded-lg border">
              <AccordionItem value="dinner">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <Utensils className="size-4 text-brand-strong" />
                    晚餐餐廳
                    {tournament.dinner_venue_name && (
                      <span className="text-xs text-muted-foreground">
                        · {tournament.dinner_venue_name}
                      </span>
                    )}
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4 flex flex-col gap-3">
                  {tournament.dinner_venue_name ? (
                    <>
                      <p className="text-sm">
                        賽後集合：
                        <span className="font-semibold">
                          {tournament.dinner_venue_name}
                        </span>
                      </p>
                      {tournament.dinner_venue_address && (
                        <NavigateButton
                          address={tournament.dinner_venue_address}
                        />
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">尚未公布</p>
                  )}
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="lunch">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <UtensilsCrossed className="size-4 text-purple-400" />
                    午餐選擇
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4">
                  <VenueOptionList raw={tournament.venue_lunch_options} />
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="drink">
                <AccordionTrigger className="px-4">
                  <span className="flex items-center gap-2">
                    <CupSoda className="size-4 text-purple-400" />
                    飲料選擇
                  </span>
                </AccordionTrigger>
                <AccordionContent className="px-4">
                  <VenueOptionList raw={tournament.venue_drink_options} />
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </section>
        </>
      )}
    </div>
  );
}
