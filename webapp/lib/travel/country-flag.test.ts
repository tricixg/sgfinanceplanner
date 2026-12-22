import { describe, expect, it } from "vitest";
import { countryFlag, flagFromIsoCode } from "@/lib/travel/country-flag";

describe("countryFlag", () => {
  it("resolves names, aliases, codes and cities", () => {
    expect(countryFlag("Japan")).toBe("🇯🇵");
    expect(countryFlag("  south korea ")).toBe("🇰🇷");
    expect(countryFlag("UK")).toBe("🇬🇧");
    expect(countryFlag("USA")).toBe("🇺🇸");
    expect(countryFlag("th")).toBe("🇹🇭");
    expect(countryFlag("Tokyo")).toBe("🇯🇵");
    expect(countryFlag("Osaka, Japan")).toBe("🇯🇵");
    expect(countryFlag("Japan / Korea")).toBe("🇯🇵");
  });

  it("keeps a flag already typed and falls back to a pin", () => {
    expect(countryFlag("🇫🇷 France trip")).toBe("🇫🇷");
    expect(countryFlag("Atlantis")).toBe("📍");
    expect(countryFlag("")).toBe("📍");
    expect(flagFromIsoCode("x")).toBe("📍");
  });
});
