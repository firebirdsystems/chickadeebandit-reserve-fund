import { beforeEach, describe, it, expect } from "vitest";
import {
  fmtDollars, toCents, centsInput,
  fundFromRow, manualTxFromRow, projectFromRow, importedTxFromRow,
  fundTotalsFromSums, transactionsForFund, fundBalance, adjustFundTotal, openingBalance,
  runningPoints, projectedPoints, monthLabel, sourceLabel, axisDollars, chartLegend,
  fundFormValid, txFormValid, projectFormValid, signedAmount,
  insertFund, updateFund, insertTx, insertProject,
  fundsListProjection, transactionRecordedPayload, projectPlannedPayload,
} from "../src/logic.js";

describe("where a transaction came from", () => {
  it("tells dues paid in from dues taken back, and both from the board's own entries", () => {
    expect(sourceLabel({ source: "dues-contributions", reversal: false })).toBe("Dues");
    expect(sourceLabel({ source: "dues-contributions", reversal: true })).toBe("Dues reversal");
    expect(sourceLabel({ source: "another-app", reversal: true })).toBe("Reversal");
    expect(sourceLabel({ amountCents: 500 })).toBe("Manual");
  });
});

describe("money", () => {
  it("groups thousands and puts a minus before the dollar sign", () => {
    expect(fmtDollars(123456789)).toBe("$1,234,567.89");
    expect(fmtDollars(100000)).toBe("$1,000.00");
    expect(fmtDollars(99999)).toBe("$999.99");
    expect(fmtDollars(-250)).toBe("−$2.50");
    expect(fmtDollars(0)).toBe("$0.00");
    expect(fmtDollars(null)).toBe("$0.00");
  });

  it("reads typed dollars as whole cents, free of floating-point drift", () => {
    expect(toCents("19.99")).toBe(1999); // 19.99 * 100 is 1998.9999…
    expect(toCents("0")).toBe(0);
    expect(toCents("abc")).toBeNaN();
    expect(toCents("Infinity")).toBeNaN();
  });

  it("fills an amount box with two decimals", () => {
    expect(centsInput(8000050)).toBe("80000.50");
    expect(centsInput(null)).toBe("0.00");
  });
});

describe("stored rows", () => {
  it("reads a fund, archived or not", () => {
    const row = { id: "roof", name: "Roof", description: "By 2030", goal_cents: 8000000, monthly_rate_cents: 50000, archived: 1, created_at: "2026-01-01T00:00:00Z" };
    expect(fundFromRow(row)).toEqual({ id: "roof", name: "Roof", description: "By 2030", goalCents: 8000000, monthlyContributionRateCents: 50000, archived: true, createdAt: "2026-01-01T00:00:00Z" });
    expect(fundFromRow({ id: "pool", name: "Pool", archived: 0 })).toMatchObject({ description: "", goalCents: 0, monthlyContributionRateCents: 0, archived: false });
  });

  it("reads a transaction the board entered", () => {
    expect(manualTxFromRow({ id: "t1", fund_id: "roof", amount_cents: -2500, description: "Repair", date: "2026-03-01", created_by: "ana" }))
      .toEqual({ id: "t1", fundId: "roof", amountCents: -2500, description: "Repair", date: "2026-03-01", createdBy: "ana" });
    expect(manualTxFromRow({ id: "t1" }).description).toBe("");
  });

  it("reads a transaction another app posted, and whether it takes one back", () => {
    const row = { id: "i1", fund_id: "roof", amount_cents: 6000, description: "Dues", effective_date: "2026-03-02", source_app_id: "dues-contributions", operation: "payment" };
    expect(importedTxFromRow(row)).toEqual({ id: "i1", fundId: "roof", amountCents: 6000, description: "Dues", date: "2026-03-02", source: "dues-contributions", operation: "payment", reversal: false });
    expect(importedTxFromRow({ ...row, amount_cents: -6000, operation: "reversal" })).toMatchObject({ amountCents: -6000, reversal: true });
    expect(importedTxFromRow({ id: "i2" }).description).toBe("");
  });

  it("reads a project", () => {
    expect(projectFromRow({ id: "p1", fund_id: "roof", name: "New roof", estimated_cost_cents: 8000000, planned_year: 2030 }))
      .toEqual({ id: "p1", fundId: "roof", name: "New roof", estimatedCostCents: 8000000, plannedYear: 2030 });
    expect(projectFromRow({ id: "p2" })).toMatchObject({ estimatedCostCents: 0, plannedYear: 0 });
  });
});

