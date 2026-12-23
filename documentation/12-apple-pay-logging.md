# 12 — Apple Pay logging

In-store tap → iPhone Wallet automation → Shortcuts → Edge Function `log-expense` → `expenses` (+ card ledger row) → Expenses tab.

Code: [`webapp/supabase/functions/log-expense/`](../webapp/supabase/functions/log-expense/). Migrations: `088`, `089`.

## What a tap becomes

- An expense with `entry_source = 'apple_pay'`, merchant as the note, and the time of the request in Singapore time.
- Category: copied from your newest categorised expense whose note is the same merchant (any source, ignoring case). New merchants are left blank and show under Uncategorized; set the category in Transactions and later taps reuse it. Changing the note breaks the match.
- If the Wallet card name matches exactly one of your credit cards, it is linked to that card and gets a card ledger row, like a manual expense. Otherwise the Wallet card name is added to the note.
- Only SGD amounts are accepted. A foreign-currency amount returns 400 and is not saved.

## Connecting a user

1. Me → **Connect Apple Pay** creates a random key and shows it once. Only its SHA-256 hash is stored, in `apple_pay_keys` (089), one key per user. Replacing or disconnecting stops the old key at once.
2. In the shortcut's Get Contents of URL action:
   - URL: `https://<project-ref>.supabase.co/functions/v1/log-expense`, method `POST`
   - Header: `x-ingest-key` = the key
   - Request body (JSON), all Text: `amount`, `merchant`, `card`, `name` from Shortcut Input
3. In Shortcuts → Automation, add a Wallet (Transaction) automation that runs the shortcut immediately. iOS can't share automations, so each person does this step.

To share the shortcut, add an import question for the header value, remove your own key, copy its iCloud link and set `APPLE_PAY_SHORTCUT_URL` on Vercel. The Me page then links to it.

## Deploy

Run migrations 088 and 089, then:

```bash
supabase functions deploy log-expense --no-verify-jwt --workdir webapp
```

No function secrets are needed. JWT verification is off because the function checks the key itself.

## Limits

- Online payments and refunds are not captured. A failed request is not retried.
- Logging the same purchase by hand or by Telegram as well counts it twice.
