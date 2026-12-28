## Client data and cross-page refresh

- **Session cache (`AppDataContext`):** profile, loans, budget, cards, holdings — load once per sign-in; persist via `save*` methods on the context. Use targeted reloads (`reloadLoans`, `reloadSnapshots`) instead of full `reload()` when only one domain changed.
- **Per-tab fetch:** expenses, recurring, transactions, travel, poker — fetch in the tab; refresh via `useDomainEvent` when related domains change.
- **Start-early requests:** a page whose own GETs don't depend on the core data can start them while it loads (`useEarlyFetches` in the route, `fetchJsonEarly` in the tab; see Now and Budget). [`lib/early-fetch.ts`](lib/early-fetch.ts) hands each response out once, within 10 s, and drops them all on any domain event, so it never serves figures from before a save. Don't turn it into a cache.
- **Charts:** use `ChartBox` or `LazyChart`, which load Chart.js after the page's first render. A value import from `chart.js` or `react-chartjs-2` (not `import type`) puts Chart.js back in the page's first load.
- **After every mutation:** call `dispatchDomainEvent(...)` from [`lib/events/domain-events.ts`](lib/events/domain-events.ts) with the affected domain(s). Subscribe with [`hooks/useDomainEvent.ts`](hooks/useDomainEvent.ts).
- **Route handlers:** export each HTTP handler as `export const GET = withRequestId(async function GET(...) { ... })` ([`lib/api/with-request-id.ts`](lib/api/with-request-id.ts)). It carries the request ID (set by the proxy) into `{ error, requestId }` bodies, the `x-request-id` header and `[scope]` log lines; a test fails the build for an unwrapped handler. Errors the user may report should go through `apiError()`.
- **Failed loads and saves:** `fetchJson` times out after 15 s and throws a readable `FetchError` (offline, timeout, network). Never leave a failure silent: saves call `notifyError` / `notifySaveFailed` ([`lib/ui/notify.ts`](lib/ui/notify.ts)) and keep the form open; loads show `ErrorState` / `LoadErrorCallout` with Retry, and the app-data domains are covered by `DomainLoadErrorBanners`. Set a busy flag in `try` and clear it in `finally`.
- **Logging:** prefer `console.info` / `console.error` with a `[Component]` or `[api/feature]` prefix; avoid noisy `console.log` in production UI paths.
- **Large tabs:** credit card UI lives under [`components/credit-cards/`](components/credit-cards/); `TabCards.tsx` composes those pieces only.
- **Page errors:** [`PageErrorBoundary`](components/app/PageErrorBoundary.tsx) wraps main content in `AppShell`; [`app/(app)/error.tsx`](app/(app)/error.tsx) handles segment failures. Prefer extending `PageErrorFallback` for shared copy/actions.
- **Row limits:** PostgREST silently truncates any response at 1,000 rows. Any query that feeds a sum, analytic or index must page with [`fetchAllRows`](lib/supabase/fetch-all.ts) (deterministic `order` by date then `id`), not a bare `.select()`.
- **Telegram bot:** webhook [`app/api/telegram/webhook/route.ts`](app/api/telegram/webhook/route.ts); logic in [`lib/telegram/`](lib/telegram/); link UI on Me tab. Uses service role + `telegram_links` user mapping.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
