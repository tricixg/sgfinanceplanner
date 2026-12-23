/** 101: who may call the functions behind access rules and triggers. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDb, createUser, type TestDb } from "./test-db";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

it("no elevated function in the public schema can be called while signed out", async () => {
  const rows = await db.query(
    `select proname from pg_proc
      where pronamespace = 'public'::regnamespace and prosecdef
        and has_function_privilege('anon', oid, 'execute')`
  );
  expect(rows).toEqual([]);
});

it("signed-in users still see their household and shared pools, and the member limit still runs", async () => {
  const [a, b, c] = [await createUser(db), await createUser(db), await createUser(db)];
  await db.asUser(a, "select create_solo_household()");
  const [{ id: hid }] = await db.asUser(a, "select my_household_id() as id");
  expect(await db.asUser(a, "select id from households")).toEqual([{ id: hid }]);
  await db.query("insert into savings_pools (household_id, name) values ($1, 'Trip')", [hid]);
  expect(await db.asUser(a, "select name from savings_pools")).toEqual([{ name: "Trip" }]);
  expect(await db.asUser(b, "select name from savings_pools")).toEqual([]);

  const add = "insert into household_members (household_id, user_id, role) values ($1, $2, 'member')";
  await db.query(add, [hid, b]);
  await expect(db.query(add, [hid, c])).rejects.toThrow("household_full");
});

it("the signed-out health check query still works", async () => {
  await db.exec(
    "begin; set local role anon; select count(*) from user_finance_profile; commit;"
  );
});
