import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, verifyTotp } from "./totp";

const secret = Buffer.from("12345678901234567890");
const encoded = base32Encode(secret);

describe("TOTP", () => {
  it("matches the RFC 6238 SHA-1 vector", () => {
    expect(hotp(secret, 1, 8)).toBe("94287082");
    expect(verifyTotp(encoded, "287082", { now: 59_000 })).toBe(true);
  });

  it("accepts one step of clock drift and rejects older codes", () => {
    const next = hotp(secret, 2);
    expect(verifyTotp(encoded, next, { now: 59_000, window: 1 })).toBe(true);
    expect(verifyTotp(encoded, next, { now: 59_000 + 30_000 * 5 })).toBe(false);
  });

  it("rejects malformed secrets and tokens", () => {
    expect(base32Decode("not base32!")).toHaveLength(0);
    expect(verifyTotp(encoded, "12345")).toBe(false);
    expect(verifyTotp("AAAA", "287082", { now: 59_000 })).toBe(false);
  });
});
