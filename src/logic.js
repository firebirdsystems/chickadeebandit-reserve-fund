// Pure, browser-free logic for reserve-fund, extracted so it can be unit-tested.
// index.html imports from here; tests import from here directly.

/**
 * Whether `me` may manage the reserve fund — create/edit/delete funds, manual
 * transactions, and projects. Mirrors the server-side `write_privileged_only`
 * policy on the `funds` / `manual_tx` / `projects` tables, which is gated by the
 * configured Board group (board_group_id).
 *
 * MUST match the hub's privileged resolution exactly: privileged IFF the board
 * group is configured, still exists, and the member is in it. There is NO "all
 * adults" fallback when the group is unset or dangling — the hub rejects every
 * privileged write in that state, so management controls stay hidden here too
 * (otherwise every action would be a silent 403). Admin status alone does NOT
 * satisfy the row policy. See __tests__/helpers/privileged-gate.mjs.
 *
 * @param {object|null} me
 * @param {Array}  groups
 * @param {string|null} boardGroupId
 */
export function canManageReserve(me, groups, boardGroupId) {
  if (!me || !boardGroupId) return false;
  const g = groups.find(g => g.id === boardGroupId);
  return !!g && g.memberIds.includes(me.id);
}

/**
 * A fund's balance: the signed sum of its transactions' amountCents (deposits
 * positive, withdrawals negative). Pure core of getFundBalance, extracted so the
 * money math is unit-tested rather than living inline.
 *
 * @param {Array<{amountCents?: number}>} transactions
 * @returns {number} balance in cents
 */
export function fundBalanceCents(transactions) {
  return (transactions ?? []).reduce((s, t) => s + Number(t.amountCents || 0), 0);
}

/**
 * How funded a fund is toward its goal, as a percentage clamped at 100. Returns
 * 0 when there is no positive goal (avoids divide-by-zero). Drives the progress
 * bar; a bug here mis-sizes it.
 *
 * @param {number} balanceCents
 * @param {number} goalCents
 * @returns {number} 0..100
 */
export function fundedPct(balanceCents, goalCents) {
  const goal = Number(goalCents) || 0;
  if (goal <= 0) return 0;
  return Math.min(100, (Number(balanceCents) || 0) / goal * 100);
}

/**
 * A fund's transactions sorted ascending by ISO date string (stable for equal
 * dates). Returns a new array; does not mutate the input.
 *
 * @param {Array<{date: string}>} transactions
 */
