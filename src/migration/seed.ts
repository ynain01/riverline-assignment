import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../");

export async function loadSeed<T>(name: string): Promise<T[]> {
  const raw = await fs.readFile(path.join(root, "seed-data", `${name}.json`), "utf8");
  return JSON.parse(raw);
}
