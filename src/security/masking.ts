import { Db } from "mongodb";
import { AuthUser, MaskingLevel } from "../types.js";
import { detokenizeField } from "./tokenization.js";

function mask(value: unknown) {
  const str = String(value ?? "");
  if (str.length <= 4) return "****";
  return `${"*".repeat(Math.max(0, str.length - 4))}${str.slice(-4)}`;
}

export function maskingLevel(user: AuthUser): MaskingLevel {
  if (user.role === "admin") return "full";
  if (user.role === "debt-counselor") return "partial";
  return "masked";
}

export async function presentBorrower(tenantDb: Db, user: AuthUser, borrower: Record<string, unknown>) {
  const view = { ...borrower };
  delete view._id;
  const level = maskingLevel(user);

  if (level === "full") {
    for (const field of ["phone", "aadhaar", "pan", "email", "bankAccount", "fullName", "firstName", "lastName"]) {
      if (view[field] != null) view[field] = await detokenizeField(tenantDb, field, view[field]);
    }
    return view;
  }

  if (level === "partial") {
    for (const field of ["phone", "fullName", "firstName", "lastName"]) {
      if (view[field] != null) view[field] = await detokenizeField(tenantDb, field, view[field]);
    }
    for (const field of ["aadhaar", "pan", "email", "bankAccount"]) {
      delete view[field];
    }
    return view;
  }

  for (const field of ["phone", "aadhaar", "pan", "email", "bankAccount", "fullName", "firstName", "lastName"]) {
    if (view[field] != null) view[field] = mask(view[field]);
  }
  return view;
}
