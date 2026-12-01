import { randomUUID } from 'node:crypto';
import { getDb } from './db.server';
import { ensurePlanTables } from './plan-schema.server';
import { getMerchantPlan } from './plan-permissions.server';
import { hasFeatureAccess, getAiCreditAllowance, planUpgradeRequiredBody } from '../config/plans';
import { creditCycleWindow, toSqlDateTime, fromSqlDateTime } from '../utils/subscription.shared';

// AI prompt-based update credits (Starter: 30 per 30-day billing cycle).
//
//   reserve  → before the AI call: one credit is taken from the cycle with a
//              conditional UPDATE (credits_used < credits_allocated), so the
//              balance can never go negative, even with requests in parallel.
//   commit   → the AI update succeeded: the credit stays used.
//   release  → it failed (error, timeout, nothing usable): the credit is given back.
//
// Every use is a row in ai_credit_ledger keyed by the caller's idempotency key
// (request_key): the same request sent twice (a retry) is charged once.

export const AI_CREDIT_FEATURE = 'ai_update_credits';
// A reservation whose request never finished (the process died mid-call) is
// given back after this long.
const STALE_RESERVATION_MINUTES = 15;

function normalizeRequestKey(value) {
  const key = String(value || '').trim();
  return /^[A-Za-z0-9:_.-]{8,80}$/.test(key) ? key : null;
}

async function ensureCycleAnchor(db, shop, merchant) {
  const stored = fromSqlDateTime(merchant.creditCycleAnchor);
  if (stored) return stored;
  // A shop whose plan predates credit cycles starts its first cycle now.
  await db.execute('UPDATE shops SET credit_cycle_anchor = ? WHERE shop_domain = ? AND credit_cycle_anchor IS NULL', [toSqlDateTime(new Date()), shop]);
  const [rows] = await db.execute('SELECT credit_cycle_anchor FROM shops WHERE shop_domain = ? LIMIT 1', [shop]);
  return fromSqlDateTime(rows[0]?.credit_cycle_anchor) || new Date();
}

async function releaseStaleReservations(db, shop) {
  const [rows] = await db.execute(
    `SELECT request_key, cycle_start FROM ai_credit_ledger
     WHERE shop_domain = ? AND status = 'reserved' AND updated_at < (NOW() - INTERVAL ${STALE_RESERVATION_MINUTES} MINUTE)
     LIMIT 20`,
    [shop]
  );
  for (const row of rows) {
    // eslint-disable-next-line no-await-in-loop -- a handful at most
    await releaseRow(db, shop, row.request_key, row.cycle_start, 'stale');
  }
}

// The shop's current cycle row (created with the plan's allocation on first use).
async function currentCycle(db, shop, merchant) {
  const anchor = await ensureCycleAnchor(db, shop, merchant);
  const { start, end } = creditCycleWindow(anchor);
  const cycleStart = toSqlDateTime(start);
  const allocation = getAiCreditAllowance(merchant.planKey);
  await db.execute(
    `INSERT IGNORE INTO ai_credit_cycles (shop_domain, cycle_start, cycle_end, plan_key, credits_allocated, credits_used)
     VALUES (?, ?, ?, ?, ?, 0)`,
    [shop, cycleStart, toSqlDateTime(end), merchant.planKey, allocation]
  );
  // The plan changed inside this cycle: the cycle gets the new plan's allocation.
  await db.execute(
    'UPDATE ai_credit_cycles SET plan_key = ?, credits_allocated = ? WHERE shop_domain = ? AND cycle_start = ? AND plan_key <> ?',
    [merchant.planKey, allocation, shop, cycleStart, merchant.planKey]
  );
  const [rows] = await db.execute(
    'SELECT credits_allocated, credits_used FROM ai_credit_cycles WHERE shop_domain = ? AND cycle_start = ? LIMIT 1',
    [shop, cycleStart]
  );
  const allocated = Number(rows[0]?.credits_allocated ?? allocation);
  const used = Number(rows[0]?.credits_used ?? 0);
  return { cycleStart, start, end, allocated, used, remaining: Math.max(0, allocated - used) };
}

