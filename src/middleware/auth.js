const shopify = require('../config/shopify');
const { prisma } = require('../config/database');
const { encrypt } = require('../utils/encryption');
const logger = require('../utils/logger');

// Resolves the current shop for every /api/* request.
//
// When the request carries an App Bridge session token (Bearer JWT), we use
// Shopify's **token exchange** to obtain a fresh, short-lived offline access
// token.  Shopify deprecated non-expiring tokens — the Admin GraphQL API now
// returns 403 for them — so every authenticated request refreshes the token.
//
// IMPORTANT: the bundled @shopify/shopify-api tokenExchange helper does NOT send
// the `expiring=1` flag, so it always returns a *non-expiring* token (which the
// Admin API now rejects with 403). We therefore perform the token exchange
// manually here, adding `expiring: 1` to the request body, per:
// https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/token-exchange
//
// Development: falls back to an x-shopify-shop-domain header or ?shop= query
// param so the API can be exercised with curl/Postman.

const OFFLINE_TOKEN_TYPE = 'urn:shopify:params:oauth:token-type:offline-access-token';
const TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange';
const ID_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:id_token';

// Manual token exchange that requests an EXPIRING offline access token.
// Returns { accessToken, expiresIn, refreshToken } or throws.
async function exchangeForExpiringToken(shopDomain, sessionToken) {
  const res = await fetch(`https://${shopDomain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: process.env.SHOPIFY_API_KEY,
      client_secret: process.env.SHOPIFY_API_SECRET,
      grant_type: TOKEN_EXCHANGE_GRANT,
      subject_token: sessionToken,
      subject_token_type: ID_TOKEN_TYPE,
      requested_token_type: OFFLINE_TOKEN_TYPE,
      expiring: 1, // <-- the critical flag that yields an expiring (accepted) token
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `token exchange failed (${res.status}): ${data.error || data.errors || JSON.stringify(data)}`
    );
  }
  return {
    accessToken: data.access_token,
    expiresIn: data.expires_in,
    refreshToken: data.refresh_token,
  };
}

async function authMiddleware(req, res, next) {
  try {
    let shopDomain = null;
    let freshAccessToken = null;

    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
      const sessionToken = authHeader.substring('Bearer '.length);
      const payload = await shopify.session.decodeSessionToken(sessionToken);
      // `dest` looks like "https://mystore.myshopify.com"
      shopDomain = payload.dest.replace(/^https?:\/\//, '');

      // Exchange the short-lived session token for an EXPIRING offline access token.
      try {
        const { accessToken } = await exchangeForExpiringToken(shopDomain, sessionToken);
        freshAccessToken = accessToken;
      } catch (exchangeErr) {
        logger.warn(`Token exchange failed for ${shopDomain}: ${exchangeErr.message}`);
        // Fall through — we'll try the stored token.
      }
    }

    // Dev fallback: no session token, use header or query param.
    if (!shopDomain && process.env.NODE_ENV !== 'production') {
      shopDomain =
        req.headers['x-shopify-shop-domain'] ||
        (req.query.shop ? String(req.query.shop) : null);
    }

    if (!shopDomain) {
      return res.status(401).json({ error: 'Unauthorized', code: 'NO_SESSION' });
    }

    const shop = await prisma.shop.findUnique({ where: { shopDomain } });
    if (!shop || !shop.isActive) {
      return res.status(401).json({ error: 'Shop not installed', code: 'SHOP_NOT_FOUND' });
    }

    // Persist the fresh token so background jobs (cron sync) can use it.
    if (freshAccessToken) {
      await prisma.shop.update({
        where: { id: shop.id },
        data: { accessToken: encrypt(freshAccessToken) },
      });
      // Attach the plaintext token so downstream services don't need to decrypt.
      shop.decryptedAccessToken = freshAccessToken;
    }

    req.shop = shop;
    req.shopId = shop.id;
    next();
  } catch (err) {
    logger.warn(`Auth middleware rejected request: ${err.message}`);
    return res.status(401).json({ error: 'Invalid session', code: 'INVALID_SESSION' });
  }
}

module.exports = authMiddleware;
