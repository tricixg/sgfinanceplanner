/**
 * Supabase writes report a refused write in `error` instead of throwing, so an
 * unchecked `await supabase.from(...).update(...)` fails silently (DATA-04).
 */
type WriteResult = { error: { message: string } | null };

/** Runs a write and throws its error, so a refused write never looks saved. */
export async function mustWrite(write: PromiseLike<WriteResult>): Promise<void> {
  const { error } = await write;
  if (error) throw new Error(error.message);
}

/**
 * Runs an undo step after another step already failed. A refused undo is
 * logged rather than thrown, so the caller still reports the first error.
 * Returns false when the undo was refused.
 */
export async function undoWrite(
  scope: string,
  write: PromiseLike<WriteResult>,
  context: Record<string, unknown> = {}
): Promise<boolean> {
  try {
    const { error } = await write;
    if (!error) return true;
    console.error(`[${scope}] undo step failed`, { ...context, error: error.message });
  } catch (e) {
    console.error(`[${scope}] undo step failed`, {
      ...context,
      error: e instanceof Error ? e.message : String(e),
    });
  }
  return false;
}
