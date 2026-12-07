/**
 * CPF balances are edited in one place, CPF Outlook (`/cpf`). Other pages link there with the
 * balance editor already open and say where to return to afterwards.
 */

/** Pages that can send the user to edit CPF balances and expect them back. */
export type CpfEditOrigin = "fire";

export const CPF_EDIT_RETURN: Record<CpfEditOrigin, { href: string; label: string }> = {
  fire: { href: "/fire?view=cpf", label: "FIRE Planner" },
};

/** Link to CPF Outlook with the balance editor open. */
export function cpfBalancesEditHref(from?: CpfEditOrigin): string {
  const params = new URLSearchParams({ edit: "balances" });
  if (from) params.set("from", from);
  return `/cpf?${params.toString()}`;
}

/** Reads `?edit=balances&from=…` from a query string; unknown origins are ignored. */
export function readCpfEditParams(search: string): { editBalances: boolean; from: CpfEditOrigin | null } {
  const params = new URLSearchParams(search);
  const from = params.get("from");
  return {
    editBalances: params.get("edit") === "balances",
    from: from != null && Object.hasOwn(CPF_EDIT_RETURN, from) ? (from as CpfEditOrigin) : null,
  };
}
