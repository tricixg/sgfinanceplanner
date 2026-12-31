"use client";

import type { PokerGame } from "@/lib/poker/types";
import { formatGameStakes } from "@/lib/poker/types";
import { formatSessionCount } from "@/components/poker/stats/format";

type Props = {
  location: string;
  locations: string[];
  onLocation: (location: string) => void;
  gameId: string;
  games: PokerGame[];
  onGame: (gameId: string) => void;
  stakesDisabled: boolean;
  matchedCount: number;
};

export function PokerSessionFilters({
  location,
  locations,
  onLocation,
  gameId,
  games,
  onGame,
  stakesDisabled,
  matchedCount,
}: Props) {
  // Keep a location picked under other filters visible, so it can be cleared here.
  const options = !location || locations.includes(location) ? locations : [location, ...locations];

  return (
    <div className="poker-session-filters">
      <label className="poker-field">
        <span>Location</span>
        <select
          className="poker-select"
          value={location}
          onChange={(e) => onLocation(e.target.value)}
        >
          <option value="">All locations</option>
          {options.map((loc) => (
            <option key={loc} value={loc}>
              {loc}
            </option>
          ))}
        </select>
      </label>
      <label className="poker-field">
        <span>Stakes</span>
        <select
          className="poker-select"
          value={gameId}
          disabled={stakesDisabled}
          onChange={(e) => onGame(e.target.value)}
        >
          <option value="">All stakes</option>
          {games.map((g) => (
            <option key={g.id} value={g.id}>
              {formatGameStakes(g)}
            </option>
          ))}
        </select>
      </label>
      <span className="poker-session-filters-meta" role="status">
        {formatSessionCount(matchedCount)}
      </span>
    </div>
  );
}
