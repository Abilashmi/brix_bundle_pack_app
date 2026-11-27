import { authenticate } from '../shopify.server';
import { getEmbedStatus } from '../services/theme-embed.server';
import { COMBO_EMBED_HANDLE, comboEmbedEditorUrl } from '../config/theme-extension';

// Is the "BRIX Combo pages" app embed switched on in the live theme?
// Called by the Build a Combo builder right after a template is saved, since
// combo pages are only rendered by that embed. `checked: false` means the theme
// couldn't be read, i.e. "unknown" — not "enabled".
export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const status = await getEmbedStatus(session.shop, session.accessToken, COMBO_EMBED_HANDLE);
  return Response.json({ ...status, editorUrl: comboEmbedEditorUrl(session.shop) });
};
