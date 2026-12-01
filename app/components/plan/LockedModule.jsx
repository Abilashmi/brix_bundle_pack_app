/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Page } from '@shopify/polaris';
import { usePlan } from '../PlanContext';
import { SparkleIcon, ArrowRightIcon, CheckIcon } from './icons';
import './plan.css';

// Shown in place of a module's editor (Packs, Bundles, FBT) when the shop's
// plan doesn't include it. The module's loaders return { locked: true } before
// loading any editor data (lockedModuleState in plan-permissions.server.js);
// this page opens the upgrade modal straight away and keeps a short summary
// behind it for when the merchant chooses "Maybe later".
export function LockedModuleCard({ details, plan, onUpgrade, onCompare }) {
  const cheapest = details.plans[0];
  const highlights = (cheapest?.highlights || []).filter((line) => !/^Everything in|^Unlimited orders/.test(line)).slice(0, 4);
  return (
    <section className="bx-locked">
      <div className="bx-locked-copy">
        <span className="bx-chip"><SparkleIcon size={13} />{details.plans.map((p) => p.label).join(' & ')} feature</span>
        <h2 className="bx-locked-title">Unlock {details.label}</h2>
        <p className="bx-locked-desc">{details.description}</p>
        <div className="bx-locked-actions">
          <button type="button" className="bx-cta is-inline" onClick={onUpgrade}>See plans <ArrowRightIcon /></button>
          <button type="button" className="bx-link" onClick={onCompare}>View all plans</button>
        </div>
        <p className="bx-locked-note">
          {`You're on ${plan === 'free' ? 'the Free plan' : `the ${capitalize(plan)} plan`}`}
          {cheapest ? ` · ${cheapest.label} from $${cheapest.price.monthly}/month` : ''}
        </p>
      </div>
      {highlights.length > 0 && (
        <ul className="bx-locked-list" aria-label={`Included in ${cheapest.label}`}>
          {highlights.map((line) => (
            <li key={line}><span className="bx-dot"><CheckIcon size={12} /></span>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function LockedModule({ title, featureKey }) {
  const { openUpgrade, getPlanUpgradeDetails, plan } = usePlan();
  const navigate = useNavigate();
  const details = getPlanUpgradeDetails(featureKey);
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    openUpgrade(featureKey);
  }, [featureKey, openUpgrade]);

  return (
    <Page title={title} backAction={{ content: 'Home', onAction: () => navigate('/app') }}>
      <LockedModuleCard
        details={details}
        plan={plan}
        onUpgrade={() => openUpgrade(featureKey)}
        onCompare={() => navigate(`/app/subscribe?feature=${details.feature}`)}
      />
    </Page>
  );
}

function capitalize(value) {
  const text = String(value || '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