describe("balances", () => {
  // The roof fund holds $1,000 in all; only the last $300 of its history is loaded.
  let totals, ledgers, roofTx;
  beforeEach(() => {
    totals = fundTotalsFromSums(
      [{ fund_id: "roof", total_cents: 70000 }, { fund_id: "pool", total_cents: 500 }],
      [{ fund_id: "roof", total_cents: 30000 }],
    );
    ledgers = {
      manualTx: [
        { id: "m2", fundId: "roof", amountCents: -5000, date: "2026-03-10" },
        { id: "m1", fundId: "roof", amountCents: 5000, date: "2026-02-10" },
        { id: "m3", fundId: "pool", amountCents: 500, date: "2026-02-20" },
      ],
      importedTx: [
        { id: "i1", fundId: "roof", amountCents: 30000, date: "2026-03-01" },
        { id: "i2", fundId: "gym", amountCents: 1, date: "2026-03-01" },
      ],
    };
    roofTx = transactionsForFund(ledgers, "roof");
  });

  it("adds both ledgers' sums per fund, and takes a missing ledger as empty", () => {
    expect([...totals]).toEqual([["roof", 100000], ["pool", 500]]);
    expect([...fundTotalsFromSums(undefined, [{ fund_id: "roof", total_cents: null }])]).toEqual([["roof", 0]]);
  });

  it("lists one fund's transactions from both ledgers, oldest first", () => {
    expect(roofTx.map(t => t.id)).toEqual(["m1", "i1", "m2"]);
  });

  it("takes the balance from the whole ledger, not from the rows on screen", () => {
    expect(fundBalance(totals, "roof", roofTx)).toBe(100000);
    expect(fundBalance(new Map(), "roof", roofTx)).toBe(30000); // the demo has no totals
    expect(fundBalance(new Map([["roof", 0]]), "roof", roofTx)).toBe(0);
  });

  it("carries forward what the fund held before the oldest row on screen", () => {
    expect(openingBalance(totals, "roof", roofTx)).toBe(70000);
    expect(openingBalance(totals, "pool", transactionsForFund(ledgers, "pool"))).toBe(0);
  });

  it("runs from the carried balance to the fund's real one", () => {
    expect(runningPoints(roofTx, 70000)).toEqual([
      { d: "2026-02-10", b: 75000 }, { d: "2026-03-01", b: 105000 }, { d: "2026-03-10", b: 100000 },
    ]);
  });

  it("moves the total with a transaction just written or deleted", () => {
    adjustFundTotal(totals, "roof", -2500);
    expect(totals.get("roof")).toBe(97500);
    adjustFundTotal(totals, "gym", 4000); // its first transaction
    expect(totals.get("gym")).toBe(4000);
  });

  it("does not make up a total for no fund or for no change", () => {
    adjustFundTotal(totals, null, 100);
    adjustFundTotal(totals, "gym", 0);
    expect([...totals.keys()]).toEqual(["roof", "pool"]);
  });
});

