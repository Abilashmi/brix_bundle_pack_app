import React from 'react';
import { Card, FormLayout, TextField, BlockStack, Text, InlineStack, Select } from '@shopify/polaris';
import { useCartEditor } from '../../context/CartEditorContext';
import { ColorField } from './ColorField';
import { SliderField } from '../shared/SliderField';
import { CustomizableLockedSection } from '../plan/PlanGate';
import { ContinueShoppingFields } from '../shared/ContinueShoppingFields';

const CONTINUE_PLACEMENTS = [
  { label: 'Below the Checkout button', value: 'below' },
  { label: 'Above the Checkout button', value: 'above' },
];

export function CheckoutSection() {
  const { footer, updateCheckoutButton } = useCartEditor();
  const { checkoutButton } = footer;

  return (
    <BlockStack gap="400">
      <Text as="p" variant="bodyMd" tone="subdued">
        Customize the checkout button appearance.
      </Text>
      <Card>
        <FormLayout>
          <TextField
            label="Checkout Button Text"
            value={checkoutButton.text}
            onChange={(v) => updateCheckoutButton({ text: v })}
            helpText="Add {price} to show the cart total, for example: Checkout · {price}. The button opens Shopify checkout."
            autoComplete="off"
          />
          <TextField
            label="Footer Text"
            value={checkoutButton.footerText}
            onChange={(v) => updateCheckoutButton({ footerText: v })}
            autoComplete="off"
            helpText="Text displayed below the checkout button"
          />
        </FormLayout>
      </Card>
      <Card>
        <FormLayout>
          <Text as="h3" variant="headingMd">Button Style</Text>
          <InlineStack gap="400">
            <ColorField
              label="Background Color"
              value={checkoutButton.bgColor}
              onChange={(v) => updateCheckoutButton({ bgColor: v })}
            />
            <ColorField
              label="Text Color"
              value={checkoutButton.textColor}
              onChange={(v) => updateCheckoutButton({ textColor: v })}
            />
          </InlineStack>
          <SliderField
            label="Border Radius"
            value={checkoutButton.borderRadius}
            min={0}
            max={24}
            suffix="px"
            onChange={(v) => updateCheckoutButton({ borderRadius: v })}
          />
          <SliderField
            label="Text size"
            value={Number(checkoutButton.fontSize) || 15}
            min={12}
            max={22}
            suffix="px"
            onChange={(v) => updateCheckoutButton({ fontSize: v })}
          />
          <SliderField
            label="Button height (padding top and bottom)"
            value={Number(checkoutButton.paddingY) || 16}
            min={8}
            max={28}
            suffix="px"
            onChange={(v) => updateCheckoutButton({ paddingY: v })}
          />
        </FormLayout>
      </Card>
      <ContinueShoppingFields
        value={checkoutButton.continueShopping}
        onChange={(v) => updateCheckoutButton({ continueShopping: v })}
        placementOptions={CONTINUE_PLACEMENTS}
        intro="Lets shoppers close the cart and keep browsing. Shown while the cart has items (an empty cart has its own button, in Empty Cart)."
      />
      <CustomizableLockedSection featureKey="mobile_swipe_checkout">
      <Card>
        <FormLayout>
          <Text as="h3" variant="headingMd">Mobile Button Type</Text>
          <Text as="p" variant="bodySm" tone="subdued">
            Choose how the checkout button behaves on mobile devices.
          </Text>
          <Select
            label="Button type"
            labelHidden
            options={[
              { label: 'Standard — Tap to checkout', value: 'standard' },
              { label: 'Swipe Slider — Swipe to checkout', value: 'swipe' },
              { label: 'Animated — Tap with animation', value: 'animated' },
            ]}
            value={checkoutButton.mobileButtonType}
            onChange={(v) => updateCheckoutButton({ mobileButtonType: v })}
          />
          {checkoutButton.mobileButtonType === 'swipe' && (
            <Text as="p" variant="bodySm" tone="subdued">
              Switch the live preview to mobile view to see the swipe button.
            </Text>
          )}
          {checkoutButton.mobileButtonType === 'animated' && (
            <Text as="p" variant="bodySm" tone="subdued">
              View your live storefront to see the tap animation — it applies on both mobile and desktop.
            </Text>
          )}
        </FormLayout>
      </Card>
      </CustomizableLockedSection>
    </BlockStack>
  );
}
