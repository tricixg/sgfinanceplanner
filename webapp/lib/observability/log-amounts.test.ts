/** Logs must not carry money amounts: counts, ids and dates only. */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const MONEY =
  /^(amount|balance|principal|charge|outstanding|salary|income|interest|cash|spent|price|netProfit|netWorth|minimumDue|totals)$|(Amount|(?<!Prior)Balance|Sum|Pnl|PnlTotal|BalanceTotal|Cash|Value|NetProfit|Exclusion|Salary|Income)$/;

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => path.join(dir, f));
}

/** Values placed directly in a log call: `{ a, b: x.y, ...z }` and plain arguments. */
function logged(node: ts.Expression): ts.Expression[] {
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((p) =>
      ts.isShorthandPropertyAssignment(p) ? [p.name]
      : ts.isPropertyAssignment(p) ? logged(p.initializer)
      : ts.isSpreadAssignment(p) ? [p.expression]
      : []
    );
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    return logged(node.left);
  }
  return [node];
}

function offenders(file: string, text: string): string[] {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.expression.getText(src) === "console"
    ) {
      for (const v of n.arguments.flatMap(logged)) {
        const name = ts.isIdentifier(v) ? v.text : ts.isPropertyAccessExpression(v) ? v.name.text : "";
        if (MONEY.test(name)) {
          const line = src.getLineAndCharacterOfPosition(v.getStart(src)).line + 1;
          out.push(`${file}:${line} logs ${v.getText(src)}`);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

it("the scan catches amounts", () => {
  const bad = 'console.info("x", { userId, amount, t: s.totalNetProfit, ...totals }); console.log("y", salary);';
  expect(offenders("bad.ts", bad)).toHaveLength(4);
  expect(offenders("ok.ts", 'console.info("x", { count: rows.length, hasCharge: charge > 0 });')).toEqual([]);
});

it("no log call in app/ or lib/ includes a money amount", () => {
  const found = [...sources("app"), ...sources("lib")].flatMap((f) =>
    offenders(f, readFileSync(path.join(ROOT, f), "utf8"))
  );
  expect(found).toEqual([]);
});
