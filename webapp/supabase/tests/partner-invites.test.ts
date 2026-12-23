/** 066 and 095: partner invites, as signed-in users under row-level security. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, type Row, type TestDb } from "./test-db";

let db: TestDb;
let inviter: string;
let invitee: string;
let other: string;
let invite: string;
let home: string;
let otherHome: string;

/** One statement as a user whose token carries their email, like a real Supabase session. */
async function as(userId: string, sql: string, params: unknown[] = []): Promise<Row[]> {
  const [{ email }] = await db.query<{ email: string }>("select email from auth.users where id = $1", [userId]);
  await db.query("update test_claims set claims = $1", [JSON.stringify({ sub: userId, email })]);
  return db.asUser(userId, sql, params);
}
const inviteRow = async () =>
  (await db.query("select household_id, inviter_id, invitee_email, status from partner_invites where id = $1", [invite]))[0];
const homeOf = async (u: string) =>
  (await db.query("select household_id from household_members where user_id = $1", [u]))[0]?.household_id;

beforeAll(async () => {
  db = await createTestDb();
  // asUser only sets the user id, so serve the email claim from a table for this database.
  await db.exec(`
    create table test_claims (claims jsonb);
    insert into test_claims values ('{}');
    grant select on test_claims to authenticated;
    create or replace function auth.jwt() returns jsonb language sql stable security definer
      as $$ select claims from public.test_claims $$;
  `);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  [inviter, invitee, other] = [await createUser(db), await createUser(db), await createUser(db)];
  for (const u of [inviter, invitee, other]) await as(u, "select create_solo_household()");
  home = String(await homeOf(inviter));
  otherHome = String(await homeOf(other));
  const rows = await as(
    inviter,
    `insert into partner_invites (household_id, inviter_id, invitee_email, status)
     select $1, $2, $3, 'pending' returning id`,
    [home, inviter, (await db.query("select email from auth.users where id = $1", [invitee]))[0].email]
  );
  invite = String(rows[0].id);
});

describe("partner invites", () => {
  it("the invitee can read a pending invite but not change any part of it", async () => {
    expect(await as(invitee, "select id from partner_invites where id = $1", [invite])).toHaveLength(1);
    const before = await inviteRow();
    for (const [col, val] of [
      ["household_id", otherHome],
      ["inviter_id", other],
      ["status", "accepted"],
    ]) {
      expect(
        await as(invitee, `update partner_invites set ${col} = $1 where id = $2 returning id`, [val, invite])
      ).toHaveLength(0);
    }
    expect(await inviteRow()).toEqual(before);
  });

  it("the invitee can decline once", async () => {
    await as(invitee, "select decline_partner_invite($1)", [invite]);
    expect((await inviteRow()).status).toBe("declined");
    await expect(as(invitee, "select decline_partner_invite($1)", [invite])).rejects.toThrow("invite_not_found");
  });

  it("nobody else can decline it", async () => {
    await expect(as(other, "select decline_partner_invite($1)", [invite])).rejects.toThrow("invite_not_found");
    expect((await inviteRow()).status).toBe("pending");
  });

  it("the invitee can still accept, and joins the inviter's household", async () => {
    await as(invitee, "select accept_partner_invite($1)", [invite]);
    expect(await homeOf(invitee)).toBe(home);
    expect((await inviteRow()).status).toBe("accepted");
  });

  it("the inviter can still cancel, but not point the invite at another household", async () => {
    await expect(
      as(inviter, "update partner_invites set household_id = $1 where id = $2", [otherHome, invite])
    ).rejects.toThrow(/row-level security/);
    await as(inviter, "update partner_invites set status = 'cancelled' where id = $1", [invite]);
    expect((await inviteRow()).status).toBe("cancelled");
  });
});
