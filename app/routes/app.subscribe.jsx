import { useActionData, useLoaderData, useNavigation, useSubmit, useSearchParams } from "react-router";
import { useEffect, useState } from "react";
import {
    Page, BlockStack, Text, Icon, Divider, Banner, Box, Modal,
} from "@shopify/polaris";
import { CheckCircleIcon, XCircleIcon, TargetIcon, EyeCheckMarkIcon } from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";
import { getShopPlan, getShopBillingInterval, setPendingPlanKey, confirmPlanFromWebhook } from "../services/plan-permissions.server";
import { PLANS, PLAN_KEYS, FEATURES, trialDaysFor, getOrderRange } from "../config/plans";

// Ordered feature rows shown on every plan card, pulled from the single
// FEATURES registry — adding/removing a feature there updates this page
// automatically, no copy to maintain here.
// combo_tier_pricing only keeps tiers working on older Classic combos; not a selling point.
// Only features this app actually has (the shared registry also lists other BRIX modules).
const PLAN_PAGE_FEATURES = ['build_a_combo', 'combo_quantity_pricing', 'combo_weight_pricing', 'combo_value_pricing', 'packs', 'fbt', 'cart_drawer'];
const FEATURE_ROWS = PLAN_PAGE_FEATURES.filter((key) => FEATURES[key]);

// Trial length: 7 days (TRIAL_DAYS), monthly or yearly (trialDaysFor in app/config/plans.js).

// This app's handle in the Shopify admin, read from Shopify itself (never hardcoded).
async function getAppHandle(admin) {
    const res = await admin.graphql(`query { currentAppInstallation { app { handle } } }`);
    const data = await res.json();
    return data.data?.currentAppInstallation?.app?.handle || null;
}

// Shopify's Billing API returnUrl lands as a bare top-level navigation with no shop/host params,
// which authenticate.admin() cannot use. Routing it through
// admin.shopify.com/store/{shop}/apps/{handle}/... lets Shopify's admin wrap the app and
// re-establish those params, like any normal in-admin navigation.
function adminAppUrl(shop, handle, path) {
    const shopName = shop.replace(".myshopify.com", "");
    return `https://admin.shopify.com/store/${shopName}/apps/${handle}${path}`;
}

// After the merchant approves a charge, confirm the plan from Shopify's own subscription state
// right away (the app_subscriptions/update webhook may arrive later). Retries briefly because
// Shopify's billing reads are eventually consistent.
async function findActiveSubscription(admin) {
    for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        const res = await admin.graphql(`query { currentAppInstallation { activeSubscriptions { id status } } }`);
        const data = await res.json();
        const active = (data.data?.currentAppInstallation?.activeSubscriptions || []).find((s) => s.status === "ACTIVE");
        if (active) return active;
    }
    return null;
}

// Shopify rejects real (non-test) charges on partner/dev stores with "cannot
// accept the provided charge" since they have no real payment method — test
// must be true there. On production stores it must be false, or merchants
// are never actually billed. Checked live via the Admin API rather than an
// env flag so the same code path is correct in both environments.
async function isPartnerDevelopmentStore(admin) {
    const res = await admin.graphql(`query { shop { plan { partnerDevelopment } } }`);
    const data = await res.json();
    return data.data?.shop?.plan?.partnerDevelopment === true;
}

export async function loader({ request }) {
    const { admin, session } = await authenticate.admin(request);
    const justReturned = new URL(request.url).searchParams.get("billing") === "return";
    if (justReturned) {
        try {
            if (await findActiveSubscription(admin)) await confirmPlanFromWebhook(session.shop, "active");
        } catch (err) {
            console.error("[subscribe] could not verify the subscription:", err.message);
        }
    }
    const [planKey, interval] = await Promise.all([
        getShopPlan(session.shop, admin),
        getShopBillingInterval(session.shop),
    ]);
    // An unsubscribed shop is on Free, which is its real feature access.
    return { currentPlanKey: planKey, currentInterval: planKey === 'free' ? 'monthly' : interval, justReturned };
}

