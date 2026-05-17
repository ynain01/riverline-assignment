import crypto from "node:crypto";
import { Db } from "mongodb";
import { config } from "../config.js";
import { collections } from "../db/collections.js";

export const PII_FIELDS = [
  "phone",
  "aadhaar",
  "pan",
  "email",
  "bankAccount",
  "fullName",
  "firstName",
  "lastName"
] as const;

type PiiField = (typeof PII_FIELDS)[number];

function tenantKey(clientId: string) {
  return crypto
    .createHmac("sha256", config.tokenizationMasterKey)
    .update(clientId)
    .digest();
}

function digest(clientId: string, field: string, value: string) {
  return crypto
    .createHmac("sha256", tenantKey(clientId))
    .update(`${field}:${value}`)
    .digest("hex");
}

function digitsToken(clientId: string, field: string, value: string, len: number) {
  const raw = digest(clientId, field, value);
  let out = "";
  for (let i = 0; out.length < len; i += 2) {
    out += (Number.parseInt(raw.slice(i % raw.length, (i % raw.length) + 2), 16) % 10).toString();
  }
  return out;
}

function alphaToken(clientId: string, field: string, value: string, alphabet: string, len: number) {
  const raw = digest(clientId, field, value);
  let out = "";
  for (let i = 0; out.length < len; i += 2) {
    out += alphabet[Number.parseInt(raw.slice(i % raw.length, (i % raw.length) + 2), 16) % alphabet.length];
  }
  return out;
}

export function tokenFor(clientId: string, field: PiiField, value: unknown) {
  const str = String(value ?? "");
  if (!str) return str;
  if (field === "phone") return digitsToken(clientId, field, str, 10);
  if (field === "aadhaar") return digitsToken(clientId, field, str, 12);
  if (field === "bankAccount") return digitsToken(clientId, field, str, Math.max(10, str.length));
  if (field === "pan") {
    return `${alphaToken(clientId, field, str, "ABCDEFGHIJKLMNOPQRSTUVWXYZ", 5)}${digitsToken(clientId, field, str, 4)}${alphaToken(clientId, field, str, "ABCDEFGHIJKLMNOPQRSTUVWXYZ", 1)}`;
  }
  if (field === "email") {
    const [local, domain = "example.invalid"] = str.split("@");
    return `${alphaToken(clientId, field, local, "abcdefghijklmnopqrstuvwxyz0123456789", Math.max(6, local.length))}@${domain}`;
  }
  return `Name ${alphaToken(clientId, field, str, "ABCDEFGHIJKLMNOPQRSTUVWXYZ", 8)}`;
}

export async function tokenizeDocument<T extends Record<string, unknown>>(tenantDb: Db, clientId: string, doc: T) {
  const copy: Record<string, unknown> = { ...doc };
  const vaultRows = [];
  for (const field of PII_FIELDS) {
    if (copy[field] == null) continue;
    const original = String(copy[field]);
    const token = tokenFor(clientId, field, original);
    copy[field] = token;
    vaultRows.push({
      field,
      token,
      original,
      hash: digest(clientId, field, original),
      createdAt: new Date()
    });
  }

  if (vaultRows.length > 0) {
    await collections.tokenVault(tenantDb).bulkWrite(
      vaultRows.map((row) => ({
        updateOne: {
          filter: { field: row.field, token: row.token },
          update: { $setOnInsert: row },
          upsert: true
        }
      }))
    );
  }

  return copy as T;
}

export async function detokenizeField(tenantDb: Db, field: string, token: unknown) {
  const found = await collections.tokenVault(tenantDb).findOne({ field, token: String(token ?? "") });
  return found?.original ?? token;
}

export function buildKnownPiiTextTokenizer(clientId: string, sourceDocs: Record<string, unknown>[]) {
  const exact = new Map<string, string>();
  const names = new Map<string, string>();
  for (const doc of sourceDocs) {
    for (const field of PII_FIELDS) {
      const original = String(doc[field] ?? "");
      if (original.length < 3) continue;
      const token = tokenFor(clientId, field, original);
      exact.set(original, token);
      if (field === "firstName" || field === "lastName" || field === "fullName") {
        for (const part of original.split(/\s+/)) {
          if (part.length >= 3) names.set(part, tokenFor(clientId, field, part));
        }
      }
    }
  }
  return (text: string) => {
    return text
      .replace(/[A-Z]{5}\d{4}[A-Z]/g, (match) => exact.get(match) ?? match)
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, (match) => exact.get(match) ?? match)
      .replace(/\b\d{12}\b/g, (match) => exact.get(match) ?? match)
      .replace(/\b\d{10}\b/g, (match) => exact.get(match) ?? match)
      .replace(/\b[A-Z][a-z]{2,}\b/g, (match) => names.get(match) ?? match);
  };
}

export function tokenizeKnownPiiText(clientId: string, text: string, sourceDocs: Record<string, unknown>[]) {
  return buildKnownPiiTextTokenizer(clientId, sourceDocs)(text);
}

export async function tokenizeTextFromVault(tenantDb: Db, text: string) {
  let output = text;
  const mappings = await collections.tokenVault(tenantDb).find({}, { projection: { original: 1, token: 1 } }).toArray();
  mappings.sort((a, b) => String(b.original).length - String(a.original).length);
  for (const mapping of mappings) {
    const original = String(mapping.original ?? "");
    if (original.length < 3) continue;
    output = output.split(original).join(String(mapping.token));
  }
  return output;
}
