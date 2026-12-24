import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/jobs/cron-auth";
import { withRequestId } from "@/lib/api/with-request-id";
import { alertForServerError } from "@/lib/observability/alerts";
import { serverErrorFields } from "@/lib/observability/server-error";

/**
 * POST /api/ops/alert-test — raises a deliberate, harmless server error so the owner
 * can check that alerts arrive (OPS-01). Needs `Authorization: Bearer $CRON_SECRET`.
 * Writes the usual `server_error` log line and answers with what happened to the alert:
 * "sent", "not_configured", "throttled" (same test within 10 minutes) or "failed".
 * Touches no data.
 */
export const POST = withRequestId(async function POST(req: Request) {
  const auth = verifyCronSecret(req);
  if (auth === "unconfigured") {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (auth !== "ok") {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const f = serverErrorFields({
    scope: "ops/alert-test",
    message: "Test alert: this deliberate error checks that alerts reach you",
    method: "POST",
    path: "/api/ops/alert-test",
  });
  console.error(JSON.stringify(f));
  const alert =
    (await alertForServerError({
      scope: f.scope!,
      message: f.message!,
      method: f.method,
      path: f.path,
      requestId: f.requestId,
      env: f.env,
    })) ?? "not_configured";
  return NextResponse.json({ ok: true, alert }, { headers: { "Cache-Control": "no-store" } });
});