export async function action({ request }) {
    const { admin, session } = await authenticate.admin(request);
    const shop = session.shop;
    const formData = await request.formData();

    const planKey = formData.get("planKey");
    // Free has no subscription, so no yearly Free.
    const interval = formData.get("interval") === "ANNUAL" && planKey !== "free" ? "ANNUAL" : "EVERY_30_DAYS";
    const isAnnual = interval === "ANNUAL";

    if (!PLANS[planKey]) {
        return { error: "Invalid plan selected." };
    }

    // Safety: every charge is a TEST charge (nobody is billed) unless BRIX_LIVE_BILLING=true is set
    // on purpose for a production release.
    const isTestCharge = (await isPartnerDevelopmentStore(admin)) || process.env.BRIX_LIVE_BILLING !== "true";
    const plan = PLANS[planKey];

    async function fetchActiveSubscriptions() {
        const subRes = await admin.graphql(`
            query {
                currentAppInstallation {
                    activeSubscriptions {
                        id
                        status
                        lineItems { plan { pricingDetails { __typename ... on AppRecurringPricing { interval } } } }
                    }
                }
            }
        `);
        const subData = await subRes.json();
        return subData.data?.currentAppInstallation?.activeSubscriptions || [];
    }

    async function fetchActiveSubscriptionIds() {
        // activeSubscriptions returns both ACTIVE and PENDING subscriptions
        // (that's what "active" means in Shopify's Billing API — cancelled/
        // declined/expired ones are already excluded) — a leftover PENDING
        // subscription from an earlier attempt that was never approved on
        // Shopify's confirmation page still counts toward the "same pricing
        // details" conflict, so every entry here needs cancelling, not just
        // ones with status === "ACTIVE".
        return (await fetchActiveSubscriptions()).map(s => s.id);
    }

    async function cancelActiveSubscription({ pendingOnly = false } = {}) {
        const subIds = pendingOnly
            ? (await fetchActiveSubscriptions()).filter((s) => String(s.status || '').toUpperCase() !== 'ACTIVE').map((s) => s.id)
            : await fetchActiveSubscriptionIds();

        for (const id of subIds) {
            const cancelRes = await admin.graphql(`
                mutation AppSubscriptionCancel($id: ID!) {
                    appSubscriptionCancel(id: $id) {
                        appSubscription { id status }
                        userErrors { field message }
                    }
                }
            `, { variables: { id } });
            const cancelData = await cancelRes.json();
            const userErrors = cancelData.data?.appSubscriptionCancel?.userErrors;
            if (userErrors?.length > 0) return { error: userErrors[0].message };
        }

        if (subIds.length === 0) return null;

        // Shopify's Billing API is eventually consistent: appSubscriptionCancel
        // can return success while the cancelled subscription is still visible
        // internally for a brief window, causing the very next
        // appSubscriptionCreate call to fail with "Cannot have more than one
        // plan with the same pricing details" even though activeSubscriptions
        // no longer lists it. Poll until Shopify's own read confirms the
        // cancellation before proceeding, instead of racing it.
        for (let attempt = 0; attempt < 5; attempt++) {
            const remaining = pendingOnly
                ? (await fetchActiveSubscriptions()).filter((s) => String(s.status || '').toUpperCase() !== 'ACTIVE')
                : await fetchActiveSubscriptionIds();
            if (remaining.length === 0) return null;
            await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
        }
        return null;
    }

    // Free has no Shopify subscription: no plan bills usage, so there's no
    // usage line item to carry. Leaving a monthly plan cancels it and the shop
    // is Free at once. A yearly plan is never cancelled here (that would throw
    // away the year the merchant paid for).
    if (planKey === "free") {
        try {
            const subs = await fetchActiveSubscriptions();
            const yearly = subs.some((s) => String(s.status || '').toUpperCase() === 'ACTIVE'
                && (s.lineItems || []).some((li) => li.plan?.pricingDetails?.interval === 'ANNUAL'));
            if (yearly) {
                return { error: "Your yearly plan runs until the year you paid for ends. You can move to Free once it does." };
            }
            const cancelErr = await cancelActiveSubscription();
            if (cancelErr?.error) return { error: cancelErr.error };
            await confirmPlanFromWebhook(shop, "active", "free");
            return { downgraded: true };
        } catch (err) {
            return { error: err.message || "Failed to downgrade to Free." };
        }
    }

    // Cancel any existing active subscription before creating a new one for
    // any plan (including switching between two paid plans) — Shopify
    // rejects appSubscriptionCreate with "Cannot have more than one plan
    // with the same pricing details" if an old subscription with identical
    // line items is still active/pending, which silently blocked every
    // plan switch here until this ran unconditionally.
    // A yearly plan is never cancelled here: that would throw away the rest
    // of the year the merchant paid for. Shopify replaces it instead
    // (replacementBehavior STANDARD): a dearer yearly plan at once, prorated;
    // a cheaper yearly plan, monthly or Free when the paid year ends. A yearly
    // subscription has no usage line item, so there is no "same pricing
    // details" clash; only leftover unapproved (PENDING) ones are cancelled.
    let replacingAnnual = false;
    try {
        replacingAnnual = (await fetchActiveSubscriptions()).some((s) =>
            String(s.status || '').toUpperCase() === 'ACTIVE'
            && (s.lineItems || []).some((li) => li.plan?.pricingDetails?.interval === 'ANNUAL'));
        const cancelErr = await cancelActiveSubscription({ pendingOnly: replacingAnnual });
        if (cancelErr?.error) {
            return { error: cancelErr.error };
        }
    } catch (err) {
        return { error: err.message || "Failed to cancel existing subscription." };
    }
    const replacementArgs = replacingAnnual ? { replacementBehavior: "STANDARD" } : {};

    const price = isAnnual ? plan.price.annual : plan.price.monthly;

    const lineItems = [
        {
            plan: {
                appRecurringPricingDetails: {
                    price: { amount: price.toFixed(2), currencyCode: "USD" },
                    interval,
                },
            },
        },
    ];

    // Only the plan's price: no plan bills usage (no per-order charges; past its
    // monthly orders the storefront pauses, see orderCapBehavior in config/plans.js).

    // Every merchant gets the standard trial: 7 days, monthly or yearly (TRIAL_DAYS).
    // No new trial while replacing a yearly plan the merchant is already paying for.
    const trialDays = replacingAnnual ? 0 : trialDaysFor(0, 0);

    const mutation = `
        mutation AppSubscriptionCreate(
            $name: String!
            $lineItems: [AppSubscriptionLineItemInput!]!
            $returnUrl: URL!
            $trialDays: Int
            $test: Boolean
            $replacementBehavior: AppSubscriptionReplacementBehavior
        ) {
            appSubscriptionCreate(
                name: $name
                lineItems: $lineItems
                returnUrl: $returnUrl
                trialDays: $trialDays
                test: $test
                replacementBehavior: $replacementBehavior
            ) {
                userErrors { field message }
                confirmationUrl
                appSubscription { id status }
            }
        }
    `;

    const appHandle = await getAppHandle(admin);
    if (!appHandle) return { error: "Could not read this app's address from Shopify. Please try again." };

    const variables = {
        name: `BRIX ${plan.label}${isAnnual ? " (Yearly)" : ""}`,
        lineItems,
        returnUrl: adminAppUrl(shop, appHandle, "/app/subscribe?billing=return"),
        trialDays,
        test: isTestCharge,
        ...replacementArgs,
    };

    const res = await admin.graphql(mutation, { variables });
    const data = await res.json();

    const userErrors = data.data?.appSubscriptionCreate?.userErrors;
    if (userErrors?.length > 0) {
        return { error: userErrors[0].message };
    }

    const confirmationUrl = data.data?.appSubscriptionCreate?.confirmationUrl;
    if (!confirmationUrl) {
        return { error: "No confirmation URL returned from Shopify." };
    }

    // Record the intended plan now, before the merchant confirms on
    // Shopify's page — the app_subscriptions/update webhook promotes this
    // to shops.plan_key once the subscription actually becomes active.
    await setPendingPlanKey(shop, planKey, isAnnual ? "annual" : "monthly");

    return { confirmationUrl };
}

