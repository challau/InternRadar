import {timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
import process from 'node:process';

export function httpError(status, message, code) {
  return Object.assign(new Error(message), {status, code});
}

export function databaseError(error, message) {
  const missing = ['PGRST202','PGRST205','42P01','42703'].includes(error?.code);
  return httpError(missing ? 503 : 502, missing ? 'Apply the InternRadar migrations to enable this feature.' : message, error?.code);
}

export function requireDatabase(client) {
  if (!client) throw httpError(503, 'This feature requires server-side Supabase configuration.');
  return client;
}

export function isAdminRequest(req) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return process.env.NODE_ENV !== 'production';
  const expected = Buffer.from(`Bearer ${token}`);
  const received = Buffer.from(req.get('authorization') || '');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function rateLimit(max, windowMs, getKey = (req) => req.ip || req.socket.remoteAddress) {
  const windows = new Map();
  let pruneAfter = 0;
  return (req, res, next) => {
    const now = Date.now();
    if (now >= pruneAfter) {
      for (const [key, value] of windows) if (value.expires <= now) windows.delete(key);
      pruneAfter = now + windowMs;
    }
    const key = getKey(req);
    let entry = windows.get(key);
    if (!entry || now >= entry.expires) {
      if (!entry && windows.size >= 20_000) return res.status(429).json({error:'Try again in a moment.'});
      entry = {count:0, expires:now + windowMs};
      windows.set(key, entry);
    }
    if (++entry.count > max) {
      res.set('Retry-After',String(Math.max(1,Math.ceil((entry.expires - now) / 1000))));
      return res.status(429).json({error:'Too many requests. Try again shortly.'});
    }
    next();
  };
}

export function apiErrorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
  if (status >= 500) console.error(JSON.stringify({level:'error',event:'http_failure',method:req.method,status,code:error.code || null}));
  const message = error.type === 'entity.parse.failed' ? 'The request body must be valid JSON.'
    : status === 500 ? 'Unexpected server error.' : error.message;
  res.status(status).json({error:message});
}
