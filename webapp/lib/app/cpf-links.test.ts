import { describe, expect, it } from "vitest";
import { cpfBalancesEditHref, readCpfEditParams } from "./cpf-links";

describe("CPF balance edit links", () => {
  it("builds a link that opens the editor and remembers the origin", () => {
    expect(cpfBalancesEditHref()).toBe("/cpf?edit=balances");
    expect(cpfBalancesEditHref("fire")).toBe("/cpf?edit=balances&from=fire");
  });

  it("reads its own link back", () => {
    expect(readCpfEditParams("?edit=balances&from=fire")).toEqual({ editBalances: true, from: "fire" });
  });

  it("ignores other values and unknown origins", () => {
    expect(readCpfEditParams("")).toEqual({ editBalances: false, from: null });
    expect(readCpfEditParams("?edit=yes&from=evil")).toEqual({ editBalances: false, from: null });
    expect(readCpfEditParams("?from=constructor")).toEqual({ editBalances: false, from: null });
  });
});
