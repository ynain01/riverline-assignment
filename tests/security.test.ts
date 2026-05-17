import { describe, expect, it } from "vitest";
import { tokenFor } from "../src/security/tokenization.js";
import { borrowerScope, readableTenantIds } from "../src/auth/rbac.js";
import { AuthUser } from "../src/types.js";

const counselor: AuthUser = {
  userId: "counselor-1",
  role: "debt-counselor",
  clientId: "client_a",
  sessionId: "session-1"
};

describe("tenant scoped tokenization", () => {
  it("is deterministic within a tenant", () => {
    expect(tokenFor("client_a", "phone", "9876543210")).toBe(tokenFor("client_a", "phone", "9876543210"));
  });

  it("produces different tokens across tenants", () => {
    expect(tokenFor("client_a", "phone", "9876543210")).not.toBe(tokenFor("client_b", "phone", "9876543210"));
  });

  it("preserves required formats", () => {
    expect(tokenFor("client_a", "phone", "9876543210")).toMatch(/^\d{10}$/);
    expect(tokenFor("client_a", "aadhaar", "123456789012")).toMatch(/^\d{12}$/);
    expect(tokenFor("client_a", "pan", "ABCDE1234F")).toMatch(/^[A-Z]{5}\d{4}[A-Z]$/);
  });
});

describe("rbac filters", () => {
  it("pins counselors to assigned borrowers in the data query", () => {
    expect(borrowerScope(counselor, { borrowerId: "b1" })).toEqual({
      borrowerId: "b1",
      assignedTo: "counselor-1"
    });
  });

  it("denies client roles from requesting another tenant", () => {
    expect(readableTenantIds(counselor, "client_b")).toEqual([]);
  });
});
