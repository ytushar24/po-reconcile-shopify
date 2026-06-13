const crypto = require('crypto');
const express = require('express');
const { prisma } = require('../config/database');
const { asyncHandler } = require('../middleware/errorHandler');
const {
  PLANS,
  createSubscription,
  getSubscriptionStatus,
  syncSubscriptionState,
} = require('../services/billingService');
const logger = require('../utils/logger');

const router = express.Router();

// GET /api/billing/plans — advertise the available plans (used by the upgrade UI).
router.get('/plans', (req, res) => {
  res.json({ plans: PLANS });
});

// GET /api/billing/status — current subscription state for the shop.
router.get(
  '/status',
  asyncHandler(async (req, res) => {
    const status = await getSubscriptionStatus(req.shop);
    res.json(status);
  })
);

// POST /api/billing/subscribe { planName } — returns Shopify confirmationUrl.
router.post(
  '/subscribe',
  asyncHandler(async (req, res) => {
    const planName = req.body.planName;
    if (!planName || !PLANS[planName]) {
      return res
        .status(400)
        .json({ error: 'Unknown or missing planName', code: 'INVALID_PLAN' });
    }

    const { confirmationUrl, subscription } = await createSubscription(req.shop, planName);
    res.json({ confirmationUrl, subscription });
  })
);

module.exports = router;

// GET /api/billing/callback — Shopify redirects the merchant here after they
// approve (or decline) the charge. Reconcile our DB, then bounce into the app.
// This is a top-level browser redirect, so it can't carry a session token —
// the shop is resolved from the query param instead of the auth middleware.
async function billingCallbackHandler(req, res) {
  try {
    const shopDomain = req.query.shop ? String(req.query.shop) : null;
    if (!shopDomain) {
      return res.status(400).send('Missing "shop" query parameter');
    }

    const shop = await prisma.shop.findUnique({ where: { shopDomain } });
    if (!shop) {
      return res.status(404).send('Shop not installed');
    }

    await syncSubscriptionState(shop);

    const host = req.query.host;
    const redirectUrl = host
      ? `/?shop=${encodeURIComponent(shopDomain)}&host=${encodeURIComponent(host)}`
      : `https://${shopDomain}/admin/apps/${process.env.SHOPIFY_API_KEY}`;
    return res.redirect(redirectUrl);
  } catch (err) {
    logger.error(`Billing callback failed: ${err.message}`);
    return res.status(500).send('Could not confirm subscription. Please try again.');
  }
}

// POST /api/billing/webhook — Shopify app-subscription lifecycle webhooks.
// Verified with HMAC against the raw request body, so it must be mounted with a
// raw body parser and OUTSIDE the session auth middleware.
function verifyWebhookHmac(req) {
  const hmacHeader = req.get('X-Shopify-Hmac-Sha256');
  if (!hmacHeader || !Buffer.isBuffer(req.body)) return false;
  const digest = crypto
    .createHmac('sha256', process.env.SHOPIFY_API_SECRET)
    .update(req.body) // req.body is a Buffer (express.raw)
    .digest('base64');
  try {
    return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(hmacHeader));
  } catch {
    return false;
  }
}

async function billingWebhookHandler(req, res) {
  if (!verifyWebhookHmac(req)) {
    logger.warn('Rejected billing webhook with invalid HMAC');
    return res.status(401).send('Invalid HMAC');
  }

  // Acknowledge immediately; Shopify retries non-2xx responses.
  res.status(200).send('ok');

  try {
    const topic = req.get('X-Shopify-Topic');
    const shopDomain = req.get('X-Shopify-Shop-Domain');
    const payload = JSON.parse(req.body.toString('utf8'));

    if (topic === 'app_subscriptions/update') {
      const shop = await prisma.shop.findUnique({ where: { shopDomain } });
      if (!shop) {
        logger.warn(`Billing webhook for unknown shop ${shopDomain}`);
        return;
      }

      const sub = payload.app_subscription || {};
      logger.info(
        `Billing webhook ${topic} for ${shopDomain}: subscription ${sub.admin_graphql_api_id} -> ${sub.status}`
      );

      // If the merchant cancelled / froze the charge, drop them back to free.
      if (sub.status && sub.status !== 'ACTIVE') {
        await prisma.shop.update({ where: { id: shop.id }, data: { planName: 'free' } });
      }
    }
  } catch (err) {
    logger.error(`Billing webhook processing failed: ${err.message}`);
  }
}

module.exports.billingCallbackHandler = billingCallbackHandler;
module.exports.billingWebhookHandler = billingWebhookHandler;
