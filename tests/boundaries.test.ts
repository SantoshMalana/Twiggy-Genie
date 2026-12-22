import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** Lists the files in a folder that import something they should not. */
function offenders(folder: string, forbidden: RegExp): string[] {
  return globSync(`${folder}/**/*.{ts,tsx}`).filter((file) => {
    const imports = readFileSync(file, "utf8").match(/from\s+"[^"]+"/g) ?? [];
    return imports.some((line) => forbidden.test(line));
  });
}

// These keep the layers honest: clients -> services -> rules and database.

test("web routes, MCP tools and the agent never touch the database directly", () => {
  for (const folder of ["app", "src/mcp", "src/agent"]) {
    expect(offenders(folder, /\/db\/|drizzle-orm|"pg"/)).toEqual([]);
  }
});

test("the safety rules depend on nothing but plain code", () => {
  expect(offenders("src/domain", /\/db\/|\/services\/|\/http\/|drizzle-orm|next/)).toEqual([]);
});

test("services do not know about the web", () => {
  expect(offenders("src/services", /\/http\/|"next/)).toEqual([]);
});
