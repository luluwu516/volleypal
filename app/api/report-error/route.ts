import { NextResponse } from "next/server";
import { z } from "zod";
import { sendAlert } from "@/lib/alert";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";

// Client-side error boundaries POST here. Anyone can, so two ceilings guard
// the Resend quota (the per-title dedup inside sendAlert is beaten by varying
// the title): per IP, and site-wide — 20 emails an hour is plenty for real
// crashes, and spread over many IPs a spammer still can't exhaust the daily
// quota and drown out real alerts.
const Body = z.object({
  title: z.string().min(1).max(200),
  detail: z.string().max(4000).optional(),
  source: z.string().min(1).max(80),
});

export async function POST(req: Request) {
  if (!(await tryRateLimit(`report-error:${clientIp(req)}`, 10, 60))) {
    return NextResponse.json({ ok: true, throttled: true });
  }
  try {
    const body = Body.parse(await req.json());
    if (!(await tryRateLimit("report-error:all", 20, 3600))) {
      return NextResponse.json({ ok: true, throttled: true });
    }
    await sendAlert({
      title: body.title,
      detail: body.detail,
      source: body.source,
    });
    return NextResponse.json({ ok: true });
  } catch {
    // Don't leak parse errors to the client — this endpoint is best-effort.
    return NextResponse.json({ ok: true, invalid: true }, { status: 200 });
  }
}
