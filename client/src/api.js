// Centralized API client. In production (embedded), App Bridge supplies a session
// token via the Authorization header. In local dev there is no host/token, so we fall
// back to the x-shopify-shop-domain header that the backend's dev auth path accepts.
const DEV_SHOP = import.meta.env.VITE_DEV_SHOP || 'po-reconcile-dev.myshopify.com';

let getSessionToken = null;
export function setSessionTokenGetter(fn) {
  getSessionToken = fn;
}

async function authHeaders() {
  const headers = {};
  if (getSessionToken) {
    try {
      const token = await getSessionToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      /* fall through to dev header */
    }
  }
  if (!headers.Authorization) {
    headers['x-shopify-shop-domain'] = DEV_SHOP;
  }
  return headers;
}

async function request(path, { method = 'GET', body, raw = false } = {}) {
  const headers = await authHeaders();
  const opts = { method, headers };
  if (body instanceof FormData) {
    opts.body = body;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }

  const res = await fetch(`/api${path}`, opts);
  if (raw) return res;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.code = data && data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  get: (p) => request(p),
  post: (p, body) => request(p, { method: 'POST', body }),
  patch: (p, body) => request(p, { method: 'PATCH', body }),
  del: (p) => request(p, { method: 'DELETE' }),
  upload: (p, formData) => request(p, { method: 'POST', body: formData }),
  rawGet: (p) => request(p, { raw: true }),
};