function featureIcon(state) {
    if (state === 'enabled') return { source: CheckCircleIcon, tone: 'success' };
    if (state === 'preview') return { source: EyeCheckMarkIcon, tone: 'caution' };
    return { source: XCircleIcon, tone: 'critical' };
}

function featureLabelSuffix(state) {
    if (state === 'preview') return ' (Try it for free)';
    return '';
}

function featureRowLabel(featureKey, planKey, state) {
    if (featureKey === 'build_a_combo' && state === 'enabled') {
        const limit = PLANS[planKey].comboTemplateLimit;
        return limit === null ? 'Build a Combo — unlimited templates' : `Build a Combo — up to ${limit} templates`;
    }
    return FEATURES[featureKey].label + featureLabelSuffix(state);
}

// The plan's monthly orders on its card: "51–250 orders / month". The top of
// the range is a hard limit (no extra charges); the card says so below it.
// Enterprise has no top.
function ordersLine(planKey) {
    const { from, to } = getOrderRange(planKey);
    if (to === null) return 'Unlimited orders';
    const range = from <= 1 ? `Up to ${to.toLocaleString('en-US')}` : `${from.toLocaleString('en-US')}–${to.toLocaleString('en-US')}`;
    return `${range} orders / month`;
}

const CARD_BADGES = {
    free: 'Free To Start With',
    lite: 'Your First Sales',
    starter: 'Most Popular',
    growth: 'Growing Fast',
    scale: 'High Volume',
    enterprise: 'No Limits',
    pro: 'Best Value',
};

