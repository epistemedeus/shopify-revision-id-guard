import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "shopify-revision-id-guard.mjs");
const FIXTURES = path.join(ROOT, "test", "fixtures");
const NEGATIVE = path.join(ROOT, "test", "negative");

function run(args, opts = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    cwd: opts.cwd || ROOT,
  });
}

function scanJson(target, extra = []) {
  const result = run([target, "--format", "json", ...extra]);
  return { result, report: JSON.parse(result.stdout) };
}

function ruleIds(report) {
  return [...new Set(report.findings.map((row) => row.ruleId))].sort();
}

function assertNoDashChars(text, label) {
  assert.equal(text.includes("\u2014"), false, label + " contains em dash");
  assert.equal(text.includes("\u2013"), false, label + " contains en dash");
}

test("REV-001 detects numeric cast on revisionId", () => {
  const { result, report } = scanJson(path.join(FIXTURES, "rev001.js"));
  assert.equal(result.status, 1);
  assert.ok(ruleIds(report).includes("REV-001"));
});

test("REV-002 detects ordering comparison on revisionId", () => {
  const { result, report } = scanJson(path.join(FIXTURES, "rev002.ts"));
  assert.equal(result.status, 1);
  assert.ok(ruleIds(report).includes("REV-002"));
});

test("REV-003 detects MAX and ORDER BY on revision_id", () => {
  const { result, report } = scanJson(path.join(FIXTURES, "rev003.sql"));
  assert.equal(result.status, 1);
  assert.ok(ruleIds(report).includes("REV-003"));
});

test("REV-004 warns when triggered_at is the sole order key", () => {
  const { result, report } = scanJson(path.join(FIXTURES, "rev004.mjs"));
  assert.equal(result.status, 0);
  assert.ok(ruleIds(report).includes("REV-004"));
  const strict = scanJson(path.join(FIXTURES, "rev004.mjs"), ["--fail-on-warn", "true"]);
  assert.equal(strict.result.status, 1);
});

test("REV-005 warns on pause or cancel billing without snapshot guard", () => {
  const { result, report } = scanJson(path.join(FIXTURES, "rev005.py"));
  assert.equal(result.status, 0);
  assert.ok(ruleIds(report).includes("REV-005"));
});

test("REV-006 warns on integer revision_id columns", () => {
  const { result, report } = scanJson(path.join(FIXTURES, "rev006.sql"));
  assert.equal(result.status, 0);
  assert.ok(ruleIds(report).includes("REV-006"));
});

test("negative controls stay clean", () => {
  const handler = scanJson(path.join(NEGATIVE, "safe-handler.js"));
  const schema = scanJson(path.join(NEGATIVE, "schema.sql"));
  assert.equal(handler.result.status, 0);
  assert.equal(handler.report.findingsCount, 0);
  assert.equal(schema.result.status, 0);
  assert.equal(schema.report.findingsCount, 0);
});

test("directory scan finds all six rules and skips ignored folders", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rev-guard-"));
  fs.cpSync(FIXTURES, path.join(tmp, "src"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "node_modules"));
  fs.writeFileSync(path.join(tmp, "node_modules", "bad.js"), "Number(x.revisionId);\n");
  const { result, report } = scanJson(tmp);
  assert.equal(result.status, 1);
  assert.deepEqual(ruleIds(report), ["REV-001", "REV-002", "REV-003", "REV-004", "REV-005", "REV-006"]);
  assert.equal(report.findings.some((row) => row.file.includes("node_modules")), false);
});

test("JSON output is deterministic", () => {
  const first = run([FIXTURES, "--format", "json"]);
  const second = run([FIXTURES, "--format", "json"]);
  assert.equal(first.stdout, second.stdout);
});