function statusFrom(merchant, cycle) {
  return {
    entitled: true,
    planKey: merchant.planKey,
    allocated: cycle.allocated,
    used: Math.min(cycle.used, cycle.allocated),
    remaining: cycle.remaining,
    exhausted: cycle.remaining <= 0,
    cycleStart: cycle.start.toISOString(),
    resetsAt: cycle.end.toISOString(),
  };
}

function notEntitledStatus(planKey) {
  return { entitled: false, planKey, allocated: 0, used: 0, remaining: 0, exhausted: true, cycleStart: null, resetsAt: null };
}

/** Read-only: the shop's AI credits this cycle (uses none). */
export async function getCreditStatus(shop) {
  const merchant = await getMerchantPlan(shop);
  if (!hasFeatureAccess(merchant.planKey, AI_CREDIT_FEATURE)) return notEntitledStatus(merchant.planKey);
  const db = getDb();
  await ensurePlanTables(db);
  await releaseStaleReservations(db, shop);
  return statusFrom(merchant, await currentCycle(db, shop, merchant));
}

/**
 * Takes one credit for a request before the AI call.
 * Returns { ok: true, reservation, status } or { ok: false, code, status }:
 *   PLAN_UPGRADE_REQUIRED  the plan has no AI credits (also returns `upgrade`, the 403 body)
 *   AI_CREDITS_EXHAUSTED   none left this cycle
 *   DUPLICATE_REQUEST      this request_key already used a credit (a retry)
 *   REQUEST_IN_PROGRESS    this request_key is being processed right now
 */
export async function reserveCredit(shop, { requestKey = null, feature = 'ai_update', detail = null } = {}) {
  const merchant = await getMerchantPlan(shop);
  if (!hasFeatureAccess(merchant.planKey, AI_CREDIT_FEATURE)) {
    return { ok: false, code: 'PLAN_UPGRADE_REQUIRED', status: notEntitledStatus(merchant.planKey), upgrade: planUpgradeRequiredBody(AI_CREDIT_FEATURE, merchant.planKey) };
  }
  const db = getDb();
  await ensurePlanTables(db);
  await releaseStaleReservations(db, shop);
  const cycle = await currentCycle(db, shop, merchant);
  const key = normalizeRequestKey(requestKey) || `auto:${randomUUID()}`;
  const note = detail ? String(detail).slice(0, 255) : null;

  const [inserted] = await db.execute(
    `INSERT IGNORE INTO ai_credit_ledger (shop_domain, request_key, cycle_start, feature, credits, status, detail)
     VALUES (?, ?, ?, ?, 1, 'reserved', ?)`,
    [shop, key, cycle.cycleStart, String(feature).slice(0, 40), note]
  );
  if (!inserted.affectedRows) {
    const [rows] = await db.execute('SELECT status FROM ai_credit_ledger WHERE shop_domain = ? AND request_key = ? LIMIT 1', [shop, key]);
    const existing = rows[0]?.status;
    if (existing === 'committed') return { ok: false, code: 'DUPLICATE_REQUEST', status: statusFrom(merchant, cycle) };
    if (existing !== 'released') return { ok: false, code: 'REQUEST_IN_PROGRESS', status: statusFrom(merchant, cycle) };
    // An earlier try with this key failed and gave its credit back: it may run again.
    const [retried] = await db.execute(
      "UPDATE ai_credit_ledger SET status = 'reserved', cycle_start = ?, detail = ? WHERE shop_domain = ? AND request_key = ? AND status = 'released'",
      [cycle.cycleStart, note, shop, key]
    );
    if (!retried.affectedRows) return { ok: false, code: 'REQUEST_IN_PROGRESS', status: statusFrom(merchant, cycle) };
  }

  const [taken] = await db.execute(
    'UPDATE ai_credit_cycles SET credits_used = credits_used + 1 WHERE shop_domain = ? AND cycle_start = ? AND credits_used < credits_allocated',
    [shop, cycle.cycleStart]
  );
  if (!taken.affectedRows) {
    await db.execute(
      "UPDATE ai_credit_ledger SET status = 'released', detail = 'exhausted' WHERE shop_domain = ? AND request_key = ? AND status = 'reserved'",
      [shop, key]
    );
    return { ok: false, code: 'AI_CREDITS_EXHAUSTED', status: statusFrom(merchant, { ...cycle, used: cycle.allocated, remaining: 0 }) };
  }

  const after = { ...cycle, used: cycle.used + 1, remaining: Math.max(0, cycle.remaining - 1) };
  return { ok: true, reservation: { shop, requestKey: key, cycleStart: cycle.cycleStart }, status: statusFrom(merchant, after) };
}

