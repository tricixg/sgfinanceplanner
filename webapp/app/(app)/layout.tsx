"use client";

import { RequireAuth } from "@/components/RequireAuth";
import { AppShell } from "@/components/app/AppShell";
import { AppSessionProvider } from "@/contexts/AppSessionContext";
import { AppDataProvider } from "@/contexts/AppDataProvider";
import { HiddenPagesProvider } from "@/contexts/HiddenPagesContext";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      {(user) => (
        <AppSessionProvider user={user}>
          <AppDataProvider userId={user?.id}>
            <HiddenPagesProvider userId={user?.id}>
              <AppShell>{children}</AppShell>
            </HiddenPagesProvider>
          </AppDataProvider>
        </AppSessionProvider>
      )}
    </RequireAuth>
  );
}
