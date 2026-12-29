#!/usr/bin/env node
/**
 * shopify-revision-id-guard
 * Scan Shopify subscription handlers for revision ID ordering assumptions and webhook risks.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const TOOL_NAME = "shopify-revision-id-guard";
export const TOOL_VERSION = "1.0.2";
export const OFFER_URL = "https://github.com/epistemedeus/shopify-revision-id-guard#compare-handlers";
export const OFFER_TEXT = "Compare handlers offline: " + OFFER_URL;

const SCAN_EXTS = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".py", ".rb", ".go", ".sql"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "__pycache__"]);

export const RULES = [
  {
    id: "REV-001",
    severity: "error",
    shortDescription: "Numeric cast or arithmetic on revisionId or revision_id",
    fullDescription:
      "Numeric conversions can lose precision. Arithmetic on an opaque ID cannot identify another revision.",
    help: "Preserve the original ID and compare it only for equality.",
  },
  {
    id: "REV-002",
    severity: "error",
    shortDescription: "Ordering comparison on revisionId or revision_id",
    fullDescription:
      "A newer contract revision can have a smaller ID. Numeric and lexical order are unreliable.",
    help: "Read the current contract and reconcile status and updatedAt. Recheck tied timestamps before acting.",
  },
  {
    id: "REV-003",
    severity: "error",
    shortDescription: "Monotonic checkpoint or SQL ordering on revisionId or revision_id",
    fullDescription:
      "Sorting or taking the maximum revision ID can skip newer changes.",
    help: "Use a change cursor or reconcile current snapshots instead of keeping the largest ID.",
  },
  {
    id: "REV-004",
    severity: "warn",
    shortDescription: "Webhook trigger time without a visible update timestamp",
    fullDescription:
      "A webhook trigger timestamp alone cannot establish contract update order.",
    help: "Deduplicate deliveries by webhook ID and check current contract status and updatedAt.",
  },
  {
    id: "REV-005",
    severity: "warn",
    shortDescription: "Review snapshot and idempotency checks around pause or cancel dispatch",
    fullDescription:
      "A pause or cancellation can leave the revision ID unchanged. Check how the handler guards side effects.",
    help: "Read current status before billing or dispatch and use an idempotency key for each operation.",
  },
  {
    id: "REV-006",
    severity: "warn",
    shortDescription: "Integer SQL column for revision_id",
    fullDescription:
      "An integer column can limit the range or format of IDs it accepts.",
    help: "Check that storage preserves the full ID. Consider TEXT or VARCHAR.",
  },
];

const RULE_BY_ID = Object.fromEntries(RULES.map((rule) => [rule.id, rule]));

const REV_TOKEN = String.raw`(?:revisionId|revision_id|subscription_contract_revision_id)`;

const REV001_PATTERNS = [
  new RegExp(String.raw`\b(?:Number|parseInt|parseFloat|BigInt|int|Integer|atoi|atol)\s*\([^;\n]{0,80}${REV_TOKEN}`, "i"),
  new RegExp(String.raw`${REV_TOKEN}[^;\n]{0,40}\.(?:to_i|to_int|toInt|toInteger)\b`, "i"),
  new RegExp(String.raw`\bstrconv\.(?:Atoi|ParseInt|ParseUint)\s*\([^;\n]{0,80}${REV_TOKEN}`, "i"),
  new RegExp(String.raw`${REV_TOKEN}\s*(?:\+\+|--|[+\-*/%]=|[+\-*/%]\s*\d)`),
  new RegExp(String.raw`(?:\+\+|--)\s*${REV_TOKEN}`),
  new RegExp(String.raw`(?:^|[^\w.])\+\s*${REV_TOKEN}`),
];

const REV002_PATTERNS = [
  new RegExp(String.raw`${REV_TOKEN}.*(?:>=|<=|>(?!=)|<(?!=))|(?:>=|<=|>(?!=)|<(?!=)).*${REV_TOKEN}`),
  new RegExp(String.raw`${REV_TOKEN}[^;\n]{0,40}\.localeCompare\s*\(`),
  new RegExp(String.raw`\.localeCompare\s*\([^;\n]{0,40}${REV_TOKEN}`),
  new RegExp(String.raw`\bcmp\s*\([^;\n]{0,60}${REV_TOKEN}`),
  new RegExp(String.raw`${REV_TOKEN}[^;\n]{0,20}\bcmp\b`),
];

const REV003_PATTERNS = [
  new RegExp(String.raw`\bORDER\s+BY\b[^;\n]{0,80}${REV_TOKEN}`, "i"),
  new RegExp(String.raw`\bMAX\s*\(\s*${REV_TOKEN}\s*\)`, "i"),
  new RegExp(String.raw`\bMath\.max\s*\([^;\n]{0,80}${REV_TOKEN}`),
  new RegExp(String.raw`\bmax\s*\([^;\n]{0,40}${REV_TOKEN}`, "i"),
];

const REV006_PATTERNS = [
  new RegExp(
    String.raw`\b${REV_TOKEN}\b\s+(?:INT|INTEGER|BIGINT|SERIAL|BIGSERIAL|SMALLINT)\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:INT|INTEGER|BIGINT|SERIAL|BIGSERIAL|SMALLINT)\b\s+${REV_TOKEN}\b`,
    "i",
  ),
];

function usage() {
  return [
    "Usage: shopify-revision-id-guard [path] [--format text|json] [--sarif-file FILE]",
    "       [--fail-on-warn true|false] [--strict] [--help]",
    "",
    "Scan Shopify subscription handlers for revision ID ordering assumptions and webhook risks.",
  ].join("\n");
}

export function parseArgs(argv) {
  const opts = {
    path: ".",
    format: "text",
    sarifFile: null,
    failOnWarn: false,
    strict: false,
    help: false,
  };
  const args = [...argv];
  while (args.length) {
    const token = args.shift();
    if (token === "--help" || token === "-h") {
      opts.help = true;
    } else if (token === "--format") {
      const value = args.shift();
      if (value !== "text" && value !== "json") {
        throw Object.assign(new Error("invalid --format"), { exitCode: 2 });
      }
      opts.format = value;
    } else if (token === "--sarif-file") {
      const value = args.shift();
      if (!value) throw Object.assign(new Error("missing --sarif-file value"), { exitCode: 2 });
      opts.sarifFile = value;
    } else if (token === "--fail-on-warn") {
      const value = args.shift();
      if (value !== "true" && value !== "false") {
        throw Object.assign(new Error("invalid --fail-on-warn"), { exitCode: 2 });
      }
      opts.failOnWarn = value === "true";
    } else if (token === "--strict") {
      opts.strict = true;
      opts.failOnWarn = true;
    } else if (token.startsWith("-")) {
      throw Object.assign(new Error("unknown option " + token), { exitCode: 2 });
    } else if (opts.path === ".") {
      opts.path = token;
    } else {
      throw Object.assign(new Error("unexpected argument " + token), { exitCode: 2 });
    }
  }
  return opts;
}

function shouldSkipDir(name) {
  return SKIP_DIRS.has(name);
}

export function listScanFiles(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw Object.assign(new Error("path not found: " + targetPath), { exitCode: 2 });
  }
  const stat = fs.statSync(resolved);
  if (stat.isFile()) {
    return SCAN_EXTS.has(path.extname(resolved).toLowerCase()) ? [resolved] : [];
  }
  const out = [];
  const stack = [resolved];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!shouldSkipDir(entry.name)) stack.push(full);
      } else if (entry.isFile() && SCAN_EXTS.has(path.extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  out.sort();
  return out;
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function indexToLineCol(starts, index) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= index) lo = mid + 1;
    else hi = mid - 1;
  }
  const line = hi + 1;
  const column = index - starts[hi] + 1;
  return { line, column };
}

function pushFinding(findings, ruleId, file, line, column, snippet) {
  const rule = RULE_BY_ID[ruleId];
  findings.push({
    ruleId,
    severity: rule.severity,
    file,
    line,
    column,
    message: rule.shortDescription,
    snippet: snippet.trim().slice(0, 240),
    help: rule.help,
  });
}

function scanLineRules(file, text, findings) {
  const lines = text.split(/\n/);
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const checks = [
      ["REV-001", REV001_PATTERNS],
      ["REV-002", REV002_PATTERNS],
      ["REV-003", REV003_PATTERNS],
      ["REV-006", REV006_PATTERNS],
    ];
    for (const [ruleId, patterns] of checks) {
      for (const pattern of patterns) {
        const match = pattern.exec(line);
        if (match) {
          pushFinding(findings, ruleId, file, lineNo, match.index + 1, line);
          break;
        }
      }
    }
  });
}

function scanFileRules(file, text, findings) {
  const starts = lineStarts(text);
  const trigger = /X-Shopify-Triggered-At|triggered_at|triggeredAt/;
  const updated = /updatedAt|updated_at/;
  if (trigger.test(text) && !updated.test(text)) {
    const match = trigger.exec(text);
    const pos = indexToLineCol(starts, match.index);
    const snippet = text.split(/\n/)[pos.line - 1] || match[0];
    pushFinding(findings, "REV-004", file, pos.line, pos.column, snippet);
  }

  const lifecycle = /\b(?:paused|cancelled|canceled)\b/i;
  const dispatch = /(?:billing|dispatch|shipment|fulfill|charge|dunning|retry)/i;
  const snapshotGuard = /updatedAt|updated_at/;
  const idempotency = /idempoten|webhook[_-]?id|X-Shopify-Webhook-Id/i;
  if (lifecycle.test(text) && dispatch.test(text) && !(snapshotGuard.test(text) && idempotency.test(text))) {
    const match = lifecycle.exec(text);
    const pos = indexToLineCol(starts, match.index);
    const snippet = text.split(/\n/)[pos.line - 1] || match[0];
    pushFinding(findings, "REV-005", file, pos.line, pos.column, snippet);
  }
}

export function scanFiles(files, root = process.cwd()) {
  const findings = [];
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const rel = path.relative(root, file) || path.basename(file);
    const display = rel.split(path.sep).join("/");
    scanLineRules(display, text, findings);
    scanFileRules(display, text, findings);
  }
  findings.sort((a, b) => {
    return (
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.column - b.column ||
      a.ruleId.localeCompare(b.ruleId)
    );
  });
  return findings;
}

export function scanPath(targetPath, root) {
  const files = listScanFiles(targetPath);
  const base = root || (fs.statSync(path.resolve(targetPath)).isDirectory() ? path.resolve(targetPath) : path.dirname(path.resolve(targetPath)));
  return scanFiles(files, base);
}

export function summarize(findings, failOnWarn) {
  const errorCount = findings.filter((row) => row.severity === "error").length;
  const warnCount = findings.filter((row) => row.severity === "warn").length;
  const failed = errorCount > 0 || (failOnWarn && warnCount > 0);
  return {
    passed: !failed,
    findingsCount: findings.length,
    errorCount,
    warnCount,
  };
}

export function toJsonReport(findings, failOnWarn) {
  const summary = summarize(findings, failOnWarn);
  return {
    tool: TOOL_NAME,
    version: TOOL_VERSION,
    passed: summary.passed,
    findingsCount: summary.findingsCount,
    errorCount: summary.errorCount,
    warnCount: summary.warnCount,
    findings,
    offer: OFFER_TEXT,
  };
}

export function toSarif(findings) {
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: TOOL_NAME,
            version: TOOL_VERSION,
            informationUri: OFFER_URL,
            rules: RULES.map((rule) => ({
              id: rule.id,
              name: rule.id,
              shortDescription: { text: rule.shortDescription },
              fullDescription: { text: rule.fullDescription },
              help: { text: rule.help },
              defaultConfiguration: {
                level: rule.severity === "error" ? "error" : "warning",
              },
            })),
          },
        },
        results: findings.map((finding) => ({
          ruleId: finding.ruleId,
          level: finding.severity === "error" ? "error" : "warning",
          message: { text: finding.message + ". " + finding.help },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: finding.file },
                region: {
                  startLine: finding.line,
                  startColumn: finding.column,
                },
              },
            },
          ],
        })),
      },
    ],
  };
}

export function formatText(findings, failOnWarn) {
  const summary = summarize(findings, failOnWarn);
  const lines = [];
  if (!findings.length) {
    lines.push("shopify-revision-id-guard: no findings");
  } else {
    for (const finding of findings) {
      lines.push(
        `${finding.file}:${finding.line}:${finding.column}: ${finding.severity} ${finding.ruleId} ${finding.message}`,
      );
    }
    lines.push(
      `shopify-revision-id-guard: ${summary.findingsCount} findings (${summary.errorCount} error, ${summary.warnCount} warn)`,
    );
    lines.push(OFFER_TEXT);
  }
  return lines.join("\n") + "\n";
}

function writeGithubOutput(summary, sarifFile) {
  const dest = process.env.GITHUB_OUTPUT;
  if (!dest) return;
  const body = [
    `passed=${summary.passed ? "true" : "false"}`,
    `findings-count=${summary.findingsCount}`,
    `sarif-file=${sarifFile || ""}`,
  ].join("\n") + "\n";
  fs.appendFileSync(dest, body);
}

export function runCli(argv, io = process) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    io.stderr.write(String(err.message || err) + "\n" + usage() + "\n");
    return 2;
  }
  if (opts.help) {
    io.stdout.write(usage() + "\n");
    return 0;
  }
  let findings;
  try {
    findings = scanPath(opts.path);
  } catch (err) {
    io.stderr.write(String(err.message || err) + "\n");
    return err.exitCode || 2;
  }
  const summary = summarize(findings, opts.failOnWarn);
  if (opts.sarifFile) {
    const sarif = toSarif(findings);
    fs.writeFileSync(opts.sarifFile, JSON.stringify(sarif, null, 2) + "\n");
  }
  if (opts.format === "json") {
    io.stdout.write(JSON.stringify(toJsonReport(findings, opts.failOnWarn), null, 2) + "\n");
  } else {
    io.stdout.write(formatText(findings, opts.failOnWarn));
  }
  writeGithubOutput(summary, opts.sarifFile);
  return summary.passed ? 0 : 1;
}

const isDirect = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirect) {
  const code = runCli(process.argv.slice(2));
  process.exit(code);
}