/** The AI update succeeded: the reserved credit stays used. */
export async function commitCredit(reservation, detail = null) {
  if (!reservation) return false;
  const db = getDb();
  const [result] = await db.execute(
    "UPDATE ai_credit_ledger SET status = 'committed', detail = COALESCE(?, detail) WHERE shop_domain = ? AND request_key = ? AND status = 'reserved'",
    [detail ? String(detail).slice(0, 255) : null, reservation.shop, reservation.requestKey]
  );
  return Boolean(result.affectedRows);
}

async function releaseRow(db, shop, requestKey, cycleStart, reason) {
  const [released] = await db.execute(
    "UPDATE ai_credit_ledger SET status = 'released', detail = ? WHERE shop_domain = ? AND request_key = ? AND status = 'reserved'",
    [String(reason || 'failed').slice(0, 255), shop, requestKey]
  );
  if (!released.affectedRows) return false;
  await db.execute(
    'UPDATE ai_credit_cycles SET credits_used = credits_used - 1 WHERE shop_domain = ? AND cycle_start = ? AND credits_used > 0',
    [shop, cycleStart]
  );
  return true;
}

/** The AI update failed: the reserved credit is given back. */
export async function releaseCredit(reservation, reason = 'failed') {
  if (!reservation) return false;
  return releaseRow(getDb(), reservation.shop, reservation.requestKey, reservation.cycleStart, reason);
}

/**
 * One AI request's credit, for code that decides late whether the model is
 * called (services/pairing-assistant.server.js):
 *   const credit = createAiCreditSession(shop, { requestKey, feature });
 *   if (await credit.reserve()) { ...call the model... }
 *   await credit.settle(succeeded);   // commit or give back
 * `credit.outcome` afterwards: { code, status } for the response.
 */
export function createAiCreditSession(shop, { requestKey = null, feature = 'ai_update', detail = null } = {}) {
  let reservation = null;
  const session = {
    outcome: null,
    async reserve() {
      const result = await reserveCredit(shop, { requestKey, feature, detail });
      session.outcome = { code: result.ok ? 'RESERVED' : result.code, status: result.status };
      reservation = result.ok ? result.reservation : null;
      return result.ok;
    },
    async settle(succeeded) {
      if (!reservation) return;
      const done = reservation;
      reservation = null;
      if (succeeded) {
        await commitCredit(done);
        session.outcome = { ...session.outcome, code: 'CHARGED' };
      } else {
        await releaseCredit(done, 'failed');
        session.outcome = { code: 'RELEASED', status: { ...session.outcome?.status, used: Math.max(0, (session.outcome?.status?.used || 1) - 1), remaining: (session.outcome?.status?.remaining || 0) + 1, exhausted: false } };
      }
    },
  };
  return session;
}

/** Recent credit uses, newest first (committed and given back). */
export async function getCreditHistory(shop, limit = 20) {
  const db = getDb();
  await ensurePlanTables(db);
  const [rows] = await db.execute(
    `SELECT feature, status, credits, detail, created_at FROM ai_credit_ledger
     WHERE shop_domain = ? AND status IN ('committed', 'released') ORDER BY id DESC LIMIT ?`,
    [shop, Math.max(1, Math.min(100, Number(limit) || 20))]
  );
  return rows.map((row) => ({
    feature: row.feature,
    status: row.status,
    credits: Number(row.credits) || 0,
    detail: row.detail || null,
    createdAt: fromSqlDateTime(row.created_at)?.toISOString() || null,
  }));
}
