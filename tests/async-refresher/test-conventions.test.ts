import { expect } from "bun:test";
import { test } from "../async-refresher.test-helpers.ts";

const helpersFile = "tests/async-refresher.test-helpers.ts";
const ownFile = "tests/async-refresher/test-conventions.test.ts";
const bunTestImport = /import\s*\{([^}]*)\}\s*from\s*["']bun:test["']/g;
const refresherConstruction = /\bnew\s+AsyncRefresher\s*\(/;

async function listTestTreeFiles(): Promise<string[]> {
  const files = [...new Bun.Glob("tests/**/*.ts").scanSync(".")].map((path) =>
    path.replaceAll("\\", "/"),
  );
  return files.sort();
}

function importsBareTest(source: string): boolean {
  for (const [, specifiers] of source.matchAll(bunTestImport)) {
    for (const specifier of (specifiers ?? "").split(",")) {
      const imported = specifier
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)[0];
      if (imported == "test") return true;
    }
  }
  return false;
}

// Guardrail, not behavior: constructing a refresher directly bypasses
// createTestRefresher()'s anti-hanging guardrail, and a bare bun:test `test`
// bypasses the enforced 1000 ms timeout — either hole lets a runaway endless loop
// hang the whole bun process instead of failing one test.
test("tests build refreshers via createTestRefresher and use the helper's test()", async () => {
  const files = await listTestTreeFiles();
  expect(files).toContain(helpersFile);

  const violations: string[] = [];
  for (const file of files) {
    if (file == helpersFile || file == ownFile) continue;
    const source = await Bun.file(file).text();
    if (importsBareTest(source)) {
      violations.push(
        `${file}: imports test from bun:test (use test() from ${helpersFile})`,
      );
    }
    if (refresherConstruction.test(source)) {
      violations.push(
        `${file}: constructs new AsyncRefresher (use createTestRefresher() from ${helpersFile})`,
      );
    }
  }

  expect(violations).toEqual([]);
});
