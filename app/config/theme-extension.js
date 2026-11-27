// The "BRIX Combo pages" app embed (extensions/brix-storefront/blocks/brix_combo.liquid).
// It loads combo-page.js, which renders published Build a Combo pages, so combo pages
// need it switched on in the theme.
export const COMBO_EMBED_HANDLE = 'brix_combo';
export const COMBO_EMBED_NAME = 'BRIX Combo pages';

// The extension's uid is assigned by the Shopify CLI the first time the extension is
// registered and written into extensions/brix-storefront/shopify.extension.toml. Put it
// here to deep-link straight to this embed; until then the link just opens the App
// embeds panel of the theme editor.
export const EXTENSION_UUID = '';

export function comboEmbedEditorUrl(shop) {
  const base = `https://${shop}/admin/themes/current/editor?context=apps`;
  return EXTENSION_UUID ? `${base}&activateAppId=${EXTENSION_UUID}/${COMBO_EMBED_HANDLE}` : base;
}
