// The hosted game server (a Supabase Edge Function). All the rules live in trial/handler.js.
import { handle } from '../../../trial/handler.js';
import { restStore } from '../../store.js';

const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const store = restStore(`${Deno.env.get('SUPABASE_URL')}/rest/v1`, { apikey: secret, authorization: `Bearer ${secret}` });
const headers = {
  'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'POST, OPTIONS', 'content-type': 'application/json', 'cache-control': 'no-store',
};

Deno.serve(async (r: Request) => {
  if (r.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (r.method !== 'POST') return new Response('{"ok":false,"error":"Use the app."}', { status: 405, headers });
  try {
    const body = await r.text();
    if (body.length > 60000) return new Response('{"ok":false,"error":"Too long."}', { status: 413, headers });
    const out = await handle(JSON.parse(body), { store, now: Date.now(), adminKey: Deno.env.get('BTC_SCOREKEEPER_KEY') });
    return new Response(JSON.stringify(out), { headers });
  } catch (err) {
    console.error(err);
    return new Response('{"ok":false,"error":"Something went wrong. Try again."}', { status: 500, headers });
  }
});
