export type Role = "admin" | "debt-counselor" | "engineer" | "client-viewer";

export type AuthUser = {
  userId: string;
  role: Role;
  clientId: string;
  sessionId: string;
};

export type MaskingLevel = "full" | "partial" | "masked";

export type Tenant = {
  clientId: string;
  name: string;
  status: string;
};

export type RequestContext = {
  user: AuthUser;
  tenantId: string;
};
