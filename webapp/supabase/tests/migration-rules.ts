/**
 * Naming/ordering rules for supabase/migrations, checked by migrations.test.ts
 * (part of `npm test`, so it runs in CI).
 */

/** Migrations before this number predate the "must be re-runnable" rule. */
export const IDEMPOTENT_FROM = 69;

export function checkMigrationNames(files: string[]): string[] {
  const problems: string[] = [];
  const sorted = [...files].sort();
  let expected = 1;
  const seen = new Map<number, string>();
  for (const f of sorted) {
    const m = /^(\d{3})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/.exec(f);
    if (!m) {
      problems.push(`${f}: name must be NNN_snake_case.sql`);
      continue;
    }
    const n = Number(m[1]);
    const prev = seen.get(n);
    if (prev) {
      problems.push(`${f}: number ${m[1]} already used by ${prev}`);
      continue;
    }
    seen.set(n, f);
    if (n !== expected) {
      problems.push(`${f}: expected number ${String(expected).padStart(3, "0")} (no gaps)`);
    }
    expected = n + 1;
  }
  return problems;
}

/**
 * OPS-02: from this number on, every migration must be safe to leave in place when the
 * app's code is rolled back (expand/contract). See documentation/13-database-changes-and-rollback.md.
 */
export const ADD_ONLY_FROM = 100;

/** Removes comments, string literals and dollar-quoted bodies (function code), keeping statement shape. */
export function stripSqlBodies(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const rest = sql.slice(i);
    if (rest.startsWith("--")) {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end;
      continue;
    }
    if (rest.startsWith("/*")) {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
      out += " ";
      continue;
    }
    const dollar = /^\$[A-Za-z_]*\$/.exec(rest);
    if (dollar) {
      const end = sql.indexOf(dollar[0], i + dollar[0].length);
      i = end === -1 ? sql.length : end + dollar[0].length;
      out += " $body$ ";
      continue;
    }
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j++;
      }
      i = j + 1;
      out += "''";
      continue;
    }
    out += sql[i];
    i++;
  }
  return out;
}

const DESTRUCTIVE: { re: RegExp; what: string }[] = [
  { re: /^drop\s+(table|schema|type|view|materialized\s+view)\b/, what: "drops a $1" },
  { re: /^truncate\b/, what: "empties a table (truncate)" },
  { re: /^delete\s+from\b/, what: "deletes rows" },
  { re: /^alter\s+table\b.*\bdrop\s+(column\b|(?!constraint|policy|trigger|index|default|not\s+null)[a-z_"]+\s*(,|$))/, what: "drops a column" },
  { re: /^alter\s+table\b.*\balter\s+(column\s+)?[a-z_"]+\s+(set\s+data\s+)?type\b/, what: "changes a column's type" },
  { re: /^alter\s+table\b.*\balter\s+(column\s+)?[a-z_"]+\s+set\s+not\s+null\b/, what: "makes a column required (set not null)" },
  { re: /^alter\s+table\b.*\brename\b/, what: "renames a table or column" },
];

/**
 * Problems that would stop old code from working once this migration has run
 * (so the code could not be rolled back on its own). A file may still do one of
 * these in a deliberate contract step: it must then say so on a `-- contract:` line.
 * Every file must also say how to undo it on a `-- Rollback:` line.
 */
export function checkAddOnly(file: string, sql: string): string[] {
  const problems: string[] = [];
  if (!/^\s*--\s*Rollback:/im.test(sql)) {
    problems.push(`${file}: needs a "-- Rollback:" comment saying how to undo it`);
  }
  if (/^\s*--\s*contract:/im.test(sql)) return problems;

  const stripped = stripSqlBodies(sql);
  const created = new Set(
    [...stripped.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:if\s+not\s+exists\s+)?([a-z0-9_."]+)/gi)].map((m) =>
      m[1]!.toLowerCase().replace(/"/g, "").replace(/^public\./, "")
    )
  );
  for (const raw of stripped.split(";")) {
    const stmt = raw.replace(/\s+/g, " ").trim().toLowerCase();
    if (!stmt) continue;
    for (const { re, what } of DESTRUCTIVE) {
      const m = re.exec(stmt);
      if (m) problems.push(`${file}: ${what.replace("$1", m[1] ?? "")}: "${stmt.slice(0, 80)}"`);
    }
    const dropFn = /^drop\s+function\s+(?:if\s+exists\s+)?([a-z0-9_."]+)/.exec(stmt);
    if (dropFn) {
      const name = dropFn[1]!.replace(/"/g, "").replace(/^public\./, "");
      if (!created.has(name)) problems.push(`${file}: drops function ${name} without recreating it`);
    }
  }
  return problems;
}