export default function SubscribePage() {
    const { currentPlanKey, currentInterval = 'monthly', justReturned = false } = useLoaderData();
    // Monthly or yearly prices on the cards (yearly = 10 × monthly, same
    // 7-day trial, no per-order / AI overage: see orderCapBehavior in config/plans.js).
    const [billing, setBilling] = useState(currentInterval === 'annual' ? 'annual' : 'monthly');
    const isYearly = billing === 'annual';
    const intervalParam = isYearly ? 'ANNUAL' : 'EVERY_30_DAYS';
    const actionData = useActionData();
    const navigation = useNavigation();
    const submit = useSubmit();
    const [searchParams] = useSearchParams();
    const highlight = searchParams.get('highlight');
    const isSubmitting = navigation.state === "submitting";
    const [downgradeConfirm, setDowngradeConfirm] = useState(false);

    // Every merchant gets the standard trial (trialDaysFor in config/plans.js).
    const effectiveTrialDays = trialDaysFor(0, 0);

    useEffect(() => {
        if (actionData?.confirmationUrl) {
            setDowngradeConfirm(false);
            window.top.location.href = actionData.confirmationUrl;
        } else if (actionData?.downgraded || actionData?.error) {
            setDowngradeConfirm(false);
        }
    }, [actionData]);

    const isCurrentChoice = (planKey) => planKey === currentPlanKey && (planKey === 'free' || billing === currentInterval);

    const handleSelect = (planKey) => {
        if (isCurrentChoice(planKey)) return;
        // Only a real downgrade (an existing approved plan being replaced)
        // needs the "this cancels your subscription" warning — a shop with
        // no currentPlanKey yet is approving for the first time, not
        // downgrading from anything.
        if (planKey === 'free' && currentPlanKey) {
            setDowngradeConfirm(true);
            return;
        }
        submit({ planKey, interval: intervalParam }, { method: "POST" });
    };

    const confirmDowngrade = () => {
        submit({ planKey: "free" }, { method: "POST" });
    };

    const getBtn = (planKey) => {
        const trialSuffix = ` — ${effectiveTrialDays}-day trial`;
        if (isCurrentChoice(planKey)) return { label: 'Current Plan', variant: 'current' };
        const rank = PLAN_KEYS.indexOf(planKey);
        const currentRank = PLAN_KEYS.indexOf(currentPlanKey);
        // A yearly plan is never cancelled early (the action refuses too).
        if (planKey === 'free' && currentInterval === 'annual') return { label: 'Free after your paid year', variant: 'current' };
        if (planKey === 'free') return { label: 'Downgrade to Free', variant: 'downgrade' };
        if (planKey === currentPlanKey) return { label: isYearly ? 'Switch to yearly billing' : 'Switch to monthly billing', variant: 'upgrade' };
        return { label: rank > currentRank ? `Upgrade to ${PLANS[planKey].label}${trialSuffix}` : `Switch to ${PLANS[planKey].label}`, variant: 'upgrade' };
    };

    const btnStyle = (variant) => {
        if (variant === 'current') return { background: '#f3f4f6', color: '#9ca3af', border: '1px solid #e5e7eb', cursor: 'default' };
        return { background: '#1a1a1a', color: '#fff', border: 'none', cursor: 'pointer' };
    };

    return (
        <Page fullWidth>
            {actionData?.error && (
                <Box paddingBlockEnd="400">
                    <Banner tone="critical">{actionData.error}</Banner>
                </Box>
            )}
            {actionData?.downgraded && (
                <Box paddingBlockEnd="400">
                    <Banner tone="success">{"You're on the Free plan now. Your subscription is cancelled; nothing else is charged."}</Banner>
                </Box>
            )}
            {justReturned && currentPlanKey !== 'free' && PLANS[currentPlanKey] && (
                <Box paddingBlockEnd="400">
                    <Banner tone="success">{`You're on the ${PLANS[currentPlanKey].label} plan. Thank you!`}</Banner>
                </Box>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>

                <div style={{ textAlign: 'center', paddingTop: 16 }}>
                    <Text as="h1" variant="headingXl" fontWeight="bold">Simple, transparent pricing</Text>
                    <div style={{ marginTop: 8 }}>
                        <Text as="p" variant="bodyMd" tone="subdued">Every feature on every plan — pick the one that fits your monthly orders. No hidden fees.</Text>
                    </div>

                </div>

                <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <div role="radiogroup" aria-label="Billing" style={{ display: 'inline-flex', gap: 4, padding: 4, background: '#f3f4f6', borderRadius: 999, border: '1px solid #e5e7eb' }}>
                        {[['monthly', 'Monthly'], ['annual', 'Yearly · 2 months free']].map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                role="radio"
                                aria-checked={billing === key}
                                onClick={() => setBilling(key)}
                                style={{ border: 'none', cursor: 'pointer', borderRadius: 999, padding: '8px 18px', fontSize: 13, fontWeight: 700, background: billing === key ? '#1a1a1a' : 'transparent', color: billing === key ? '#fff' : '#374151' }}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(max(230px, calc((100% - 60px) / 4)), 1fr))', gap: 20, alignItems: 'stretch' }}>
                    {PLAN_KEYS.map((planKey) => {
                        const p = PLANS[planKey];
                        const isCurrent = isCurrentChoice(planKey);
                        const yearlyCard = isYearly && p.price.monthly > 0;
                        const isHighlightPlan = planKey === 'starter';
                        const btn = getBtn(planKey);
                        return (
                            <div key={planKey} style={{ background: '#fff', borderRadius: 16, border: `${isHighlightPlan ? '2px' : '1px'} solid ${isHighlightPlan ? '#1a9de0' : isCurrent ? '#1a1a1a' : '#e5e7eb'}`, boxShadow: isHighlightPlan ? '0 8px 32px rgba(26,157,224,0.14)' : isCurrent ? '0 4px 16px rgba(0,0,0,0.08)' : '0 1px 4px rgba(0,0,0,0.05)', overflow: 'hidden', display: 'flex', flexDirection: 'column', position: 'relative' }}>

                                {isCurrent && (
                                    <div style={{ position: 'absolute', top: 12, right: 12, background: '#1a1a1a', color: '#fff', fontSize: 10, fontWeight: 700, padding: '3px 10px', borderRadius: 999, letterSpacing: '0.3px' }}>ACTIVE</div>
                                )}

                                <div style={{ padding: '9px 22px', background: isHighlightPlan ? '#1a9de0' : '#f9fafb', borderBottom: `1px solid ${isHighlightPlan ? '#0e8bc8' : '#e5e7eb'}` }}>
                                    <span style={{ fontSize: 11, fontWeight: 700, color: isHighlightPlan ? '#fff' : '#6b7280', letterSpacing: '0.3px' }}>
                                        {CARD_BADGES[planKey]}
                                    </span>
                                </div>

                                <div style={{ padding: '22px 22px 0', flex: 1, display: 'flex', flexDirection: 'column' }}>
                                    <Text as="h2" variant="headingLg" fontWeight="bold">{p.label}</Text>
                                    <div style={{ marginTop: 2 }}><Text as="p" variant="bodyXs" tone="subdued">{p.tagline}</Text></div>

                                    <div style={{ margin: '16px 0 4px', display: 'flex', alignItems: 'flex-end', gap: 6 }}>
                                        <span style={{ fontSize: 40, fontWeight: 800, color: '#1a1a1a', lineHeight: 1 }}>${yearlyCard ? p.price.annual : p.price.monthly}</span>
                                        <span style={{ fontSize: 14, color: '#6b7280', marginBottom: 5 }}>{yearlyCard ? '/ year' : '/ month'}</span>
                                    </div>
                                    <Text as="p" variant="bodyXs" tone={isHighlightPlan || yearlyCard ? 'success' : 'subdued'}>
                                        {p.price.monthly === 0
                                            ? 'Always free'
                                            : yearlyCard
                                                ? `Billed yearly — $${(p.price.annual / 12).toFixed(2)}/month, 2 months free`
                                                : 'Billed monthly — cancel anytime'}
                                    </Text>

                                    <Divider />

                                    <div style={{ margin: '14px 0', display: 'flex', alignItems: 'center', gap: 8, background: '#1a1a1a', borderRadius: 8, padding: '9px 14px' }}>
                                        <span style={{ display: 'flex', alignItems: 'center', width: 16, height: 16, flexShrink: 0 }}><Icon source={TargetIcon} tone="base" /></span>
                                        <span style={{ fontSize: 12, fontWeight: 700, color: '#fff' }}>
                                            {ordersLine(planKey)}
                                        </span>
                                    </div>

                                    {/* The plan's button right under its order range, so it's seen before the feature list. */}
                                    <button
                                        onClick={() => handleSelect(planKey)}
                                        disabled={btn.variant === 'current' || isSubmitting}
                                        style={{ width: '100%', padding: '12px 0', marginBottom: 14, borderRadius: 10, fontSize: 14, fontWeight: 700, transition: 'opacity 0.15s', ...btnStyle(btn.variant) }}
                                        onMouseOver={e => { if (btn.variant !== 'current') e.currentTarget.style.opacity = '0.85'; }}
                                        onMouseOut={e => { e.currentTarget.style.opacity = '1'; }}
                                    >
                                        {isSubmitting ? 'Please wait…' : btn.label}
                                    </button>

                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 20 }}>
                                        <Text as="p" variant="bodyXs" fontWeight="bold" tone="subdued">Every feature included:</Text>
                                        {FEATURE_ROWS.map((featureKey) => {
                                            const state = FEATURES[featureKey].states[planKey];
                                            const icon = featureIcon(state);
                                            const isHighlighted = highlight === featureKey;
                                            return (
                                                <div key={featureKey} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, background: isHighlighted ? '#fffbeb' : 'transparent', borderRadius: 6, padding: isHighlighted ? '2px 4px' : 0 }}>
                                                    <span style={{ display: 'flex', alignItems: 'center', width: 16, height: 16, flexShrink: 0, marginTop: 1 }}>
                                                        <Icon source={icon.source} tone={icon.tone} />
                                                    </span>
                                                    <Text as="p" variant="bodyXs" tone={state === 'locked' ? 'subdued' : undefined}>
                                                        {featureRowLabel(featureKey, planKey, state)}
                                                    </Text>
                                                </div>
                                            );
                                        })}
                                        {/* FBT's AI pairing spends these credits (services/ai-credits.server.js). */}
                                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
                                            <span style={{ display: 'flex', alignItems: 'center', width: 16, height: 16, flexShrink: 0, marginTop: 1 }}>
                                                <Icon source={CheckCircleIcon} tone="success" />
                                            </span>
                                            <Text as="p" variant="bodyXs" fontWeight="semibold">
                                                {`AI pairing for FBT — ${p.aiBrixCredits} credits / month`}
                                            </Text>
                                        </div>
                                    </div>
                                </div>

                            </div>
                        );
                    })}
                </div>

                <div style={{ textAlign: 'center', paddingBottom: 8 }}>
                    <Text as="p" variant="bodyXs" tone="subdued">
                        {isYearly
                            ? `Yearly plans include a ${effectiveTrialDays}-day free trial, then one payment a year. No extra charges on any plan: past its monthly orders your storefront features pause until next month, and AI pairing stops at the monthly credits. Leaving a yearly plan takes effect when the paid year ends.`
                            : `All paid plans include a ${effectiveTrialDays}-day free trial. No extra charges: past a plan's monthly orders your storefront features pause until next month, and AI pairing stops at the monthly credits. Cancel anytime.`}
                    </Text>
                </div>

                <div style={{ height: 72 }} />
            </div>

            {downgradeConfirm && (
                <Modal
                    open
                    onClose={() => setDowngradeConfirm(false)}
                    title="Downgrade to Free?"
                    primaryAction={{
                        content: isSubmitting ? 'Downgrading…' : 'Downgrade to Free',
                        onAction: confirmDowngrade,
                        loading: isSubmitting,
                        destructive: true,
                    }}
                    secondaryActions={[{ content: 'Cancel', onAction: () => setDowngradeConfirm(false) }]}
                >
                    <Modal.Section>
                        <BlockStack gap="300">
                            <Text as="p">
                                Downgrading cancels your current subscription. Free keeps every feature for up to{' '}
                                {PLANS.free.orderCap} orders a month; past that your storefront widgets pause until next
                                month. Your saved designs are kept — nothing is deleted.
                            </Text>
                        </BlockStack>
                    </Modal.Section>
                </Modal>
            )}
        </Page>
    );
}