test("SARIF 2.1.0 report is valid and dash free", () => {
  const sarifPath = path.join(os.tmpdir(), "shopify-revision-id-guard-test.sarif");
  const result = run([FIXTURES, "--sarif-file", sarifPath, "--format", "json"]);
  assert.equal(result.status, 1);
  const sarif = JSON.parse(fs.readFileSync(sarifPath, "utf8"));
  assert.equal(sarif.version, "2.1.0");
  assert.equal(Array.isArray(sarif.runs), true);
  assert.equal(sarif.runs[0].tool.driver.name, "shopify-revision-id-guard");
  assert.equal(sarif.runs[0].tool.driver.rules.length, 6);
  assert.ok(sarif.runs[0].results.length >= 6);
  for (const row of sarif.runs[0].results) {
    assert.ok(row.ruleId);
    assert.ok(row.message.text);
    assert.ok(row.locations[0].physicalLocation.artifactLocation.uri);
    assert.ok(row.locations[0].physicalLocation.region.startLine >= 1);
  }
  assertNoDashChars(JSON.stringify(sarif), "sarif");
});

test("comparison links lead to the README once per report and stay off clean consoles", () => {
  const url = "https://github.com/epistemedeus/shopify-revision-id-guard#compare-handlers";
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const section = readme.split("\n## Compare handlers\n")[1].split("\n## ")[0];
  assert.match(section, /\]\(mailto:contact@samedaydesk\.com\?subject=Shopify%20subscription%20handler%20comparison\)/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "guard-route-"));
  try {
    const file = path.join(tmp, "scan.sarif");
    const { result, report } = scanJson(FIXTURES, ["--sarif-file", file]);
    const sarif = fs.readFileSync(file, "utf8");
    assert.ok(report.offer.includes(url));
    assert.equal(JSON.parse(sarif).runs[0].tool.driver.informationUri, url);
    for (const output of [run([FIXTURES]).stdout, result.stdout, sarif]) {
      assert.equal(output.split(url).length - 1, 1);
    }
    assert.equal(run([NEGATIVE]).stdout, "shopify-revision-id-guard: no findings\n");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("fixture decisions and positions stay stable", () => {
  const { result, report } = scanJson(FIXTURES);
  assert.equal(result.status, 1);
  assert.deepEqual([report.passed, report.errorCount, report.warnCount], [false, 8, 4]);
  assert.deepEqual(report.findings.map(({ file, line, column, severity, ruleId }) =>
    `${file}:${line}:${column} ${severity} ${ruleId}`), [
    "rev001.js:2:10 error REV-001",
    "rev002.ts:2:10 error REV-002",
    "rev003.sql:1:21 error REV-003",
    "rev003.sql:4:1 error REV-003",
    "rev004.mjs:2:9 warn REV-004",
    "rev005.py:2:32 warn REV-005",
    "rev006.sql:3:3 warn REV-006",
    "rev006.sql:4:3 warn REV-006",
    "sc01-naive-handler.py:2:12 error REV-001",
    "sc01-naive-handler.py:5:47 error REV-001",
    "sc01-naive-handler.py:7:12 error REV-001",
    "sc01-naive-handler.py:7:20 error REV-002",
  ]);
});

test("CLI text, JSON, and usage errors stay dash free", () => {
  const text = run([NEGATIVE]);
  const json = run([NEGATIVE, "--format", "json"]);
  const bad = run(["--format", "xml"]);
  assert.equal(text.status, 0);
  assert.equal(json.status, 0);
  assert.equal(bad.status, 2);
  assertNoDashChars(text.stdout + text.stderr, "text");
  assertNoDashChars(json.stdout + json.stderr, "json");
  assertNoDashChars(bad.stdout + bad.stderr, "usage");
});

test("copy lint finds no em or en dashes in shipped files", () => {
  const files = [];
  const stack = [ROOT];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else files.push(full);
    }
  }
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    assertNoDashChars(text, file);
  }
});

test("sc-01 naive handler fixture trips opaque revision rules", () => {
  const { result, report } = scanJson(path.join(FIXTURES, "sc01-naive-handler.py"));
  assert.equal(result.status, 1);
  assert.ok(ruleIds(report).includes("REV-001"));
  assert.ok(ruleIds(report).includes("REV-002"));
});
