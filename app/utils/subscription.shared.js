// Pure helpers for Shopify app subscriptions (no I/O), shared by the billing
// routes, the app_subscriptions/update webhook and the plan service.
import { PLANS, PAID_PLAN_KEYS, LEGACY_PLAN_KEYS, isOfferedPlanKey, normalizeBillingInterval } from '../config/plans.js';

// The plan a subscription is for. BRIX names its own subscriptions
// "BRIX Lite", "BRIX Starter (Yearly)", so the name is read first; then the
// billed price; then the names of plans sold before the approved pricing.
// A paid subscription nothing else matches (e.g. the old $29 "Cart Ninja Pro")
// is Starter. `planHandle` is Shopify's plan_handle (managed pricing only).
export function planFromSubscription({ name = '', amount = 0, interval = 'monthly', planHandle = '' } = {}) {
  const handle = String(planHandle || '').toLowerCase();
  if (isOfferedPlanKey(handle) && handle !== 'free') return handle;
  const text = String(name || '').toLowerCase();
  const named = PAID_PLAN_KEYS.find((key) => new RegExp(`\\bbrix\\s+${key}\\b`).test(text));
  if (named) return named;
  const value = Number(amount) || 0;
  const iv = normalizeBillingInterval(interval);
  const byPrice = PAID_PLAN_KEYS.find((key) => value > 0 && PLANS[key].price[iv] === value);
  if (byPrice) return byPrice;
  const legacy = LEGACY_PLAN_KEYS.find((key) => new RegExp(`\\b${key}\\b`).test(text));
  if (legacy) return legacy;
  if (/\blite\b/.test(text)) return 'lite';
  if (/\bstarter\b/.test(text)) return 'starter';
  return value > 0 ? 'starter' : 'free';
}

const DAY_MS = 24 * 60 * 60 * 1000;

// A GraphQL AppSubscription ({ id, name, status, createdAt, currentPeriodEnd,
// trialDays, lineItems }) in the shape the app stores.
export function describeSubscription(sub) {
  if (!sub || !sub.id) return null;
  const recurring = (sub.lineItems || []).find((li) => li?.plan?.pricingDetails?.__typename === 'AppRecurringPricing');
  const pricing = recurring?.plan?.pricingDetails || {};
  const interval = normalizeBillingInterval(pricing.interval);
  const amount = Number.parseFloat(pricing.price?.amount || '0') || 0;
  const createdAt = sub.createdAt ? new Date(sub.createdAt) : null;
  const trialDays = Number(sub.trialDays) || 0;
  return {
    id: String(sub.id),
    name: sub.name || '',
    status: String(sub.status || '').toLowerCase(),
    interval,
    amount,
    planKey: planFromSubscription({ name: sub.name, amount, interval }),
    createdAt: createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : null,
    currentPeriodEnd: sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : null,
    trialEndsOn: createdAt && trialDays > 0 ? new Date(createdAt.getTime() + trialDays * DAY_MS) : null,
    test: Boolean(sub.test),
  };
}

// What an app_subscriptions/update event means for the shop's plan:
//  'activate' — this subscription is now ACTIVE: the shop gets its plan.
//  'resync'   — the subscription in force (or an unrecorded one) ended:
//               re-read Shopify, ignoring this subscription; no other ACTIVE
//               one means Free.
//  'ignore'   — PENDING/ACCEPTED (clicked, not approved: never unlocks
//               anything), or an old / never-approved subscription ending
//               while another one is in force.
export function subscriptionEventAction({ status, eventSubscriptionId, recordSubscriptionId }) {
  const s = String(status || '').toLowerCase();
  if (s === 'active') return 'activate';
  if (!['cancelled', 'declined', 'expired', 'frozen'].includes(s)) return 'ignore';
  if (recordSubscriptionId && eventSubscriptionId && String(recordSubscriptionId) !== String(eventSubscriptionId)) return 'ignore';
  return 'resync';
}

// AI credits refresh every 30 days from the subscription's start (Shopify
// bills paid plans every 30 days; a yearly plan gets the same monthly credits).
export const CREDIT_CYCLE_DAYS = 30;

export function creditCycleWindow(anchor, now = new Date()) {
  const a = new Date(anchor).getTime();
  const t = new Date(now).getTime();
  const len = CREDIT_CYCLE_DAYS * DAY_MS;
  const n = Number.isFinite(a) ? Math.max(0, Math.floor((t - a) / len)) : 0;
  const start = new Date((Number.isFinite(a) ? a : t) + n * len);
  return { start, end: new Date(start.getTime() + len) };
}

// mysql2 is configured with timezone 'Z' and dateStrings: DATETIME columns
// hold UTC as 'YYYY-MM-DD HH:MM:SS'.
export function toSqlDateTime(date) {
  return new Date(date).toISOString().slice(0, 19).replace('T', ' ');
}

export function fromSqlDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  const text = String(value).trim();
  const iso = text.includes('T') ? text : text.replace(' ', 'T');
  const date = new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}
