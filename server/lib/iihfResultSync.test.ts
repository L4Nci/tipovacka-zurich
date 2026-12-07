import assert from "node:assert/strict";
import test from "node:test";
import { decideIihfWrites, normalizeTeam, parseIihfEvents, type IihfLocalMatch, type IihfParticipant } from "./iihfResultSync.ts";

const participants: IihfParticipant[] = [
  { id: "hockey-iihf-cze", name: "Czechia", short_name: "CZE" },
  { id: "hockey-iihf-usa", name: "USA", short_name: "USA" },
  { id: "hockey-iihf-can", name: "Canada", short_name: "CAN" },
  { id: "hockey-iihf-svk", name: "Slovakia", short_name: "SVK" }
];
const local = (id: string, home: string, away: string, start: string, extra: Partial<IihfLocalMatch> = {}): IihfLocalMatch => ({
  id, home_participant_id: home, away_participant_id: away, start_time_utc: start,
  status: "scheduled", home_score: null, away_score: null, ...extra
});
const matches = [
  local("g1", "hockey-iihf-cze", "hockey-iihf-usa", "2027-05-15T18:20:00Z"),
  local("g2", "hockey-iihf-can", "hockey-iihf-svk", "2027-05-16T14:20:00Z")
];
const event = (over: Record<string, unknown>) => ({
  idEvent: "1", strHomeTeam: "Czech Republic", strAwayTeam: "United States", strTimestamp: "2027-05-15T18:20:00",
  intHomeScore: "3", intAwayScore: "2", strStatus: "Match Finished", ...over
});
const after = new Date("2027-05-16T00:00:00Z");

test("team aliases map TheSportsDB names to ours", () => {
  assert.equal(normalizeTeam("Czech Republic"), "czechia");
  assert.equal(normalizeTeam(" United  States "), "usa");
});

test("a finished game with a decisive score is written", () => {
  const out = decideIihfWrites(parseIihfEvents({ events: [event({})] }), matches, participants, after);
  assert.deepEqual(out, [{ action: "write", matchId: "g1", eventId: "1", home: 3, away: 2 }]);
});

test("draw, unfinished, missing score and too early are never written", () => {
  const cases: [Record<string, unknown>, string, Date][] = [
    [{ intHomeScore: "2", intAwayScore: "2" }, "draw_needs_review", after],
    [{ strStatus: "Not Started" }, "not_finished", after],
    [{ intHomeScore: null, intAwayScore: null }, "no_score", after],
    [{}, "too_early", new Date("2027-05-15T19:00:00Z")]
  ];
  for (const [over, reason, now] of cases) {
    const [decision] = decideIihfWrites(parseIihfEvents({ events: [event(over)] }), matches, participants, now);
    assert.equal(decision.action, "skip");
    assert.equal((decision as { reason: string }).reason, reason);
  }
});

test("unknown team or wrong date is not matched", () => {
  const unknown = decideIihfWrites(parseIihfEvents({ events: [event({ strHomeTeam: "Narnia" })] }), matches, participants, after);
  assert.equal((unknown[0] as { reason: string }).reason, "no_local_match");
  const wrongDay = decideIihfWrites(parseIihfEvents({ events: [event({ strTimestamp: "2027-05-20T18:20:00" })] }), matches, participants, new Date("2027-05-21T00:00:00Z"));
  assert.equal((wrongDay[0] as { reason: string }).reason, "no_local_match");
});

test("an existing result is never overwritten", () => {
  const done = [local("g1", "hockey-iihf-cze", "hockey-iihf-usa", "2027-05-15T18:20:00Z", { status: "finished", home_score: 3, away_score: 2 })];
  const same = decideIihfWrites(parseIihfEvents({ events: [event({})] }), done, participants, after);
  assert.equal((same[0] as { reason: string }).reason, "already_applied");
  const different = decideIihfWrites(parseIihfEvents({ events: [event({ intHomeScore: "1", intAwayScore: "4" })] }), done, participants, after);
  assert.equal((different[0] as { reason: string }).reason, "conflict_with_existing_result");
});

test("the same local match is not written twice from duplicate events", () => {
  const events = parseIihfEvents({ events: [event({}), event({ idEvent: "2" })] });
  const out = decideIihfWrites(events, matches, participants, after);
  assert.equal(out.filter(item => item.action === "write").length, 1);
  assert.equal((out[1] as { reason: string }).reason, "duplicate_event");
});
