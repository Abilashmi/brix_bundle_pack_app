import { authenticate } from '../shopify.server';
import { getCreditStatus, getCreditHistory } from '../services/ai-credits.server';

// GET /api/ai-credits[?history=1] — the shop's AI prompt-based update credits
// for this billing cycle (read-only, uses none). Plans without credits get
// { entitled: false }.
export async function loader({ request }) {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  try {
    const credits = await getCreditStatus(session.shop);
    const history = url.searchParams.get('history') && credits.entitled ? await getCreditHistory(session.shop, 20) : undefined;
    return Response.json({ success: true, credits, ...(history ? { history } : {}) });
  } catch (error) {
    console.error('[api.ai-credits]', String(error?.message || error).slice(0, 200));
    return Response.json({ success: false, error: 'Could not load your AI credits.' }, { status: 500 });
  }
}
