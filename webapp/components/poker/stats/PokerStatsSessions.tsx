"use client";

import { useMemo, useState } from "react";
import { PokerImportMenu } from "@/components/poker/PokerImportMenu";
import { PokerSessionFilters } from "@/components/poker/PokerSessionFilters";
import {
  PokerSessionCards,
  type PokerSessionHandlers,
} from "@/components/poker/stats/PokerSessionCards";
import {
  derivePokerFilterCatalog,
  filterPokerSessions,
  type PokerSessionTypeFilter,
} from "@/lib/poker/filter-sessions";
import type { PokerStatsScope } from "@/lib/poker/dashboard";

export type PokerImportResult = {
  imported: number;
  warnings: { row: number; message: string }[];
  ledgerSynced?: boolean;
};

type Props = {
  scope: PokerStatsScope;
  sessionType: PokerSessionTypeFilter;
  location: string;
  onLocation: (location: string) => void;
  onImported: (result: PokerImportResult) => void;
  handlers: PokerSessionHandlers;
};

export function PokerStatsSessions({
  scope,
  sessionType,
  location,
  onLocation,
  onImported,
  handlers,
}: Props) {
  const [gameId, setGameId] = useState("");

  const { locations } = useMemo(
    () => derivePokerFilterCatalog(scope.anyLocation),
    [scope.anyLocation]
  );
  // Only stakes played at the chosen location.
  const { games } = useMemo(() => derivePokerFilterCatalog(scope.sessions), [scope.sessions]);
  // A stake that the page filters have ruled out stops applying instead of hiding everything.
  const activeGameId = games.some((g) => g.id === gameId) ? gameId : "";
  const sessions = useMemo(
    () => filterPokerSessions(scope.sessions, { sessionType: "all", gameId: activeGameId, location: "" }),
    [scope.sessions, activeGameId]
  );

  return (
    <>
      <div className="poker-sessions-bar">
        <PokerSessionFilters
          location={location}
          locations={locations}
          onLocation={onLocation}
          gameId={activeGameId}
          games={games}
          onGame={setGameId}
          stakesDisabled={sessionType === "tournament"}
          matchedCount={sessions.length}
        />
        <PokerImportMenu onImported={onImported} />
      </div>
      {sessions.length === 0 ? (
        <p className="note">No sessions match these filters.</p>
      ) : (
        <PokerSessionCards sessions={sessions} groupByYear {...handlers} />
      )}
    </>
  );
}
