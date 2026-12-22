import { describe, expect, it } from "vitest";
import { formatFlightTime, nextFlight, sanitizeFlights } from "@/lib/travel/itinerary";

describe("sanitizeFlights", () => {
  it("drops junk and empty rows, normalises fields and sorts by departure", () => {
    const out = sanitizeFlights([
      { id: "b", flightNo: "sq 12", from: "nrt", to: "sin", departAt: "2026-12-30T10:00" },
      null,
      "x",
      { id: "e" },
      { id: "a", airline: " SIA ", flightNo: "sq11", from: "sin", to: "nrt", departAt: "2026-12-25T08:45", arriveAt: "bad" },
    ]);
    expect(out.map((f) => f.id)).toEqual(["a", "b"]);
    expect(out[0]).toMatchObject({ airline: "SIA", flightNo: "SQ11", from: "SIN", arriveAt: "" });
  });

  it("is safe on non-arrays", () => {
    expect(sanitizeFlights(undefined)).toEqual([]);
    expect(sanitizeFlights({})).toEqual([]);
  });

  it("formats and picks the next flight", () => {
    expect(formatFlightTime("2026-12-25T08:45")).toMatch(/25 Dec.*08:45/);
    const flights = sanitizeFlights([
      { id: "a", flightNo: "SQ11", departAt: "2026-12-25T08:45" },
      { id: "b", flightNo: "SQ12", departAt: "2026-12-30T10:00" },
    ]);
    expect(nextFlight(flights, "2026-12-26T00:00")?.id).toBe("b");
    expect(nextFlight(flights, "2027-01-01T00:00")).toBeNull();
  });
});
