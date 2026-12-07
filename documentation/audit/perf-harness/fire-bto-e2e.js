// FIRE ↔ BTO planner end to end, against the real app and mock-supabase.js started with
// MOCK_SEED_BTO=1 (a made-up plan). Checks that the FIRE page reads the BTO planner's plan, that a
// BTO what-if updates the FIRE figures live, that saving writes the BTO planner's own records
// (profile + shared household plan) and that the BTO tab then shows the change.
// Run: see README ("FIRE ↔ BTO end to end"). Screenshots go to $OUT (default: the OS temp dir).
const { chromium } = require("playwright");
const path = require("path");

const BASE = process.env.BASE || "http://localhost:3100";
const OUT = process.env.OUT || require("os").tmpdir();
const cookie = require("child_process").execFileSync(process.execPath, [path.join(__dirname, "cookie.js")], { encoding: "utf8" }).trim();
const [name, ...rest] = cookie.split("=");

function log(...a) {
  console.log("[e2e]", ...a);
}
const fail = (m) => {
  console.error("[e2e] FAIL:", m);
  process.exitCode = 1;
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 }, deviceScaleFactor: 1 });
  await ctx.addCookies([{ name, value: rest.join("="), domain: "localhost", path: "/" }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  const tileValue = async (label) => {
    const tile = page.locator(".fire-tile", { has: page.locator(".lbl", { hasText: label }) }).first();
    return (await tile.locator(".val").innerText()).trim();
  };
  const tableRow = async (rowName) => {
    const row = page.locator("tr", { has: page.locator("th", { hasText: rowName }) }).first();
    return (await row.innerText()).replace(/\s+/g, " ").trim();
  };

  // 1. BTO tab: baseline figures from the BTO planner.
  await page.goto(`${BASE}/bto`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Sample Grove", { timeout: 20000 });
  const btoText = (await page.locator("main").innerText()).replace(/\s+/g, " ");
  const mortMatch = btoText.match(/\$[\d,]+(?:\.\d+)?\/mo/);
  log("BTO tab instalment:", mortMatch?.[0]);
  const mopNote = btoText.match(/MOP: can sell from [^.]*?\d{4}/)?.[0];
  if (!mopNote) fail("BTO tab doesn't show when the minimum occupation period ends");
  else log("BTO tab MOP:", mopNote);
  await page.screenshot({ path: path.join(OUT, "01-bto.png"), fullPage: false });

  // 2. FIRE overview reads the plan.
  await page.goto(`${BASE}/fire`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Your BTO flat · Sample Grove", { timeout: 20000 });
  const overviewCard = (await page.locator(".card", { hasText: "Your BTO flat · Sample Grove" }).innerText()).replace(/\s+/g, " ");
  log("Overview BTO card:", overviewCard.slice(0, 300));
  await page.screenshot({ path: path.join(OUT, "02-fire-overview.png"), fullPage: true });

  // 3. BTO & home view.
  await page.goto(`${BASE}/fire?view=home`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=BTO what-if", { timeout: 20000 });
  const age0 = await tileValue("Estimated FIRE age");
  const inst0 = await tileValue("Monthly instalment");
  const invest0 = await tileValue("Investing before → after keys");
  log("Home before:", { age0, inst0, invest0 });
  if (mortMatch && !inst0.includes(mortMatch[0].replace(/\.\d+/, "").replace("/mo", "").slice(0, 3))) {
    log("note: BTO tab shows", mortMatch[0], "FIRE tile shows", inst0);
  }
  await page.screenshot({ path: path.join(OUT, "03-fire-home.png"), fullPage: true });

  // 4. What-if: raise the price; every FIRE figure should follow without saving.
  const priceBox = page.getByLabel("Flat price", { exact: true });
  await priceBox.fill("950000");
  await priceBox.press("Tab");
  await page.waitForSelector("text=unsaved BTO changes", { timeout: 10000 });
  await page.waitForTimeout(800);
  const age1 = await tileValue("Estimated FIRE age");
  const inst1 = await tileValue("Monthly instalment");
  const invest1 = await tileValue("Investing before → after keys");
  log("Home after price → $950k:", { age1, inst1, invest1 });
  if (inst1 === inst0) fail("instalment did not change with the price");
  if (invest1 === invest0) fail("after-keys investing did not change with the price");
  await page.screenshot({ path: path.join(OUT, "04-fire-home-whatif.png"), fullPage: true });

  // 5. Tenure and rate.
  const tenure = page.getByLabel("Loan tenure", { exact: true });
  await tenure.fill("20");
  await tenure.press("Tab");
  await page.waitForTimeout(600);
  const inst2 = await tileValue("Monthly instalment");
  log("tenure 20 →", inst2);
  if (inst2 === inst1) fail("instalment did not change with tenure");

  // 6. Overview and CPF tab reflect the what-if too.
  await page.locator(".seg button", { hasText: /^Overview$/ }).click();
  await page.waitForTimeout(500);
  const ov = (await page.locator(".card", { hasText: "Your BTO flat · Sample Grove" }).innerText()).replace(/\s+/g, " ");
  log("Overview card with what-if:", ov.slice(0, 200));
  if (!ov.includes("$950k")) fail("overview card doesn't show the what-if price");

  // 7. Save to the BTO plan → writes the BTO planner's records.
  await page.getByRole("button", { name: "Save to BTO plan" }).first().click();
  await page.waitForSelector("text=unsaved BTO changes", { state: "detached", timeout: 10000 });
  log("saved");

  // 8. BTO tab now shows the saved price.
  await page.goto(`${BASE}/bto`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Sample Grove", { timeout: 20000 });
  const btoAfter = (await page.locator("main").innerText()).replace(/\s+/g, " ");
  if (!/950,000/.test(btoAfter)) fail("BTO tab doesn't show the saved price $950,000");
  else log("BTO tab shows $950,000 after saving from FIRE");
  await page.screenshot({ path: path.join(OUT, "05-bto-after.png"), fullPage: false });

  // 9. Back on FIRE (fresh load): saved plan, no draft.
  await page.goto(`${BASE}/fire?view=home`, { waitUntil: "networkidle" });
  await page.waitForSelector("text=BTO what-if", { timeout: 20000 });
  const inst3 = await tileValue("Monthly instalment");
  log("FIRE after reload:", inst3);
  if (inst3 !== inst2) fail(`FIRE after reload shows ${inst3}, expected ${inst2}`);
  log("scenario row:", await tableRow("Estimated FIRE age"));

  // 10. Minimum occupation period: on the timeline, and a sale can't be planned before it ends.
  const timeline = (await page.locator(".card", { hasText: "Purchase timeline" }).innerText()).replace(/\s+/g, " ");
  const mopLine = timeline.match(/Minimum occupation period ends [^·]*· age [\d.]+/)?.[0];
  if (!mopLine) fail("timeline doesn't show the end of the minimum occupation period");
  else log("timeline:", mopLine);
  await page.getByLabel("I plan to sell or downgrade and use the equity for retirement").check();
  await page.waitForSelector("text=/Not before the 10-year minimum occupation period ends/", { timeout: 10000 });
  log("sale settings respect the 10-year MOP");
  await page.screenshot({ path: path.join(OUT, "06-fire-home-mop.png"), fullPage: true });
  log("CPF row:", await tableRow("Withdrawable at 55"));

  const relevant = errors.filter((e) => !/favicon|Failed to load resource/.test(e));
  if (relevant.length) {
    log("console errors:", relevant.slice(0, 10));
  }
  await browser.close();
  log(process.exitCode ? "FAILED" : "PASSED");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
