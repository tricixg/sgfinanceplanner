"use client";

import { TabTax } from "@/components/tabs/TabTax";
import { useAppSession } from "@/contexts/AppSessionContext";

export function TaxRoute() {
  const user = useAppSession();
  return <TabTax enabled={Boolean(user?.id)} />;
}
