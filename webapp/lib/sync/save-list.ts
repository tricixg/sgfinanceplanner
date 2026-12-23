import type { SupabaseClient } from "@supabase/supabase-js";
import { SaveError, cleanIdList, isPersistedId } from "@/lib/sync/save-error";

export const STALE_LIST_MESSAGE = "An item in this list no longer exists. Reload and try again.";

/**
 * Checks for a whole-list save, done before anything is written:
 * - every item with a database id must still exist (409 for a stale list, instead of
 *   re-creating a row that was deleted elsewhere);
 * - returns the ids to delete: only rows listed in `deletedIds`, never one still in the list.
 */
export async function checkListSave(
  supabase: SupabaseClient,
  opts: { table: string; userId: string; items: readonly { id?: string }[]; deletedIds: unknown }
): Promise<string[]> {
  const { data, error } = await supabase.from(opts.table).select("id").eq("user_id", opts.userId);
  if (error) throw new Error(error.message);
  const existing = new Set((data ?? []).map((r) => String(r.id)));
  const incoming = new Set(opts.items.map((x) => x.id).filter(isPersistedId));
  if ([...incoming].some((id) => !existing.has(id))) throw new SaveError(STALE_LIST_MESSAGE, 409);
  return cleanIdList(opts.deletedIds).filter((id) => existing.has(id) && !incoming.has(id));
}

/** Refuse (409, `message`) when any of the rows about to be deleted still has history. */
export async function assertNoHistory(
  supabase: SupabaseClient,
  opts: { table: string; column: string; ids: string[]; message: string }
): Promise<void> {
  if (!opts.ids.length) return;
  const { data, error } = await supabase
    .from(opts.table)
    .select(opts.column)
    .in(opts.column, opts.ids)
    .limit(1);
  if (error) throw new Error(error.message);
  if (data?.length) throw new SaveError(opts.message, 409);
}

/**
 * Save an edited list. Items with a database id are updated, the rest are inserted, and rows are
 * deleted only when their id is in `deletedIds`. Being absent from `items` NEVER deletes a row:
 * the list may come from a failed load, or a tab opened before the row was added.
 */
export async function saveList<T extends { id?: string }>(
  supabase: SupabaseClient,
  opts: {
    table: string;
    userId: string;
    items: readonly T[];
    deletedIds: unknown;
    toRow: (item: T, index: number) => Record<string, unknown>;
    /** Runs before any write; throw to refuse the deletes. */
    beforeDelete?: (ids: string[]) => Promise<void>;
    onInserted?: (id: string, item: T) => Promise<void>;
  }
): Promise<void> {
  const { table, userId, items } = opts;
  const toDelete = await checkListSave(supabase, opts);
  await opts.beforeDelete?.(toDelete);

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const row = opts.toRow(item, i);
    if (isPersistedId(item.id)) {
      const { data, error } = await supabase
        .from(table)
        .update(row)
        .eq("id", item.id)
        .eq("user_id", userId)
        .select("id");
      if (error) throw new Error(error.message);
      if (!data?.length) throw new SaveError(STALE_LIST_MESSAGE, 409);
    } else {
      const { data, error } = await supabase
        .from(table)
        .insert({ ...row, user_id: userId })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      await opts.onInserted?.(String(data.id), item);
    }
  }

  if (toDelete.length) {
    const { error } = await supabase.from(table).delete().in("id", toDelete).eq("user_id", userId);
    if (error) throw new Error(error.message);
  }
}
