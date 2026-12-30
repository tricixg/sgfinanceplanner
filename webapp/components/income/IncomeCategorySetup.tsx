"use client";

import { useState } from "react";
import { EmptyState } from "@/components/ui/States";
import type { useIncomeCategories } from "@/hooks/useIncomeCategories";
import { errorMessage, notifyError } from "@/lib/ui/notify";

type Props = {
  /** Income category this page files its deposits under. */
  name: string;
  title: string;
  children: string;
  income: Pick<ReturnType<typeof useIncomeCategories>, "categories" | "save">;
};

/** First-use screen of a page that needs its own income category: one button adds it. */
export function IncomeCategorySetup({ name, title, children, income }: Props) {
  const [busy, setBusy] = useState(false);

  const add = async () => {
    setBusy(true);
    try {
      await income.save([
        ...income.categories.map(({ id, name: n, slug, sortOrder }) => ({ id, name: n, slug, sortOrder })),
        { name },
      ]);
    } catch (e) {
      notifyError(errorMessage(e, `Couldn't add the ${name} category.`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel on">
      <EmptyState
        title={title}
        action={
          <button type="button" className="btn sm" disabled={busy} onClick={() => void add()}>
            {busy ? "Adding…" : `Add ${name} category`}
          </button>
        }
      >
        {children}
      </EmptyState>
    </section>
  );
}
