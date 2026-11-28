import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, describeFields, queryData } from "../server/data.js";

const here = dirname(fileURLToPath(import.meta.url));
const ds = loadDataset(join(here, "..", "fixtures", "attendance.csv"));

const tmp = mkdtempSync(join(tmpdir(), "oncue-data-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
function csv(name, text) {
  const p = join(tmp, name);
  writeFileSync(p, text);
  return loadDataset(p);
}

// Every headline produced anywhere in this file is checked for length.
const headlines = [];
function q(args, dataset = ds) {
  const r = queryData(dataset, args);
  if (r.ok) headlines.push(r.headline);
  return r;
}
function ok(args, dataset = ds) {
  const r = q(args, dataset);
  assert.equal(r.ok, true, r.message);
  return r;
}
const bar = (r, label) => r.chart.bars.find((b) => b.label === label);
const labels = (r) => r.chart.bars.map((b) => b.label);

test("loadDataset reads the fixture", () => {
  assert.equal(ds.name, "attendance.csv");
  assert.equal(ds.sourceTitle, "attendance.csv");
  assert.deepEqual(ds.columns, [
    { name: "day", type: "category", values: ["Saturday", "Sunday"] },
    { name: "ticket_type", type: "category", values: ["Free", "Paid"] },
    { name: "registrations", type: "number" },
    { name: "check_ins", type: "number" },
  ]);
  assert.equal(ds.rows.length, 4);
  assert.deepEqual(ds.rows[0], { day: "Saturday", ticket_type: "Free", registrations: 100, check_ins: 60 });
});

test("describeFields lists metrics, groups and values", () => {
  assert.deepEqual(describeFields(ds), {
    metrics: ["registrations", "check_ins", "no_shows", "no_show_rate", "check_in_rate"],
    groups: ["day", "ticket_type"],
    values: { day: ["Saturday", "Sunday"], ticket_type: ["Free", "Paid"] },
  });
});

test("all days totals: 195 check-ins of 250 registrations", () => {
  const c = ok({ metric: "check_ins", groupBy: "none" });
  assert.equal(c.chart.bars.length, 1);
  assert.equal(c.chart.bars[0].label, "All");
  assert.equal(c.chart.bars[0].value, 195);
  assert.equal(c.chart.bars[0].numerator, 195);
  assert.equal(c.chart.bars[0].denominator, null);
  assert.equal(c.chart.bars[0].display, "195");
  assert.equal(c.chart.unit, "count");
  assert.equal(c.chart.metricLabel, "Check-ins");
  const r = ok({ metric: "registrations", groupBy: "none" });
  assert.equal(r.chart.bars[0].value, 250);
  assert.equal(r.chart.metricLabel, "Registrations");
  assert.deepEqual(r.resolved, { metric: "registrations", groupBy: "none", filters: {} });
});

test("total no-shows is 55, rate 22% from summed counts", () => {
  const n = ok({ metric: "no_shows", groupBy: "none" });
  assert.equal(n.chart.bars[0].value, 55);
  assert.equal(n.headline, "55 no-shows of 250 registrations");
  assert.equal(n.source, "attendance.csv · all days · registrations − check-ins");
  const r = ok({ metric: "no_show_rate", groupBy: "overall" });
  assert.equal(r.chart.bars[0].value, 22);
  assert.equal(r.chart.bars[0].numerator, 55);
  assert.equal(r.chart.bars[0].denominator, 250);
  assert.equal(r.headline, "22% no-show rate (55 of 250)");
});

test("no_show_rate by ticket type, all days", () => {
  const r = ok({ metric: "no_show_rate", groupBy: "ticket_type" });
  assert.deepEqual(bar(r, "Free"), { label: "Free", value: 30, numerator: 45, denominator: 150, display: "30%" });
  assert.deepEqual(bar(r, "Paid"), { label: "Paid", value: 10, numerator: 10, denominator: 100, display: "10%" });
  assert.equal(r.chart.metric, "no_show_rate");
  assert.equal(r.chart.metricLabel, "No-show rate");
  assert.equal(r.chart.unit, "percent");
  assert.deepEqual(r.chart.domain, [0, 100]);
  assert.equal(r.headline, "Free tickets miss more: 30% vs 10% for paid");
  assert.equal(r.source, "attendance.csv · all days · no-shows ÷ registrations");
  assert.deepEqual(r.resolved, { metric: "no_show_rate", groupBy: "ticket_type", filters: {} });
});

test("defaults: metric no_show_rate, groupBy ticket_type", () => {
  const r = ok({});
  assert.deepEqual(r.resolved, { metric: "no_show_rate", groupBy: "ticket_type", filters: {} });
  assert.equal(bar(r, "Free").value, 30);
  assert.equal(ok(undefined).resolved.metric, "no_show_rate");
});

test("Saturday filter", () => {
  const r = ok({ metric: "no_show_rate", groupBy: "ticket_type", filters: ["Saturday"] });
  assert.deepEqual(bar(r, "Free"), { label: "Free", value: 40, numerator: 40, denominator: 100, display: "40%" });
  assert.deepEqual(bar(r, "Paid"), { label: "Paid", value: 10, numerator: 8, denominator: 80, display: "10%" });
  assert.equal(r.headline, "Saturday: free tickets miss more, 40% vs 10% for paid");
  assert.equal(r.source, "attendance.csv · Saturday only · no-shows ÷ registrations");
  assert.deepEqual(r.resolved.filters, { day: "Saturday" });
});

test("Sunday filter ties at 10%", () => {
  const r = ok({ metric: "no_show_rate", groupBy: "ticket_type", filters: ["Sunday"] });
  assert.deepEqual(bar(r, "Free"), { label: "Free", value: 10, numerator: 5, denominator: 50, display: "10%" });
  assert.deepEqual(bar(r, "Paid"), { label: "Paid", value: 10, numerator: 2, denominator: 20, display: "10%" });
  assert.match(r.headline, /tie/);
  assert.match(r.headline, /Sunday/);
  assert.match(r.headline, /10%/);
});

test("no_shows by day gives counts 48 and 7", () => {
  const r = ok({ metric: "no_shows", groupBy: "day" });
  assert.equal(r.resolved.metric, "no_shows");
  assert.equal(r.chart.unit, "count");
  assert.equal(r.chart.metricLabel, "No-shows");
  assert.deepEqual(bar(r, "Saturday"), { label: "Saturday", value: 48, numerator: 48, denominator: null, display: "48" });
  assert.equal(bar(r, "Sunday").value, 7);
  assert.deepEqual(r.chart.domain, [0, 50]);
  assert.equal(r.headline, "Saturday: 48 no-shows vs 7 on Sunday");
});

test("percent domain and bar order never change with filters", () => {
  for (const filters of [undefined, [], ["Saturday"], ["Sunday"], { day: "Sunday" }]) {
    const r = ok({ metric: "no_show_rate", groupBy: "ticket_type", filters });
    assert.deepEqual(r.chart.domain, [0, 100]);
    assert.deepEqual(labels(r), ["Free", "Paid"]);
  }
});

test("count domain comes from unfiltered data", () => {
  const all = ok({ metric: "registrations", groupBy: "ticket_type" });
  const sun = ok({ metric: "registrations", groupBy: "ticket_type", filters: ["Sunday"] });
  assert.deepEqual(all.chart.domain, [0, 200]);
  assert.deepEqual(sun.chart.domain, all.chart.domain);
  assert.equal(bar(sun, "Free").value, 50);
  assert.deepEqual(labels(sun), ["Free", "Paid"]);
  const a = ok({ metric: "no_shows", groupBy: "none" });
  const b = ok({ metric: "no_shows", groupBy: "none", filters: ["Sunday"] });
  assert.deepEqual(a.chart.domain, [0, 100]);
  assert.deepEqual(b.chart.domain, a.chart.domain);
  assert.equal(b.chart.bars[0].value, 7);
});

test("bare no-shows across ticket types becomes the rate, unless a count is asked for", () => {
  assert.equal(ok({ metric: "no-shows", groupBy: "ticket type" }).resolved.metric, "no_show_rate");
  assert.equal(ok({ metric: "no shows", groupBy: "ticket_type" }).resolved.metric, "no_show_rate");
  assert.equal(ok({ metric: "missed" }).resolved.metric, "no_show_rate");
  const n = ok({ metric: "number of no-shows", groupBy: "ticket type" });
  assert.equal(n.resolved.metric, "no_shows");
  assert.equal(bar(n, "Free").value, 45);
  assert.equal(bar(n, "Paid").value, 10);
  assert.equal(ok({ metric: "how many no shows", groupBy: "tickets" }).resolved.metric, "no_shows");
  assert.equal(ok({ metric: "total no-shows", groupBy: "tickets" }).resolved.metric, "no_shows");
  assert.equal(ok({ metric: "no show count", groupBy: "tickets" }).resolved.metric, "no_shows");
  assert.equal(ok({ metric: "no-shows", groupBy: "none" }).resolved.metric, "no_shows");
  assert.equal(ok({ metric: "No-Shows", groupBy: "Day" }).resolved.metric, "no_shows");
});

test("metric aliases", () => {
  const cases = {
    "No-Shows": "no_show_rate", // default groupBy ticket_type → rate
    "didn't show": "no_show_rate",
    absent: "no_show_rate",
    "no show rate": "no_show_rate",
    "No-Show Rate": "no_show_rate",
    "missed rate": "no_show_rate",
    "percent no shows": "no_show_rate",
    "check ins": "check_ins",
    "checked in": "check_ins",
    attendance: "check_ins",
    attended: "check_ins",
    "showed up": "check_ins",
    "attendance rate": "check_in_rate",
    "Check-in rate": "check_in_rate",
    turnout: "check_in_rate",
    Registrations: "registrations",
    registered: "registrations",
    signups: "registrations",
    "sign ups": "registrations",
    CHECK_INS: "check_ins",
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.equal(ok({ metric: text }).resolved.metric, want, text);
  }
  assert.equal(ok({ metric: "check in rate" }).chart.metricLabel, "Check-in rate");
  const t = ok({ metric: "turnout" });
  assert.deepEqual(bar(t, "Free"), { label: "Free", value: 70, numerator: 105, denominator: 150, display: "70%" });
  assert.equal(t.source, "attendance.csv · all days · check-ins ÷ registrations");
});

test("groupBy aliases", () => {
  for (const g of ["ticket type", "Tickets", "ticket", "type", "free and paid", "Free vs Paid", "TICKET-TYPE"]) {
    assert.equal(ok({ groupBy: g }).resolved.groupBy, "ticket_type", g);
  }
  for (const g of ["day", "Days", "date"]) {
    const r = ok({ groupBy: g });
    assert.equal(r.resolved.groupBy, "day", g);
    assert.deepEqual(labels(r), ["Saturday", "Sunday"]);
  }
  for (const g of ["none", "total", "Overall"]) {
    const r = ok({ groupBy: g });
    assert.equal(r.resolved.groupBy, "none", g);
    assert.deepEqual(labels(r), ["All"]);
  }
});

test("filter aliases", () => {
  for (const f of [["saturday only"], ["Saturdays"], ["sat"], ["SATURDAY"], { day: "saturday" }, { Day: "Sat" }, "Saturday"]) {
    const r = ok({ filters: f });
    assert.deepEqual(r.resolved.filters, { day: "Saturday" }, JSON.stringify(f));
    assert.equal(bar(r, "Free").value, 40);
  }
  assert.deepEqual(ok({ filters: ["sun"] }).resolved.filters, { day: "Sunday" });
  for (const f of [["all"], ["all days"], ["everything"], ["both days"], ["none"], ["no filter"], [], null, {}]) {
    const r = ok({ filters: f });
    assert.deepEqual(r.resolved.filters, {}, JSON.stringify(f));
    assert.equal(bar(r, "Free").value, 30);
    assert.match(r.source, /all days/);
  }
  const free = ok({ metric: "no_shows", groupBy: "day", filters: ["free tickets"] });
  assert.deepEqual(free.resolved.filters, { ticket_type: "Free" });
  assert.equal(bar(free, "Saturday").value, 40);
  assert.equal(bar(free, "Sunday").value, 5);
  assert.deepEqual(free.chart.domain, [0, 50]);
  const paid = ok({ metric: "no_shows", groupBy: "day", filters: ["Paid tickets", "Saturday"] });
  assert.deepEqual(paid.resolved.filters, { ticket_type: "Paid", day: "Saturday" });
  assert.equal(bar(paid, "Saturday").value, 8);
});

test("a filter on the groupBy column keeps every bar", () => {
  const c = ok({ metric: "no_shows", groupBy: "day", filters: ["Saturday"] });
  assert.deepEqual(labels(c), ["Saturday", "Sunday"]);
  assert.equal(bar(c, "Saturday").value, 48);
  assert.equal(bar(c, "Sunday").value, 0);
  assert.equal(bar(c, "Sunday").display, "0");
  const r = ok({ metric: "no_show_rate", groupBy: "day", filters: ["Sunday"] });
  assert.deepEqual(labels(r), ["Saturday", "Sunday"]);
  assert.equal(bar(r, "Saturday").value, null);
  assert.equal(bar(r, "Saturday").display, "No registrations");
  assert.equal(bar(r, "Sunday").value, 10);
});

test("unknown filter word fails and lists the values", () => {
  const r = q({ metric: "no_show_rate", filters: ["Monday"] });
  assert.equal(r.ok, false);
  assert.match(r.message, /Monday/);
  assert.match(r.message, /Saturday/);
  assert.match(r.message, /Sunday/);
  assert.equal(q({ filters: { day: "Monday" } }).ok, false);
});

test("unknown metric fails, says it is not in this file, lists metrics", () => {
  const r = q({ metric: "revenue" });
  assert.equal(r.ok, false);
  assert.match(r.message, /revenue/);
  assert.match(r.message, /not in this file/);
  for (const m of ["registrations", "check_ins", "no_shows", "no_show_rate", "check_in_rate"]) {
    assert.ok(r.message.includes(m), m);
  }
});

test("unknown group fails and lists groups", () => {
  const r = q({ metric: "no_shows", groupBy: "country" });
  assert.equal(r.ok, false);
  assert.match(r.message, /country/);
  assert.match(r.message, /ticket_type/);
  assert.match(r.message, /day/);
});

test("CSV with quoted fields and CRLF parses", () => {
  const d = csv(
    "quoted.csv",
    '﻿"day","ticket_type","registrations","check_ins"\r\n' +
      '"Saturday","VIP, Gold",10,8\r\n' +
      ' Sunday ,"He said ""hi""", 5 ,5\r\n' +
      '"Sunday","VIP, Gold","1,200",600\r\n' +
      "\r\n",
  );
  assert.equal(d.name, "quoted.csv");
  assert.equal(d.rows.length, 3);
  assert.deepEqual(d.rows[0], { day: "Saturday", ticket_type: "VIP, Gold", registrations: 10, check_ins: 8 });
  assert.deepEqual(d.rows[1], { day: "Sunday", ticket_type: 'He said "hi"', registrations: 5, check_ins: 5 });
  assert.equal(d.rows[2].registrations, 1200);
  assert.deepEqual(d.columns[1], { name: "ticket_type", type: "category", values: ["VIP, Gold", 'He said "hi"'] });
  assert.equal(d.columns[2].type, "number");
  const r = ok({ metric: "registrations", groupBy: "none" }, d);
  assert.equal(r.chart.bars[0].display, "1,215");
  assert.deepEqual(r.chart.domain, [0, 2000]);
});

test("zero registrations gives 'No registrations', never NaN or Infinity", () => {
  const d = csv(
    "zero.csv",
    "day,ticket_type,registrations,check_ins\nSaturday,Free,100,60\nSaturday,VIP,0,0\n",
  );
  const r = ok({ metric: "no_show_rate", groupBy: "ticket_type" }, d);
  const vip = bar(r, "VIP");
  assert.equal(vip.value, null);
  assert.equal(vip.display, "No registrations");
  assert.equal(vip.denominator, 0);
  assert.match(r.headline, /No registrations/);
  assert.equal(bar(r, "Free").value, 40);
  assert.doesNotMatch(JSON.stringify(r), /NaN|Infinity/);

  const empty = csv("empty.csv", "day,ticket_type,registrations,check_ins\nSaturday,Free,0,0\n");
  for (const groupBy of ["none", "ticket_type", "day"]) {
    const e = ok({ metric: "check_in_rate", groupBy }, empty);
    assert.match(e.headline, /No registrations/);
    assert.equal(e.chart.bars[0].value, null);
    assert.doesNotMatch(JSON.stringify(e), /NaN|Infinity/);
    assert.deepEqual(e.chart.domain, [0, 100]);
  }
  const zc = ok({ metric: "no_shows", groupBy: "none" }, empty);
  assert.equal(zc.chart.bars[0].value, 0);
  assert.ok(zc.chart.domain[1] > 0);
});

test("rates round to one decimal and stay integers when whole", () => {
  const d = csv("thirds.csv", "day,ticket_type,registrations,check_ins\nSaturday,Free,3,2\nSaturday,Paid,7,7\n");
  const r = ok({ metric: "no_show_rate" }, d);
  assert.equal(bar(r, "Free").value, 33.3);
  assert.equal(bar(r, "Free").display, "33.3%");
  assert.equal(bar(r, "Paid").value, 0);
  assert.equal(bar(r, "Paid").display, "0%");
});

test("metrics are limited to what the columns allow", () => {
  const d = csv("regs.csv", "day,registrations\nSaturday,10\nSunday,5\n");
  assert.deepEqual(describeFields(d).metrics, ["registrations"]);
  assert.equal(q({ metric: "no_shows" }, d).ok, false);
  const r = ok({ metric: "registrations", groupBy: "day" }, d);
  assert.equal(bar(r, "Saturday").value, 10);
});

test("an exact canonical metric key is used as is", () => {
  const n = ok({ metric: "no_shows", groupBy: "ticket_type" });
  assert.equal(n.resolved.metric, "no_shows");
  assert.equal(n.chart.unit, "count");
  assert.equal(bar(n, "Free").value, 45);
  assert.equal(bar(n, "Paid").value, 10);
  const first = ok({ metric: "number of no-shows", groupBy: "ticket_type" });
  assert.equal(first.resolved.metric, "no_shows");
  const next = ok({ metric: first.resolved.metric, groupBy: first.resolved.groupBy, filters: ["Saturday"] });
  assert.equal(next.resolved.metric, "no_shows");
  assert.equal(next.chart.unit, "count");
  assert.equal(bar(next, "Free").value, 40);
  assert.equal(bar(next, "Paid").value, 8);
  // Natural wording still becomes the rate.
  for (const m of ["no-shows", "no shows", "missed", "No_Shows"]) {
    assert.equal(ok({ metric: m, groupBy: "ticket_type" }).resolved.metric, "no_show_rate", m);
  }
});

test("resolved round-trips for every metric, group and filter", () => {
  const metrics = [...describeFields(ds).metrics, "no-shows", "number of no-shows", "turnout", "how many people checked in"];
  for (const metric of metrics) {
    for (const groupBy of ["ticket_type", "day", "none"]) {
      for (const filters of [undefined, ["Saturday"], ["Sunday", "Paid"]]) {
        const first = ok({ metric, groupBy, filters });
        const again = ok(first.resolved);
        assert.deepEqual(again, first, `${metric} / ${groupBy} / ${JSON.stringify(filters)}`);
        const followUp = ok({ metric: first.resolved.metric, groupBy: first.resolved.groupBy, filters: ["Saturday"] });
        assert.equal(followUp.resolved.metric, first.resolved.metric);
        assert.equal(followUp.chart.unit, first.chart.unit);
        assert.deepEqual(ok(followUp.resolved), followUp);
      }
    }
  }
});

test("a metric phrased as a longer phrase resolves", () => {
  const a = ok({ metric: "no-show rate by ticket type" });
  assert.deepEqual(a.resolved, { metric: "no_show_rate", groupBy: "ticket_type", filters: {} });
  assert.equal(bar(a, "Free").value, 30);
  assert.equal(ok({ metric: "no-show rate by day" }).resolved.groupBy, "day");
  assert.equal(ok({ metric: "no-show rate for each day" }).resolved.groupBy, "day");
  // An explicit groupBy wins over the tail of the metric.
  assert.equal(ok({ metric: "no-show rate by ticket type", groupBy: "day" }).resolved.groupBy, "day");

  const c = ok({ metric: "how many people checked in", groupBy: "none" });
  assert.equal(c.resolved.metric, "check_ins");
  assert.equal(c.chart.bars[0].value, 195);

  const n = ok({ metric: "no shows count by ticket type" });
  assert.deepEqual(n.resolved, { metric: "no_shows", groupBy: "ticket_type", filters: {} });
  assert.equal(bar(n, "Free").value, 45);
  assert.equal(bar(n, "Paid").value, 10);
  // Without a count word the usual swap to the rate applies.
  assert.equal(ok({ metric: "no shows by ticket type" }).resolved.metric, "no_show_rate");

  const cases = {
    "percentage of people who did not show up": "no_show_rate",
    "share of registrations that checked in": "check_in_rate",
    "how many registered": "registrations",
    "number of people who registered on Saturday": "registrations",
    "what percent of people checked in": "check_in_rate",
    "the no show rate": "no_show_rate",
    "show me the no-show rate": "no_show_rate",
    "% of no-shows": "no_show_rate",
    "no_show_rate_by_ticket_type": "no_show_rate",
    "check-ins per registration": "check_in_rate",
    "average no-show rate by ticket type": "no_show_rate",
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.equal(ok({ metric: text }).resolved.metric, want, text);
  }
  const sat = ok({ metric: "number of people who registered on Saturday", groupBy: "none" });
  assert.deepEqual(sat.resolved, { metric: "registrations", groupBy: "none", filters: { day: "Saturday" } });
  assert.equal(sat.chart.bars[0].value, 180);
  // Filters that were given win over a mention inside the metric.
  const sun = ok({ metric: "number of people who registered on Saturday", groupBy: "none", filters: ["Sunday"] });
  assert.deepEqual(sun.resolved.filters, { day: "Sunday" });
});

test("negations mean no-shows, never check-ins", () => {
  const counts = [
    "how many people did not show", "how many didn't show up", "number of people who did not attend",
    "how many people didn't check in", "total who never showed up", "count of people who were not checked in",
  ];
  for (const text of counts) {
    const r = ok({ metric: text, groupBy: "none" });
    assert.equal(r.resolved.metric, "no_shows", text);
    assert.equal(r.chart.bars[0].value, 55, text);
  }
  for (const text of ["percentage of people who didn't show up", "share of registrations that did not attend", "percent who did not check in"]) {
    assert.equal(ok({ metric: text }).resolved.metric, "no_show_rate", text);
  }
  // A negation that is not about attendance cannot be answered.
  assert.equal(q({ metric: "registrations not on Saturday" }).ok, false);
});

test("something genuinely absent still fails and lists the metrics", () => {
  const absent = [
    "revenue", "ticket price", "average age", "profit by day", "revenue per registration",
    "average age of attendees", "ticket price for registered people", "refunds on Saturday",
    "percentage of registrations", "ticket sales",
  ];
  for (const text of absent) {
    const r = q({ metric: text });
    assert.equal(r.ok, false, text);
    assert.ok(r.message.includes(`"${text}" is not in this file`), r.message);
    for (const m of ["registrations", "check_ins", "no_shows", "no_show_rate", "check_in_rate"]) {
      assert.ok(r.message.includes(m), m);
    }
  }
});

test("groupBy phrases", () => {
  const tickets = [
    "by ticket type", "ticket", "free versus paid", "free vs paid tickets", "free vs. paid", "per ticket type",
    "each ticket type", "grouped by ticket type", "type of ticket", "ticket_type",
  ];
  for (const g of tickets) assert.equal(ok({ groupBy: g }).resolved.groupBy, "ticket_type", g);
  const days = ["per day", "each day", "by day", "day of the week", "Saturday vs Sunday", "Saturday and Sunday", "sat vs sun", "for each day"];
  for (const g of days) assert.equal(ok({ groupBy: g }).resolved.groupBy, "day", g);
  for (const g of ["no grouping", "overall total", "all together"]) assert.equal(ok({ groupBy: g }).resolved.groupBy, "none", g);
  for (const g of ["country", "by country", "ticket type and country", "Saturday", "Monday vs Tuesday"]) {
    const r = q({ groupBy: g });
    assert.equal(r.ok, false, g);
    assert.match(r.message, /Available groups: day, ticket_type, none/);
  }
});

test("filter phrases", () => {
  const saturday = [
    ["day: Saturday"], ["on Saturday"], ["Saturday only"], ["just Saturday"], ["only on Saturday"], "day=Saturday",
    ["Saturday", "the whole weekend"], [{ day: "Saturday" }], { day: "on Saturday" }, ["for Saturday"],
  ];
  for (const f of saturday) {
    assert.deepEqual(ok({ filters: f }).resolved.filters, { day: "Saturday" }, JSON.stringify(f));
  }
  for (const f of [["the free tickets"], ["free ticket holders"], ["ticket type: free"], { "ticket type": "the free tickets" }]) {
    assert.deepEqual(ok({ groupBy: "day", filters: f }).resolved.filters, { ticket_type: "Free" }, JSON.stringify(f));
  }
  assert.deepEqual(ok({ groupBy: "day", filters: ["paid ticket holders"] }).resolved.filters, { ticket_type: "Paid" });
  const none = [
    ["weekend"], ["the whole weekend"], ["both days"], ["free vs paid"], ["free and paid"], ["Saturday and Sunday"],
    "the whole weekend", { day: "both days" }, { day: "weekend" }, { ticket_type: "free and paid" }, ["all tickets"],
  ];
  for (const f of none) {
    const r = ok({ filters: f });
    assert.deepEqual(r.resolved.filters, {}, JSON.stringify(f));
    assert.equal(bar(r, "Free").value, 30);
  }
  const mixed = ok({ metric: "no_shows", groupBy: "none", filters: ["on Saturday", "the free tickets", "free vs paid"] });
  assert.deepEqual(mixed.resolved.filters, { day: "Saturday" });
  const both = ok({ metric: "no_shows", groupBy: "none", filters: ["just Sunday", "paid ticket holders", "weekend"] });
  assert.deepEqual(both.resolved.filters, { day: "Sunday", ticket_type: "Paid" });
  const two = ok({ metric: "no_shows", groupBy: "none", filters: ["day: Sunday", "the paid tickets"] });
  assert.deepEqual(two.resolved.filters, { day: "Sunday", ticket_type: "Paid" });
  assert.equal(two.chart.bars[0].value, 2);
  assert.deepEqual(ok({ groupBy: "none", filters: "Saturday, paid" }).resolved.filters, { day: "Saturday", ticket_type: "Paid" });
});

test("a filter word that matches nothing still fails, naming the word", () => {
  const cases = [
    [["Monday"], "Monday"], [["VIP"], "VIP"], [["on Monday"], "Monday"], [["the VIP tickets"], "VIP"],
    [["Saturday", "VIP ticket holders"], "VIP"], [["day: Monday"], "Monday"], [{ day: "Monday only" }, "Monday"],
    [["not Saturday"], "not"], [["day: Free"], "Free"],
  ];
  for (const [filters, word] of cases) {
    const r = q({ filters });
    assert.equal(r.ok, false, JSON.stringify(filters));
    assert.ok(r.message.startsWith(`"${word}" is not in this file. Available values: `), r.message);
    assert.match(r.message, /Saturday, Sunday/);
  }
  assert.match(q({ filters: ["VIP"] }).message, /Saturday, Sunday, Free, Paid/);
});

test("weekend only means every day when the file has nothing but weekend days", () => {
  const d = csv("three.csv", "day,registrations,check_ins\nFriday,10,5\nSaturday,10,8\nSunday,10,9\n");
  assert.equal(q({ groupBy: "none", filters: ["weekend"] }, d).ok, false);
  assert.deepEqual(ok({ groupBy: "none", filters: ["Friday only"] }, d).resolved.filters, { day: "Friday" });
});

test("every headline is at most 70 characters", () => {
  // Sweep every metric × group × filter combination on the fixture as well.
  const f = describeFields(ds);
  const filterSets = [[], ["Saturday"], ["Sunday"], ["Free"], ["Paid"], ["Saturday", "Paid"], ["Sunday", "Free"]];
  for (const metric of [...f.metrics, "number of no-shows"]) {
    for (const groupBy of [...f.groups, "none"]) {
      for (const filters of filterSets) ok({ metric, groupBy, filters });
    }
  }
  assert.ok(headlines.length > 100);
  for (const h of headlines) {
    assert.equal(typeof h, "string");
    assert.ok(h.length > 0);
    assert.ok(h.length <= 70, `${h.length} chars: ${h}`);
    assert.doesNotMatch(h, /NaN|Infinity|undefined|null/);
  }
});
