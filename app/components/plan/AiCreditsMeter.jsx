/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
import { Banner, Text } from '@shopify/polaris';
import { LockPill } from './PlanGate';
import './plan.css';

// The merchant's AI prompt-based update credits (Starter: 30 per 30-day cycle),
// from getCreditStatus (services/ai-credits.server.js). On a plan without
// credits it shows the lock pill that opens the upgrade modal.

function formatDate(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function AiCreditsMeter({ credits, compact = false }) {
  if (!credits) return null;
  if (!credits.entitled) {
    return (
      <div className="brix-credits">
        <span>AI prompt-based updates</span>
        <LockPill featureKey="ai_update_credits" />
      </div>
    );
  }
  const resets = formatDate(credits.resetsAt);
  const pct = credits.allocated ? Math.round((credits.remaining / credits.allocated) * 100) : 0;
  return (
    <>
      <div className="brix-credits" aria-live="polite">
        <span><strong>{credits.remaining}</strong> of {credits.allocated} AI credits left</span>
        <span className="brix-credits-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
        {resets && !compact && <span>{`Refresh on ${resets}`}</span>}
      </div>
      {credits.exhausted && (
        <Banner tone="warning" title="You've used all your AI credits for this billing cycle">
          <Text as="p" variant="bodySm">
            {`Your ${credits.allocated} credits refresh${resets ? ` on ${resets}` : ' at the start of your next billing cycle'}. Until then, what you type is read without AI, and nothing is charged.`}
          </Text>
        </Banner>
      )}
    </>
  );
}

// A new idempotency key for one AI request; a retry of the same request reuses it.
export function newAiRequestId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `ai:${uuid || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`}`;
}