export function sortTxByDate(transactions) {
  return [...(transactions ?? [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * A capital project's funding gap: estimated cost minus the fund's current
 * balance. Positive means a shortfall; zero or negative means fully funded.
 *
 * @param {number} estimatedCostCents
 * @param {number} balanceCents
 * @returns {number} gap in cents
 */
export function projectFundingGapCents(estimatedCostCents, balanceCents) {
  return Number(estimatedCostCents || 0) - Number(balanceCents || 0);
}

/**
 * The line a failed write shows, chosen from what happened and never from the
 * hub's own text. "Try again" only where trying again can work: a write the
 * hub turned away, or one whose row is gone, says so instead. `action` and
 * `thing` are the app's words: { action: "add the project", thing: "project" }.
 *
 * @param {{status?: number, code?: string, message?: string}|null|undefined} e
 * @param {{action: string, thing: string}} what
 * @returns {string}
 */
export function failureLine(e, { action, thing }) {
  if (e?.code === "UNIQUE_CONSTRAINT" || /UNIQUE constraint failed/i.test(String(e?.message ?? ""))) return `That ${thing} already exists.`;
  const status = Number(e?.status);
  if (status === 403) return `You don’t have permission to ${action}.`;
  if (status === 507) return "The household’s storage is full — free up space first.";
  if (status === 404) return `This ${thing} has been removed.`;
  if (status === 409) return `This ${thing} was changed by someone else — check it first.`;
  return `Couldn’t ${action} — try again.`;
}

/**
 * Whether a failed write may still have been stored: no answer, the hub's 400
 * for a write that timed out, or a 5xx other than storage full. Then the page
 * reads the row back by its pinned id before saying anything.
 */
export function outcomeUnknown(e) {
  const status = Number(e?.status) || 0;
  return status === 0 || status === 400 || (status >= 500 && status !== 507);
}

/**
 * Whether a stored row differs from what the form holds now, over the form's
 * own columns only, compared as text with a missing value as empty.
 */
export function storedDiffers(row, fields) {
  return Object.keys(fields).some((k) => String(row?.[k] ?? "") !== String(fields[k] ?? ""));
}

// ── Page logic ───────────────────────────────────────────────────────────────
// What index.html adds up, reads and writes, with the page's state passed in.

// ── Money ────────────────────────────────────────────────────────────────────
export function fmtDollars(cents) {
  const v = Number(cents ?? 0) / 100;
  const abs = Math.abs(v);
  const s = abs.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (v < 0 ? "−" : "") + "$" + s;
}
export function toCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : NaN;
}
export function centsInput(cents) { return (Number(cents ?? 0) / 100).toFixed(2); }

// ── Stored rows as the page holds them ───────────────────────────────────────
export function fundFromRow(r) {
  return {
    id: r.id, name: r.name, description: r.description ?? "", goalCents: r.goal_cents ?? 0,
    monthlyContributionRateCents: r.monthly_rate_cents ?? 0, archived: !!r.archived, createdAt: r.created_at,
  };
}
export function manualTxFromRow(r) {
  return {
    id: r.id, fundId: r.fund_id, amountCents: r.amount_cents, description: r.description ?? "", date: r.date, createdBy: r.created_by,
  };
}
export function projectFromRow(r) {
  return {
    id: r.id, fundId: r.fund_id, name: r.name, estimatedCostCents: r.estimated_cost_cents ?? 0, plannedYear: r.planned_year ?? 0,
  };
}
export function importedTxFromRow(r) {
  return {
    id: r.id, fundId: r.fund_id, amountCents: r.amount_cents,
    description: r.description ?? "", date: r.effective_date,
    source: r.source_app_id, operation: r.operation,
    reversal: r.operation === "reversal",
  };
}

/** What the transactions list says a row came from. Money taken back out of a dues payment is not dues paid in. */
export function sourceLabel(tx) {
  if (tx.source === "dues-contributions") return tx.reversal ? "Dues reversal" : "Dues";
  return tx.reversal ? "Reversal" : "Manual";
}

// ── Balances ─────────────────────────────────────────────────────────────────
/** fund id → balance in cents, from the SQL sums of each ledger. */
export function fundTotalsFromSums(...sums) {
  const fundTotals = new Map();
  for (const row of sums.flatMap(rows => rows ?? [])) {
    fundTotals.set(row.fund_id, (fundTotals.get(row.fund_id) ?? 0) + Number(row.total_cents || 0));
  }
  return fundTotals;
}

/** A fund's loaded transactions from both ledgers, oldest first. */
export function transactionsForFund({ manualTx, importedTx }, fundId) {
  return sortTxByDate([
    ...manualTx.filter(t => t.fundId === fundId),
    ...importedTx.filter(t => t.fundId === fundId),
  ]);
}

/**
 * The SQL total when there is one; the loaded rows are only a fallback for the
 * demo mode, where there is no database to sum.
 */
export function fundBalance(fundTotals, fundId, allTx) {
  return fundTotals.has(fundId) ? fundTotals.get(fundId) : fundBalanceCents(allTx);
}

/**
 * Apply a just-written transaction to the SQL-derived total. Only called when
 * the write has already succeeded, so it mirrors the row the next full load
 * will sum.
 */
export function adjustFundTotal(fundTotals, fundId, deltaCents) {
  if (!fundId || !fundTotals.has(fundId) && deltaCents === 0) return;
  fundTotals.set(fundId, (fundTotals.get(fundId) ?? 0) + deltaCents);
}

/**
 * Balance the fund carried BEFORE the oldest transaction we loaded — the
 * authoritative total minus everything on screen. Zero for a short ledger;
 * non-zero once the ledger outgrows its LIMIT, which is exactly when a running
 * total started from 0 would be wrong.
 */
export function openingBalance(fundTotals, fundId, allTx) {
  return fundBalance(fundTotals, fundId, allTx) - fundBalanceCents(allTx);
}

/** The balance after each transaction, starting from `opening`: the chart's points. */
export function runningPoints(allTx, opening) {
  let bal = opening;
  return allTx.map(t => ({ d: t.date, b: bal += t.amountCents }));
}

/** "9/26" for a stored date, read as the calendar date it is and never through a time zone. */
export function monthLabel(isoDate) {
  const [y, m] = String(isoDate).split("-");
  return `${Number(m)}/${y.slice(2)}`;
}

/**
 * Six monthly points past the last one, each up by the fund's monthly
 * contribution: on the same day of each month, or its last day when the month
 * is shorter.
 */
export function projectedPoints(lastPoint, rate) {
  const projPts = [];
  if (rate > 0) {
    const [y, mo, day] = lastPoint.d.slice(0, 10).split("-").map(Number);
    let projBal = lastPoint.b;
    for (let m = 1; m <= 6; m++) {
      projBal += rate;
      // Day 0 of the month after is this month's last day. UTC throughout.
      const lastDay = new Date(Date.UTC(y, mo + m, 0)).getUTCDate();
      const d = new Date(Date.UTC(y, mo - 1 + m, Math.min(day, lastDay))).toISOString().slice(0, 10);
      projPts.push({ d, b: projBal });
    }
  }
  return projPts;
}

/** A dollar amount short enough for the chart's axis. */
export function axisDollars(cents) {
  const dollars = cents / 100;
  return dollars >= 100000 ? `$${(dollars / 1000).toFixed(0)}k`
    : dollars >= 1000 ? `$${(dollars / 1000).toFixed(1)}k`
    : `$${Math.round(dollars)}`;
}

/** The line under the chart: the balance, the goal and how the projection was made. */
export function chartLegend(currentBal, goal, rate) {
  const legendParts = [`${fmtDollars(currentBal)} balance`];
  if (goal) legendParts.push(`${fmtDollars(goal)} goal (${(currentBal / goal * 100).toFixed(0)}% funded)`);
  if (rate > 0) legendParts.push(`dashed = projected at +${fmtDollars(rate)}/mo`);
  return legendParts.join(" · ");
}

// ── What the forms hold ──────────────────────────────────────────────────────
export function fundFormValid({ goalCents, rateCents }) {
  return !(!Number.isInteger(goalCents) || goalCents < 0 || !Number.isInteger(rateCents) || rateCents < 0);
}
export function txFormValid({ desc, amountCents, date }) {
  return !(!desc || !Number.isInteger(amountCents) || amountCents <= 0 || !date);
}
export function projectFormValid({ name, costCents, year }) {
  return !(!name || !Number.isInteger(costCents) || costCents < 0 || !Number.isInteger(year));
}
/** A withdrawal is stored as a negative amount; the form only ever takes a positive one. */
export function signedAmount(type, amountCents) {
  return type === "withdrawal" ? -amountCents : amountCents;
}

// ── What is written ──────────────────────────────────────────────────────────
// created_by is forced to the caller by the row policy; it must be a bound (?) param.
export function insertFund({ id, name, desc, goalCents, rateCents, now }) {
  return {
    sql: "INSERT INTO app_reserve_fund__funds (id, name, description, goal_cents, monthly_rate_cents, archived, visibility, created_by, created_at) VALUES (?,?,?,?,?,0,'everyone',?,?)",
    params: [id, name, desc, goalCents, rateCents, "", now],
  };
}
export function updateFund({ id, name, desc, goalCents, rateCents }) {
  return {
    sql: "UPDATE app_reserve_fund__funds SET name=?, description=?, goal_cents=?, monthly_rate_cents=? WHERE id=?",
    params: [name, desc, goalCents, rateCents, id],
  };
}
export function insertTx({ id, fundId, signedCents, desc, date, now }) {
  return {
    sql: "INSERT INTO app_reserve_fund__manual_tx (id, fund_id, amount_cents, description, date, visibility, created_by, created_at) VALUES (?,?,?,?,?,'everyone',?,?)",
    params: [id, fundId, signedCents, desc, date, "", now],
  };
}
export function insertProject({ id, fundId, name, costCents, year, now }) {
  return {
    sql: "INSERT INTO app_reserve_fund__projects (id, fund_id, name, estimated_cost_cents, planned_year, visibility, created_by, created_at) VALUES (?,?,?,?,?,'everyone',?,?)",
    params: [id, fundId, name, costCents, year, "", now],
  };
}

/** The active funds other apps read as `app.reserve-fund.funds-list`. */
export function fundsListProjection(funds) {
  return { items: funds.filter(f => !f.archived).map(f => ({ id: f.id, name: f.name })) };
}

export function transactionRecordedPayload(tx) {
  return { fund_id: tx.fundId, amount_cents: tx.amountCents, description: tx.description, date: tx.date };
}
export function projectPlannedPayload(proj) {
  return { fund_id: proj.fundId, name: proj.name, estimated_cost_cents: proj.estimatedCostCents, planned_year: proj.plannedYear };
}
