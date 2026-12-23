import { createHash } from "node:crypto";

export const LEAKED_PASSWORD_MESSAGE =
  "This password has appeared in a known data breach. Please choose a different one.";

const TIMEOUT_MS = 3000;

/**
 * Checks a new password against Have I Been Pwned. Only the first 5 characters of its SHA-1
 * hash leave the server, never the password or anything about the user. If the service can't be
 * reached the password is allowed, so an outage never blocks a password change.
 */
export async function isLeakedPassword(password: string): Promise<boolean> {
  const hash = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const suffix = hash.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn("[leaked-password] check skipped", { status: res.status });
      return false;
    }
    // Lines are "SUFFIX:COUNT"; padding lines have a count of 0.
    return (await res.text())
      .split("\n")
      .some((line) => line.startsWith(`${suffix}:`) && Number(line.slice(suffix.length + 1)) > 0);
  } catch (e) {
    console.warn("[leaked-password] check skipped", e instanceof Error ? e.message : "failed");
    return false;
  }
}
