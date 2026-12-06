import { readFileSync } from "node:fs";
import { join } from "node:path";

export function loadHorizonFixture<T = unknown>(filename: string): T {
  const fullPath = join(__dirname, filename);
  return JSON.parse(readFileSync(fullPath, "utf8")) as T;
}
