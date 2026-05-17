import { AuthUser } from "../types.js";

export function readableTenantIds(user: AuthUser, requestedTenant?: string) {
  if (user.role === "admin" || user.role === "engineer") {
    return requestedTenant ? [requestedTenant] : undefined;
  }
  if (requestedTenant && requestedTenant !== user.clientId) return [];
  return [user.clientId];
}

export function borrowerScope(user: AuthUser, extra: Record<string, unknown> = {}) {
  if (user.role === "debt-counselor") return { ...extra, assignedTo: user.userId };
  if (user.role === "client-viewer") return { ...extra };
  return extra;
}

export function canWriteBorrowers(user: AuthUser) {
  return user.role === "admin" || user.role === "debt-counselor";
}

export function canReadAudit(user: AuthUser) {
  return user.role === "admin" || user.role === "engineer";
}

export function canViewAggregateOnly(user: AuthUser) {
  return user.role === "client-viewer";
}
