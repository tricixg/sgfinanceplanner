// Minimal Supabase stand-in for perf measurement: fake auth user, empty tables,
// injected latency per call. Logs every call so we can count round-trips.
const http = require("http");
const fs = require("fs");
const crypto = require("crypto");

const LATENCY = Number(process.env.MOCK_LATENCY_MS || 100);
const LOG = process.env.MOCK_LOG || "/dev/null";
const USER = {
  id: "00000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "perf@example.com",
  app_metadata: {},
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
};
function tokenIsValid(authorization) {
  try {
    const f = require("path").join(__dirname, "keypair.json");
    if (!fs.existsSync(f)) return true; // no key material: accept anything (legacy behaviour)
    const token = String(authorization || "").replace(/^Bearer /i, "");
    const [h, b, sig] = token.split(".");
    if (!h || !b || !sig) return false;
    const pub = crypto.createPublicKey({ key: JSON.parse(fs.readFileSync(f, "utf8")).public, format: "jwk" });
    const ok = crypto.verify("sha256", Buffer.from(`${h}.${b}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"));
    return ok && JSON.parse(Buffer.from(b, "base64url").toString()).exp > Date.now() / 1000;
  } catch {
    return false;
  }
}
let counter = 0;
// household_members is seeded with the user's membership so ensureUserHousehold() takes the
// common "already has a household" path (1 read) instead of the first-sign-in create path
// (read + rpc + 2 inserts). Set MOCK_NO_HOUSEHOLD=1 to measure the first-sign-in path.
const HOUSEHOLD_ID = "11111111-1111-4111-8111-111111111111";
const store = process.env.MOCK_NO_HOUSEHOLD
  ? {}
  : {
      household_members: [{ household_id: HOUSEHOLD_ID, user_id: USER.id, role: "owner", joined_at: "2026-01-01T00:00:00Z" }],
      // an already-migrated (v2) user, so /api/state takes the common prefs-only path
      dashboard_state: [{ user_id: USER.id, data: { prefs: {}, _migrated_v2: true }, updated_at: "2026-01-01T00:00:00Z" }],
    };
// MOCK_SEED_BTO=1: a made-up BTO plan, CPF balances and FIRE inputs for fire-bto-e2e.js (no real data).
if (process.env.MOCK_SEED_BTO && !process.env.MOCK_NO_HOUSEHOLD) {
  store.dashboard_state[0].data.prefs = { firePlanner: { retirementAge: 50, monthlyContribution: 2500, manualAnnualExpenses: 48000 } };
  store.user_finance_profile = [{
    user_id: USER.id, monthly_sal: 7000, salary_credit_day: 25, date_of_birth: "1994-03-15",
    oa: 60000, sa: 35000, ma: 30000, moo: 0, margin: 0, cash: 0, cc_debt: 0, cashflow_start_ym: "",
    bto_planner: { tSal: 7000, pSal: 4000, pOA: 40000, tOaGrowthMode: "salary", pOaGrowthMode: "salary" },
    miles_planner: {},
  }];
  store.household_bto_planner = [{
    household_id: HOUSEHOLD_ID,
    data: { projectName: "Sample Grove", price: 810000, rate: 2.6, tenure: 25, yrsToKeys: 4, applicationYm: "2026-06",
      monthsToAFL: 9, optionFee: 2000, legalFee: 650, staggered: false, maxLoanEligible: 0,
      bookingDateActual: "2026-10-20", aflDateActual: "", keysDateActual: "", keysDateLatest: "",
      loanAtKeys: "hdb", bankRate: 2.8, bankTenure: 30, mopYears: 10, queueNumber: 0, queueTotal: 0,
      schemes: { ehg: { enabled: true, amountOverride: null } } },
  }];
}
const STATEFUL = new Set(["income_categories", "household_members", "dashboard_state", "user_finance_profile", "household_bto_planner"]);
// One row per user/household: writes (upserts) replace it, so a saved change reads back.
const SINGLE_ROW = new Set(["dashboard_state", "user_finance_profile", "household_bto_planner"]);
let inflight = 0;
let maxInflight = 0;
// Every call (start time, method, path) since the last reset, so a client can compute the
// number of Auth calls, DB calls and the sequential depth of a request.
let calls = [];

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (!req.url.startsWith("/__stats")) counter++;
    inflight++;
    maxInflight = Math.max(maxInflight, inflight);
    const t0 = Date.now();
    setTimeout(() => {
      inflight--;
      const url = new URL(req.url, "http://x");
      fs.appendFileSync(LOG, `${t0} ${req.method} ${url.pathname}${url.search.slice(0, 120)}\n`);
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/__stats") {
        const out = { counter, maxInflight, calls };
        if (url.searchParams.get("reset")) { counter = 0; maxInflight = 0; calls = []; }
        return res.end(JSON.stringify(out));
      }
      if (!url.pathname.startsWith("/__")) calls.push({ t0, method: req.method, path: url.pathname });
      if (url.pathname === "/auth/v1/.well-known/jwks.json") {
        const f = require("path").join(__dirname, "keypair.json");
        const keys = fs.existsSync(f) ? [JSON.parse(fs.readFileSync(f, "utf8")).public] : [];
        return res.end(JSON.stringify({ keys }));
      }
      if (url.pathname.startsWith("/auth/v1/user")) {
        // MOCK_AUTH_REJECT=1: every token is rejected, like an expired/revoked/forged session.
        if (process.env.MOCK_AUTH_REJECT) {
          res.statusCode = 401;
          return res.end(JSON.stringify({ code: 401, error_code: "bad_jwt", msg: "invalid JWT" }));
        }
        // Like the real Auth server: the bearer token's signature (against keypair.json) and
        // expiry must check out, otherwise 401.
        if (!tokenIsValid(req.headers["authorization"])) {
          res.statusCode = 401;
          return res.end(JSON.stringify({ code: 401, error_code: "bad_jwt", msg: "invalid JWT" }));
        }
        return res.end(JSON.stringify(USER));
      }
      if (url.pathname.startsWith("/auth/v1/")) return res.end(JSON.stringify({}));
      const accept = String(req.headers["accept"] || "");
      const wantsObject = accept.includes("vnd.pgrst.object");
      const prefer = String(req.headers["prefer"] || "");
      if (req.method === "HEAD") { res.setHeader("Content-Range", "*/0"); return res.end(); }
      if (req.method === "GET") {
        if (prefer.includes("count=")) res.setHeader("Content-Range", "*/0");
        const tblObj = url.pathname.split("/").pop();
        if (wantsObject && STATEFUL.has(tblObj) && (store[tblObj] || []).length) {
          return res.end(JSON.stringify(store[tblObj][0]));
        }
        if (wantsObject) {
          res.statusCode = 406;
          return res.end(JSON.stringify({ code: "PGRST116", message: "no rows", details: "", hint: null }));
        }
        const tbl = url.pathname.split("/").pop();
        return res.end(JSON.stringify(STATEFUL.has(tbl) ? (store[tbl] || []) : []));
      }
      // writes: echo body with id
      let parsed = {};
      try { parsed = JSON.parse(body || "{}"); } catch {}
      const rows = (Array.isArray(parsed) ? parsed : [parsed]).map((r) => ({
        id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r,
      }));
      const tblW = url.pathname.split("/").pop();
      if (SINGLE_ROW.has(tblW) && (req.method === "POST" || req.method === "PATCH")) {
        store[tblW] = [{ ...((store[tblW] || [])[0] || {}), ...rows[0] }];
      } else if (STATEFUL.has(tblW) && req.method === "POST") store[tblW] = (store[tblW] || []).concat(rows);
      if (req.method === "DELETE") return res.end(wantsObject ? "{}" : "[]");
      return res.end(JSON.stringify(wantsObject ? rows[0] : rows));
    }, LATENCY);
  });
});
server.listen(54321, "127.0.0.1", () => console.log("mock supabase on 54321, latency", LATENCY));
