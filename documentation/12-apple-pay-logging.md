# 12 — Apple Pay logging

In-store tap → iPhone Wallet automation → Shortcuts → Edge Function `log-expense` → `expenses` (+ card ledger row) → Expenses tab.

Code: [`webapp/supabase/functions/log-expense/`](../webapp/supabase/functions/log-expense/). Migrations: `088`, `089`, `090`.

## What a tap becomes

- An expense with `entry_source = 'apple_pay'`, merchant as the note, and the time of the request in Singapore time.
- Category: copied from your newest categorised expense whose note is the same merchant (any source, ignoring case). New merchants are left blank and show under Uncategorized; set the category in Transactions and later taps reuse it. Changing the note breaks the match.
- Account: the one last used for the same Wallet card (so a correction sticks), otherwise the one credit card whose name matches. It gets the same ledger entry as a manual expense. With no match, or if the account can't cover it, the tap is saved without an account. The Wallet name is kept in `expenses.wallet_card`.
- Payment type: counts as Contactless for [reward caps](./07-credit-cards-and-statements.md#reward-caps-migration-091) unless you change it in Transactions. A tap saved without a card counts toward no cap until you pick the card.
- The same amount, merchant and Wallet card again within 30 seconds counts as one tap sent twice and is saved once. If the Telegram bot is linked, it says so. Add a real second purchase by hand.
- Only SGD amounts are accepted. A foreign-currency amount returns 400 and is not saved.

## Confirming in Telegram

Users who linked the [Telegram bot](./09-telegram-bot-setup.md) get a message for each tap with the amount, merchant, card, category and time:

- **Correct**: confirms, or asks for a category first if there isn't one.
- **Change card**: lists cards, then cash accounts. The ledger entry moves with it in one transaction (`expense_change_account_with_ledger`, 090).
- **Change category**: the same budget categories as Log expense.

The expense is saved before the message is sent, so ignoring the message or a Telegram failure loses nothing. The Edge Function sends the message; the web app's bot webhook handles the buttons ([`lib/telegram/apple-pay.ts`](../webapp/lib/telegram/apple-pay.ts)). Both build it from [`message.ts`](../webapp/supabase/functions/log-expense/message.ts). The amount and merchant can't be changed from Telegram.

## Connecting a user

1. Me → **Connect Apple Pay** creates a random key and shows it once. Only its SHA-256 hash is stored, in `apple_pay_keys` (089), one key per user. Replacing or disconnecting stops the old key at once.
2. In the shortcut's Get Contents of URL action:
   - URL: `https://<project-ref>.supabase.co/functions/v1/log-expense`, method `POST`
   - Header: `x-ingest-key` = the key
   - Request body (JSON), all Text: `amount`, `merchant`, `card`, `name` from Shortcut Input
3. In Shortcuts → Automation, add a Wallet (Transaction) automation that runs the shortcut immediately. iOS can't share automations, so each person does this step.

To share the shortcut, add an import question for the header value, remove your own key, copy its iCloud link and set `APPLE_PAY_SHORTCUT_URL` on Vercel. The Me page then links to it.

## Deploy

Run migrations 088 to 090, then:

```bash
supabase functions deploy log-expense --no-verify-jwt --workdir webapp
```

For Telegram messages, set the Edge Function secret `TELEGRAM_BOT_TOKEN` to the same token as on Vercel. Without it, taps are saved but no message is sent. Deploy the web app before setting it, or the buttons won't respond.

JWT verification is off because the function checks the key itself.

## Limits

- Online payments and refunds are not captured. A failed request is not retried.
- Logging the same purchase by hand or by Telegram as well counts it twice.
