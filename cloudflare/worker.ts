export { GameServer } from './game';

interface Env {
  ASSETS: Fetcher;
  GAME: DurableObjectNamespace;
  CREW_PASSWORD?: string;
  TURN_URLS?: string;
  TURN_USERNAME?: string;
  TURN_CREDENTIAL?: string;
}

const noStore = { 'Cache-Control': 'private, no-store' };
const encode = (text: string) => new TextEncoder().encode(text);
const lifetime = 7 * 24 * 60 * 60;

function login(failed = false) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Join your crew · Big Walking</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100svh;background:#ffefcc;color:#222946;display:grid;place-items:center;font:1.08rem/1.45 system-ui,sans-serif}
main{width:min(26rem,90vw);padding:2rem 0}h1{font-size:clamp(2rem,10vw,3.3rem);line-height:1.1;letter-spacing:-.06em;margin:.4em 0}
i{display:block;width:1.4rem;height:1.4rem;border-radius:100%;background:#dc3427;box-shadow:1.75rem 0 #f6bc13,3.5rem 0 #3677c3}
label{font-weight:700}input,button{font:inherit;padding:.75em;width:100%;border:2px solid;border-radius:.8rem;margin:.4em 0}
button{cursor:pointer;background:#243d89;color:white;border-color:#243d89;font-weight:bold}p[role]{color:#98240a}
</style><main><i></i><h1>Big Walking</h1><p>Ask your host for the shared password. You’ll choose an island or join with a crew code next.</p>
${failed ? '<p role="alert">That password didn’t match. Try again.</p>' : ''}
<form method="post"><label>Server password<input required name="password" type="password" autocomplete="current-password"></label>
<button>Join your crew</button></form></main></html>`, { status: failed ? 401 : 200, headers: {
    ...noStore, 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  } });
}

async function authenticate(req: Request, url: URL, password: string): Promise<Response | null> {
  const isLogin = url.pathname === '/' && req.method === 'POST';
  const cookieName = url.protocol === 'https:' ? '__Host-bigwalk' : 'bigwalk-local';
  const cookie = req.headers.get('Cookie')?.split(/;\s*/).find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const key = await crypto.subtle.importKey('raw', encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign','verify']);
  const payload = (expiry: string) => encode(url.origin + '|' + expiry);
  if (isLogin) {
    if (req.headers.get('Origin') !== url.origin || !req.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')
      || Number(req.headers.get('Content-Length') ?? Infinity) > 4096) return new Response('Invalid login request', { status: 400 });
    const value = new URLSearchParams(await req.text()).get('password') ?? '';
    const digest = (input: string) => crypto.subtle.digest('SHA-256', encode(input));
    if (!crypto.subtle.timingSafeEqual(await digest(password), await digest(value))) return login(true);
    const expiry = String(Date.now() + lifetime * 1000);
    const signature = await crypto.subtle.sign('HMAC', key, payload(expiry));
    const token = expiry + '.' + btoa(String.fromCharCode(...new Uint8Array(signature)));
    // Preserve the invite in the query string. Never redirect to a user-provided host.
    return new Response(null, {status: 303, headers: {
      ...noStore, Location: '/' + url.search,
      'Set-Cookie': `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${lifetime}${url.protocol === 'https:' ? '; Secure' : ''}`,
    }});
  }
  if (cookie && /^\d{13}\.[a-zA-Z0-9+/]{43}=$/.test(cookie)) {
    const [expiry, signature] = cookie.split('.');
    if (Number(expiry) > Date.now() && await crypto.subtle.verify('HMAC', key,
      Uint8Array.from(atob(signature), c => c.charCodeAt(0)), payload(expiry))) return null;
  }
  return url.pathname === '/' ? login() : new Response('Sign in at the game homepage', { status: 401, headers: noStore });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url.href, 301);
    }
    if (!env.CREW_PASSWORD || env.CREW_PASSWORD.trim().length < 16) {
      return new Response('Big Walking is locked. The host must set CREW_PASSWORD as a Worker secret with at least 16 characters, then deploy.', { status: 503, headers: noStore });
    }
    const denied = await authenticate(req, url, env.CREW_PASSWORD);
    if (denied) return denied;
    if (!['GET','HEAD'].includes(req.method)) return new Response(null, {status: 405});
    switch (url.pathname) {
      case '/config': {
        const iceServers: RTCServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
        const urls = env.TURN_URLS?.split(',').map(s => s.trim()).filter(Boolean);
        if (urls?.length && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
          iceServers.push({ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
        }
        return Response.json({ iceServers }, { headers: noStore });
      }
      case '/socket':
        if (req.headers.get('Origin') !== url.origin) return new Response('Wrong origin', {status: 403});
        if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket required', {status: 426});
        return env.GAME.getByName('crew').fetch(req);
      case '/crews':
      case '/health':
        return env.GAME.getByName('crew').fetch(req);
      default:
        return env.ASSETS.fetch(req);
    }
  }
} satisfies ExportedHandler<Env>;
type RTCServer = { urls: string | string[]; username?: string; credential?: string };
