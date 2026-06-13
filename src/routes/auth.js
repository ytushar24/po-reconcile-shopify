const express = require('express');
const shopify = require('../config/shopify');
const { prisma } = require('../config/database');
const { encrypt } = require('../utils/encryption');
const logger = require('../utils/logger');

const router = express.Router();

// GET /auth?shop=mystore.myshopify.com — start Shopify OAuth
router.get('/', async (req, res) => {
  const shop = shopify.utils.sanitizeShop(req.query.shop, false);
  if (!shop) {
    return res.status(400).send('Missing or invalid "shop" query parameter');
  }

  // shopify.auth.begin writes the redirect to Shopify directly onto the response.
  await shopify.auth.begin({
    shop,
    callbackPath: '/auth/callback',
    isOnline: false,
    rawRequest: req,
    rawResponse: res,
  });
});

// GET /auth/callback — Shopify redirects here with the auth code
router.get('/callback', async (req, res) => {
  try {
    const { session } = await shopify.auth.callback({
      rawRequest: req,
      rawResponse: res,
    });

    // Persist shop + encrypted access token.
    await prisma.shop.upsert({
      where: { shopDomain: session.shop },
      update: {
        accessToken: encrypt(session.accessToken),
        isActive: true,
      },
      create: {
        shopDomain: session.shop,
        accessToken: encrypt(session.accessToken),
      },
    });

    logger.info(`OAuth complete for shop ${session.shop}`);

    // Redirect into the embedded app inside Shopify admin.
    const host = req.query.host;
    const redirectUrl = host
      ? `/?shop=${encodeURIComponent(session.shop)}&host=${encodeURIComponent(host)}`
      : `https://${session.shop}/admin/apps/${process.env.SHOPIFY_API_KEY}`;

    return res.redirect(redirectUrl);
  } catch (err) {
    logger.error(`OAuth callback failed: ${err.message}`);
    return res.status(500).send('OAuth failed. Please try installing the app again.');
  }
});

// GET /auth/logout — clear session
router.get('/logout', (req, res) => {
  if (req.session) {
    req.session.destroy(() => res.redirect('/'));
  } else {
    res.redirect('/');
  }
});

module.exports = router;
