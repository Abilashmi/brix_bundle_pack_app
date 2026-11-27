// Price tags in the cart drawer's Checkout button text, e.g. "Checkout · {price}".
// {price} = the cart total the drawer shows. The storefront drawer fills the same
// tags (cart_drawer_inline.js ccCheckoutText). COD is not part of this app, so its
// tags ({cod_fee}, {cod_price}, {partial_cod_amount}) are left empty, and
// {prepaid_price} is the total (there is no prepaid discount) — exactly what the
// storefront drawer does without BRIX COD. {{tag}} works too.
const PRICE_TAG = /\{\{?\s*(price|cod_fee|cod_price|prepaid_price|saving|partial_cod_amount)\s*\}?\}/g;

export function hasPriceTags(template) {
  return new RegExp(PRICE_TAG.source).test(String(template || ''));
}

/**
 * Fill the price tags in `template`. `values` = { price, prepaid_price, ... }
 * (numbers; a missing one becomes empty), `format` turns a number into money text.
 */
export function fillPriceTags(template, values, format) {
  return String(template || '')
    .replace(PRICE_TAG, (all, key) => {
      const n = values?.[key];
      return n == null || !Number.isFinite(Number(n)) ? '' : format(Number(n));
    })
    .replace(/\s+/g, ' ')
    .trim();
}
