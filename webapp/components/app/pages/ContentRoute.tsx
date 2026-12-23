"use client";

import { TabContent } from "@/components/tabs/TabContent";
import { useAppSession } from "@/contexts/AppSessionContext";

export function ContentRoute() {
  const user = useAppSession();
  return <TabContent enabled={Boolean(user?.id)} />;
}