describe("projection", () => {
  it("adds the monthly contribution six times, a month apart, over the year end", () => {
    const points = projectedPoints({ d: "2026-09-15", b: 100000 }, 5000);
    expect(points.map(p => p.b)).toEqual([105000, 110000, 115000, 120000, 125000, 130000]);
    expect(points.map(p => p.d.slice(0, 7))).toEqual(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
    for (const p of projectedPoints({ d: "2026-01-05", b: 0 }, 1)) expect(p.d).toMatch(/^2026-0\d-0\d$/);
  });

  it("projects nothing without a monthly contribution", () => {
    expect(projectedPoints({ d: "2026-09-15", b: 100000 }, 0)).toEqual([]);
  });

  it("puts each projected point on the last transaction's day of the month, or the month's last day", () => {
    const days = d => projectedPoints({ d, b: 0 }, 1).map(p => p.d);
    expect(days("2026-01-31")).toEqual(["2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30", "2026-07-31"]);
    expect(days("2027-10-01")).toEqual(["2027-11-01", "2027-12-01", "2028-01-01", "2028-02-01", "2028-03-01", "2028-04-01"]);
    expect(days("2027-12-30")[1]).toBe("2028-02-29");
    expect(days("2026-09-15T23:30:00Z")[0]).toBe("2026-10-15");
  });

  it("labels a date with its own month, whatever the time zone", () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ["America/Los_Angeles", "UTC", "Pacific/Auckland"]) {
        process.env.TZ = tz;
        expect([monthLabel("2026-01-01"), monthLabel("2026-12-31")], tz).toEqual(["1/26", "12/26"]);
        expect(projectedPoints({ d: "2026-01-31", b: 0 }, 1)[0].d, tz).toBe("2026-02-28");
      }
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  it("shortens axis amounts to thousands", () => {
    expect(axisDollars(99949)).toBe("$999");
    expect(axisDollars(100000)).toBe("$1.0k");
    expect(axisDollars(1250000)).toBe("$12.5k");
    expect(axisDollars(10000000)).toBe("$100k");
    expect(axisDollars(12340000)).toBe("$123k");
  });

  it("says the balance, and the goal and projection only when there are any", () => {
    expect(chartLegend(200000, 800000, 50000)).toBe("$2,000.00 balance · $8,000.00 goal (25% funded) · dashed = projected at +$500.00/mo");
    expect(chartLegend(200000, 0, 0)).toBe("$2,000.00 balance");
  });
});

describe("forms", () => {
  it("lets a fund have no goal and no contribution, but not a negative or unreadable one", () => {
    expect(fundFormValid({ goalCents: 0, rateCents: 0 })).toBe(true);
    expect(fundFormValid({ goalCents: -1, rateCents: 0 })).toBe(false);
    expect(fundFormValid({ goalCents: 0, rateCents: -1 })).toBe(false);
    expect(fundFormValid({ goalCents: NaN, rateCents: 0 })).toBe(false);
    expect(fundFormValid({ goalCents: 0, rateCents: NaN })).toBe(false);
  });

  it("needs a transaction to be described, dated and more than nothing", () => {
    const tx = { desc: "Repair", amountCents: 1, date: "2026-03-01" };
    expect(txFormValid(tx)).toBe(true);
    for (const missing of [{ desc: "" }, { amountCents: 0 }, { amountCents: NaN }, { date: "" }]) {
      expect(txFormValid({ ...tx, ...missing })).toBe(false);
    }
  });

  it("needs a project to have a name and a year, and allows a cost not yet known", () => {
    const project = { name: "New roof", costCents: 0, year: 2030 };
    expect(projectFormValid(project)).toBe(true);
    for (const missing of [{ name: "" }, { costCents: -1 }, { costCents: NaN }, { year: NaN }]) {
      expect(projectFormValid({ ...project, ...missing })).toBe(false);
    }
  });

  it("takes a withdrawal out and puts a deposit in", () => {
    expect(signedAmount("withdrawal", 2500)).toBe(-2500);
    expect(signedAmount("deposit", 2500)).toBe(2500);
  });
});

describe("what is written", () => {
  const now = "2026-03-01T10:00:00Z";
  // Each bound value under the column it lands in; literals keep their SQL text.
  const byColumn = ({ sql, params }) => {
    const [, columns, values] = /\(([^)]*)\) VALUES \(([^)]*)\)$/.exec(sql);
    const bound = [...params];
    const row = Object.fromEntries(columns.split(", ").map((c, i) => [c, values.split(",")[i] === "?" ? bound.shift() : values.split(",")[i]]));
    expect(bound).toEqual([]);
    return row;
  };

  it("stores a new fund active and open to everyone's eyes", () => {
    const write = insertFund({ id: "roof", name: "Roof", desc: "By 2030", goalCents: 8000000, rateCents: 50000, now });
    expect(write.sql).toMatch(/^INSERT INTO app_reserve_fund__funds /);
    expect(byColumn(write)).toEqual({ id: "roof", name: "Roof", description: "By 2030", goal_cents: 8000000, monthly_rate_cents: 50000, archived: "0", visibility: "'everyone'", created_by: "", created_at: now });
  });

  it("changes only the fund named", () => {
    expect(updateFund({ id: "roof", name: "Roof", desc: "", goalCents: 100, rateCents: 5 })).toEqual({
      sql: "UPDATE app_reserve_fund__funds SET name=?, description=?, goal_cents=?, monthly_rate_cents=? WHERE id=?",
      params: ["Roof", "", 100, 5, "roof"],
    });
  });

  it("stores a transaction with its sign", () => {
    const write = insertTx({ id: "t1", fundId: "roof", signedCents: -2500, desc: "Repair", date: "2026-02-28", now });
    expect(write.sql).toMatch(/^INSERT INTO app_reserve_fund__manual_tx /);
    expect(byColumn(write)).toEqual({ id: "t1", fund_id: "roof", amount_cents: -2500, description: "Repair", date: "2026-02-28", visibility: "'everyone'", created_by: "", created_at: now });
  });

  it("stores a project against its fund", () => {
    const write = insertProject({ id: "p1", fundId: "roof", name: "New roof", costCents: 8000000, year: 2030, now });
    expect(write.sql).toMatch(/^INSERT INTO app_reserve_fund__projects /);
    expect(byColumn(write)).toEqual({ id: "p1", fund_id: "roof", name: "New roof", estimated_cost_cents: 8000000, planned_year: 2030, visibility: "'everyone'", created_by: "", created_at: now });
  });

  it("offers other apps the active funds by id and name only", () => {
    expect(fundsListProjection([
      { id: "roof", name: "Roof", goalCents: 8000000, archived: false }, { id: "old", name: "Old", archived: true },
    ])).toEqual({ items: [{ id: "roof", name: "Roof" }] });
  });

  it("reports what was recorded or planned", () => {
    expect(transactionRecordedPayload({ id: "t1", fundId: "roof", amountCents: -2500, description: "Repair", date: "2026-02-28", createdBy: "ana" }))
      .toEqual({ fund_id: "roof", amount_cents: -2500, description: "Repair", date: "2026-02-28" });
    expect(projectPlannedPayload({ id: "p1", fundId: "roof", name: "New roof", estimatedCostCents: 8000000, plannedYear: 2030 }))
      .toEqual({ fund_id: "roof", name: "New roof", estimated_cost_cents: 8000000, planned_year: 2030 });
  });
});
