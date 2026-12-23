/**
 * POST from the iPhone Wallet automation: { amount, merchant, card, name }.
 * Setup: documentation/12-apple-pay-logging.md.
 *
 * Deployed with verify_jwt off; the x-ingest-key header is the only auth. Its
 * hash in apple_pay_keys (089) says whose expense the tap becomes.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildExpenseRpcArgs, hashIngestKey, merchantOf, merchantPattern } from "./tap.ts";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

Deno.serve(async (req) => {
  const key = req.headers.get("x-ingest-key")?.trim();
  if (req.method !== "POST" || !key) return new Response("Unauthorized", { status: 401 });

  // Stamps last_used_at and returns the owner in one query; no row means an unknown key.
  const { data: owner, error: keyError } = await db
    .from("apple_pay_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("key_hash", await hashIngestKey(key))
    .select("user_id")
    .maybeSingle();
  if (keyError) {
    console.error("[log-expense] key lookup", keyError.message);
    return new Response("Could not check key", { status: 500 });
  }
  if (!owner) return new Response("Unauthorized", { status: 401 });
  const userId: string = owner.user_id;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return new Response("Bad JSON", { status: 400 });

  const [accounts, past] = await Promise.all([
    db
      .from("financial_accounts")
      .select("id, name")
      .eq("user_id", userId)
      .eq("account_type", "credit_card"),
    db
      .from("expenses")
      .select("note, category, budget_line_id")
      .eq("user_id", userId)
      .is("auto_category", null)
      .neq("category", "")
      .ilike("note", merchantPattern(merchantOf(body)))
      .order("spent_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  // A failed lookup shouldn't lose the tap: save it without a card or category.
  if (accounts.error) console.error("[log-expense] accounts", accounts.error.message);
  if (past.error) console.error("[log-expense] past", past.error.message);

  const args = buildExpenseRpcArgs(body, userId, accounts.data ?? [], past.data ?? [], new Date());
  if (!args) return new Response("Bad amount (SGD only)", { status: 400 });

  const { error } = await db.rpc("expense_create_with_ledger", args);
  if (error) {
    console.error("[log-expense] save", error.message);
    return new Response("Could not save", { status: 500 });
  }
  return new Response("Saved", { status: 201 });
});
