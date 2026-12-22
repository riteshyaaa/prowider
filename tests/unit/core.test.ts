import { describe, expect, it, vi } from "vitest";
import { mobileNumber } from "@/lib/validation";
import { newSession, validSession } from "@/lib/auth";
import { signWebhook, validWebhookSignature } from "@/lib/webhook";
import { rotate } from "@/services/allocation.service";

describe("enquiry normalization", () => {
  it("canonicalizes common Indian mobile formats without dropping digits", () => {
    for (const value of ["9876543210", "+91 98765 43210", "91-98765-43210", "(98765) 43210"]) {
      expect(mobileNumber.parse(value)).toBe("9876543210");
    }
  });
  it("rejects malformed and non-mobile inputs", () => {
    for (const value of ["1234567890", "987654321", "+1 9876543210", "987654321a"]) {
      expect(mobileNumber.safeParse(value).success).toBe(false);
    }
  });
});

describe("rotation and authentication", () => {
  it("skips ineligible providers and advances beyond the final selection", () => {
    expect(rotate([2, 3, 4], 1, 2, new Set([2, 4]))).toEqual({ chosen: [4, 2], cursor: 1 });
  });
  it("rejects tampered and expired sessions", () => {
    vi.stubEnv("SESSION_SECRET", "s".repeat(32));
    vi.useFakeTimers();
    try {
      const session = newSession();
      expect(validSession(session)).toBe(true);
      expect(validSession("2000000000" + session.slice(10))).toBe(false);
      vi.advanceTimersByTime(8 * 60 * 60 * 1000);
      expect(validSession(session)).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });
  it("verifies the exact body bytes and rejects malformed signatures", () => {
    vi.stubEnv("WEBHOOK_SECRET", "w".repeat(32));
    try {
      const bytes = new TextEncoder().encode('{"status":"SUCCESS"}');
      const changed = new TextEncoder().encode('{ "status":"SUCCESS"}');
      const signature = signWebhook(bytes);
      expect(validWebhookSignature(bytes, signature)).toBe(true);
      expect(validWebhookSignature(changed, signature)).toBe(false);
      expect(validWebhookSignature(bytes, null)).toBe(false);
      expect(validWebhookSignature(bytes, "xyz")).toBe(false);
    } finally { vi.unstubAllEnvs(); }
  });
});
