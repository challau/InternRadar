export const SUPABASE_PUBLIC_API_ORIGIN = 'https://tjkzutvckedymecuzyio.supabase.co/functions/v1/internradar-api';

const publicPath = /^\/api\/global\/(?:jobs(?:\/(?:search|trending|\d+))?|companies(?:\/(?:search|\d+(?:\/jobs)?))?|dashboard(?:\/(?:stats|recent-jobs|company-stats))?|monitoring(?:\/status)?)\/?$/;

export function isPublicApiPath(pathname) {
  return publicPath.test(pathname);
}

export async function forwardPublicApi(request, origin = SUPABASE_PUBLIC_API_ORIGIN) {
  const {pathname, search} = new URL(request.url);
  if (!isPublicApiPath(pathname)) {
    return Response.json({error:'API route not found.'}, {status:404});
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return Response.json({error:'Method not allowed.'}, {status:405, headers:{Allow:'GET, HEAD'}});
  }

  try {
    const upstream = await fetch(`${origin.replace(/\/+$/, '')}${pathname}${search}`, {
      method:request.method,
      headers:{Accept:'application/json'},
      redirect:'manual',
      signal:AbortSignal.any([request.signal, AbortSignal.timeout(30_000)])
    });
    if (upstream.headers.get('Content-Type')?.includes('application/json')) {
      return new Response(upstream.body, {
        status:upstream.status,
        headers:{
          'Content-Type':'application/json; charset=utf-8',
          'Cache-Control':upstream.headers.get('Cache-Control') || 'no-store',
          'X-Content-Type-Options':'nosniff'
        }
      });
    }
    await upstream.body?.cancel();
  } catch {
    // The read-only public data service can fail independently of the site.
  }
  return Response.json({error:'Live career data is temporarily unavailable. Try again shortly.'}, {status:503});
}
