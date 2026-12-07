import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FirePlannerCard, firePlanSummary } from "./FirePlannerCard";

describe("firePlanSummary", () => {
  it("invites a first visit when no plan is saved", () => {
    expect(firePlanSummary(undefined)).toMatch(/when you could retire early/);
    expect(firePlanSummary("garbage")).toMatch(/when you could retire early/);
  });

  it("summarises a saved plan from its stored inputs", () => {
    expect(firePlanSummary({ retirementAge: 48, targetTier: "premium", cpf: { lifeStartAge: 67 } })).toBe(
      "Your plan: retire at 48, Fat (premium budget) FIRE, CPF LIFE from 67."
    );
  });

  it("falls back to safe defaults for a damaged plan", () => {
    expect(firePlanSummary({ retirementAge: "soon", targetTier: "luxury" })).toBe(
      "Your plan: retire at 50, Regular (comfortable budget) FIRE, CPF LIFE from 65."
    );
  });
});

describe("FirePlannerCard", () => {
  it("links to the FIRE Planner", () => {
    const html = renderToStaticMarkup(<FirePlannerCard stored={undefined} />);
    expect(html).toMatch(/^<a [^>]*href="\/fire"/);
    expect(html).toContain("FIRE Planner");
  });
});
