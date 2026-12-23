import { afterEach, describe, expect, it, vi } from "vitest";
import { isLeakedPassword } from "@/lib/auth/leaked-password";

// SHA-1 of "password".
const PREFIX = "5BAA6";
const SUFFIX = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";

const stub = (impl: () => Promise<Response>) => {
  const f = vi.fn<typeof fetch>(impl);
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe("isLeakedPassword", () => {
  it("finds a leaked password and sends only the hash prefix", async () => {
    const f = stub(async () => new Response(`${"0".repeat(35)}:2\r\n${SUFFIX}:42\r\n`));
    expect(await isLeakedPassword("password")).toBe(true);
    expect(f.mock.calls[0][0]).toBe(`https://api.pwnedpasswords.com/range/${PREFIX}`);
    expect(JSON.stringify(f.mock.calls[0])).not.toContain(SUFFIX);
  });

  it("ignores padding lines and other passwords", async () => {
    stub(async () => new Response(`${SUFFIX}:0\r\n${"A".repeat(35)}:9`));
    expect(await isLeakedPassword("password")).toBe(false);
  });

  it("allows the password when the service is down", async () => {
    stub(async () => new Response("", { status: 503 }));
    expect(await isLeakedPassword("password")).toBe(false);
    stub(async () => {
      throw new Error("offline");
    });
    expect(await isLeakedPassword("password")).toBe(false);
  });
});
