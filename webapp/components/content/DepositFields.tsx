import type { IncomeCategory } from "@/lib/income/types";
import type { UserSavingsAccount } from "@/lib/savings/types";

type Props = {
  accounts: UserSavingsAccount[];
  categories: IncomeCategory[];
  account: string;
  category: string;
  onAccount: (id: string) => void;
  onCategory: (id: string) => void;
};

/** Where a deposit goes. Shared by job payouts and commission. */
export function DepositFields({ accounts, categories, account, category, onAccount, onCategory }: Props) {
  return (
    <>
      <label className="oncall-field">
        <span className="oncall-lbl">Deposit to</span>
        <select value={account} onChange={(e) => onAccount(e.target.value)}>
          {accounts.length === 0 ? <option value="">No accounts yet. Add one on Cash Accounts</option> : null}
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="oncall-field">
        <span className="oncall-lbl">Income category</span>
        <select value={category} onChange={(e) => onCategory(e.target.value)}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
