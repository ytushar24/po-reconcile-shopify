const { Session } = require('@shopify/shopify-api');
const shopify = require('../config/shopify');
const { prisma } = require('../config/database');
const { decrypt } = require('../utils/encryption');
const logger = require('../utils/logger');

const PLANS = {
  growth: {
    name: 'Growth',
    price: 79.0,
    currency: 'USD',
    interval: 'EVERY_30_DAYS',
    trialDays: 14,
    features: ['Unlimited suppliers', 'AI invoice parsing', 'Audit trail', 'Multi-location'],
  },
  pro: {
    name: 'Pro',
    price: 149.0,
    currency: 'USD',
    interval: 'EVERY_30_DAYS',
    trialDays: 14,
    features: ['Everything in Growth', 'Accounting exports', 'Priority support'],
  },
};

// Use test charges everywhere except production so dev installs aren't billed.
const TEST_CHARGES = process.env.NODE_ENV !== 'production';

function buildSession(shopDomain, decryptedToken) {
  return new Session({
    id: `offline_${shopDomain}`,
    shop: shopDomain,
    state: '',
    isOnline: false,
    accessToken: decryptedToken,
  });
}

function graphqlClient(shop) {
  // Prefer the fresh plaintext token set by the auth middleware's token exchange;
  // fall back to decrypting the stored (possibly stale) token for cron jobs.
  const token = shop.decryptedAccessToken || decrypt(shop.accessToken);
  const session = buildSession(shop.shopDomain, token);
  return new shopify.clients.Graphql({ session });
}

const CREATE_SUBSCRIPTION = `
  mutation CreateSubscription($name: String!, $price: Decimal!, $trialDays: Int!, $returnUrl: URL!, $test: Boolean!, $currency: CurrencyCode!) {
    appSubscriptionCreate(
      name: $name
      returnUrl: $returnUrl
      trialDays: $trialDays
      test: $test
      lineItems: [{
        plan: {
          appRecurringPricingDetails: {
            price: { amount: $price, currencyCode: $currency }
            interval: EVERY_30_DAYS
          }
        }
      }]
    ) {
      appSubscription { id status }
      confirmationUrl
      userErrors { field message }
    }
  }
`;

const ACTIVE_SUBSCRIPTIONS = `
  query ActiveSubscriptions {
    currentAppInstallation {
      activeSubscriptions {
        id
        name
        status
        trialDays
        currentPeriodEnd
        createdAt
      }
    }
  }
`;

async function createSubscription(shop, planName) {
  const plan = PLANS[planName];
  if (!plan) throw new Error(`Unknown plan: ${planName}`);

  const client = graphqlClient(shop);
  const returnUrl = `${process.env.APP_URL}/api/billing/callback?shop=${encodeURIComponent(
    shop.shopDomain
  )}`;

  const response = await client.query({
    data: {
      query: CREATE_SUBSCRIPTION,
      variables: {
        name: plan.name,
        price: plan.price,
        trialDays: plan.trialDays,
        returnUrl,
        test: TEST_CHARGES,
        currency: plan.currency,
      },
    },
  });

  const result = response.body.data.appSubscriptionCreate;
  if (result.userErrors && result.userErrors.length > 0) {
    throw new Error(result.userErrors.map((e) => e.message).join('; '));
  }

  // Persist the pending subscription id; activation is confirmed via callback/webhook.
  await prisma.shop.update({
    where: { id: shop.id },
    data: { billingId: result.appSubscription.id, planName },
  });

  return { confirmationUrl: result.confirmationUrl, subscription: result.appSubscription };
}

async function getSubscriptionStatus(shop) {
  try {
    const client = graphqlClient(shop);
    const response = await client.query({ data: { query: ACTIVE_SUBSCRIPTIONS } });
    const subs = response.body.data.currentAppInstallation.activeSubscriptions || [];
    const active = subs.find((s) => s.status === 'ACTIVE') || subs[0] || null;

    let trialDaysLeft = null;
    if (active && active.trialDays && active.createdAt) {
      const trialEnd = new Date(active.createdAt);
      trialEnd.setDate(trialEnd.getDate() + active.trialDays);
      trialDaysLeft = Math.max(0, Math.ceil((trialEnd - new Date()) / (1000 * 60 * 60 * 24)));
    }

    return {
      plan: shop.planName,
      status: active ? active.status : 'inactive',
      trialDaysLeft,
      nextBillingDate: active ? active.currentPeriodEnd : null,
    };
  } catch (err) {
    logger.warn(`Could not fetch subscription status for ${shop.shopDomain}: ${err.message}`);
    return { plan: shop.planName, status: 'unknown', trialDaysLeft: null, nextBillingDate: null };
  }
}

// Reconcile our DB with Shopify after the merchant returns / webhook fires.
async function syncSubscriptionState(shop) {
  const status = await getSubscriptionStatus(shop);
  if (status.status !== 'ACTIVE') {
    await prisma.shop.update({ where: { id: shop.id }, data: { planName: 'free' } });
  }
  return status;
}

module.exports = { PLANS, createSubscription, getSubscriptionStatus, syncSubscriptionState };
