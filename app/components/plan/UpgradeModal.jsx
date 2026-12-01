/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
import { useEffect, useState } from 'react';
import { useNavigate, useNavigation } from 'react-router';
import { Modal } from '@shopify/polaris';
import { getPlanUpgradeDetails } from '../../config/plans';
import { SparkleIcon, CheckIcon, ArrowRightIcon } from './icons';
import './plan.css';

// The one upgrade experience for every locked feature. Shows only the plans
// that unlock `featureKey` and are above the current plan (never Free), as
// selectable rows with monthly/yearly prices, and one Continue button. That
// opens Shopify's plan page (the Plans route, app.subscribe.jsx), where the
// merchant confirms the plan; nothing unlocks until Shopify confirms the
// subscription.

const TAGLINES = {
  lite: 'Packs and bundles',
  starter: 'Everything, plus BRIX AI',
};

function availableLine(plans) {
  if (plans.length === 1) return `${plans[0].label} feature`;
  return `${plans.map((p) => p.label).join(' & ')} feature`;
}

// Presentational: also rendered on its own by the UI preview check.
export function UpgradeModalContent({
  details, currentPlan, billing, onBilling, selected, onSelect, busy, error, onContinue, onClose,
}) {
  const yearly = billing === 'annual';
  const plans = details.plans;
  const picked = plans.find((p) => p.key === selected) || plans[0];
  const price = (p) => (yearly ? p.price.annual : p.price.monthly);
  const unit = yearly ? '/yr' : '/mo';

  return (
    <div className="bx-up">
      <header className="bx-up-hero">
        <span className="bx-chip"><SparkleIcon size={13} />{plans.length ? availableLine(plans) : 'Included'}</span>
        <h2 className="bx-up-title">Unlock {details.label}</h2>
        <p className="bx-up-desc">{details.description}</p>
      </header>

      {plans.length === 0 ? (
        <div className="bx-up-body">
          <p className="bx-up-included"><CheckIcon size={16} /> {details.label} is already included in your plan.</p>
        </div>
      ) : (
        <div className="bx-up-body">
          <div className="bx-up-row">
            <span className="bx-up-label">{plans.length > 1 ? 'Choose a plan' : 'Your plan'}</span>
            <div className="bx-seg" role="radiogroup" aria-label="Billing">
              <button type="button" role="radio" aria-checked={!yearly} className={!yearly ? 'is-on' : ''} onClick={() => onBilling('monthly')} disabled={busy}>Monthly</button>
              <button type="button" role="radio" aria-checked={yearly} className={yearly ? 'is-on' : ''} onClick={() => onBilling('annual')} disabled={busy}>
                Yearly <span className="bx-save">−17%</span>
              </button>
            </div>
          </div>

          <div className="bx-plans" role="radiogroup" aria-label="Plan">
            {plans.map((plan) => {
              const on = plan.key === picked.key;
              const highlights = plan.highlights.filter((line) => !/^Everything in|^Unlimited orders/.test(line));
              return (
                <button
                  key={plan.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`bx-plan${on ? ' is-on' : ''}`}
                  onClick={() => onSelect(plan.key)}
                  disabled={busy}
                >
                  <span className="bx-radio" aria-hidden="true" />
                  <span className="bx-plan-main">
                    <span className="bx-plan-name">
                      {plan.label}
                      {plan.popular && plans.length > 1 && <span className="bx-tag">Popular</span>}
                    </span>
                    <span className="bx-plan-tag">{TAGLINES[plan.key] || ''}</span>
                  </span>
                  <span className="bx-plan-price">
                    <strong>${price(plan)}</strong><span>{unit}</span>
                  </span>
                  <span className="bx-plan-more" aria-hidden={!on}>
                    <span className="bx-plan-more-inner">
                      {highlights.map((line) => (
                        <span key={line} className={`bx-feat${line.includes(details.label) ? ' is-key' : ''}`}>
                          <CheckIcon size={13} />{line}
                        </span>
                      ))}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {error && <p className="bx-up-error" role="alert">{error}</p>}

          <button type="button" className="bx-cta" onClick={() => onContinue(picked.key)} disabled={busy}>
            {busy ? 'Opening Shopify…' : <>Continue with {picked.label} · ${price(picked)}{unit} <ArrowRightIcon /></>}
          </button>
          <div className="bx-up-foot">
            <span>You&apos;ll confirm your plan on Shopify · Cancel anytime</span>
            <button type="button" className="bx-link" onClick={onClose} disabled={busy}>Maybe later</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function UpgradeModal({ open, featureKey, currentPlan, onClose }) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const [billing, setBilling] = useState('monthly');
  const [selected, setSelected] = useState(null);
  const [going, setGoing] = useState(false);
  const details = featureKey ? getPlanUpgradeDetails(featureKey, currentPlan) : null;

  // Each time it opens: the cheapest plan that unlocks the feature is preselected.
  useEffect(() => {
    if (open && details?.plans.length) setSelected(details.plans[0].key);
    if (!open) setGoing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, featureKey]);

  if (!open || !details) return null;

  // Shopify's plan page (Plans route), remembering the plan clicked here.
  const onContinue = (planKey) => {
    setGoing(true);
    const params = new URLSearchParams({ plan: planKey, interval: billing, feature: details.feature });
    navigate(`/app/subscribe?${params}`);
  };
  const busy = going && navigation.state !== 'idle';

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`Unlock ${details.label}`} titleHidden>
      <UpgradeModalContent
        details={details}
        currentPlan={currentPlan}
        billing={billing}
        onBilling={setBilling}
        selected={selected}
        onSelect={setSelected}
        busy={busy}
        error={null}
        onContinue={onContinue}
        onClose={onClose}
      />
    </Modal>
  );
}
