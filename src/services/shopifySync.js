const { Session } = require('@shopify/shopify-api');
const shopify = require('../config/shopify');
const { prisma } = require('../config/database');
const { decrypt } = require('../utils/encryption');
const logger = require('../utils/logger');

// Shopify has no native Purchase Order API. We map Draft Orders onto our PO model:
// each draft order is treated as a PO, and its line items become POLineItems.
const DRAFT_ORDERS_QUERY = `
  query getDraftOrders($cursor: String) {
    draftOrders(first: 50, after: $cursor, sortKey: UPDATED_AT) {
      edges {
        node {
          id
          name
          status
          createdAt
          updatedAt
          note2
          totalPriceSet { shopMoney { amount currencyCode } }
          lineItems(first: 100) {
            edges {
              node {
                title
                sku
                quantity
                vendor
                variantTitle
                variant { id sku title }
                originalUnitPriceSet { shopMoney { amount } }
              }
            }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

function buildSession(shopDomain, decryptedToken) {
  return new Session({
    id: `offline_${shopDomain}`,
    shop: shopDomain,
    state: '',
    isOnline: false,
    accessToken: decryptedToken,
  });
}

// Draft order status enum (OPEN | INVOICE_SENT | COMPLETED) -> our PO status.
function mapStatus(draftStatus) {
  if (draftStatus === 'COMPLETED') return 'closed';
  return 'open';
}

function deriveSupplierName(lineItemNodes) {
  const vendor = lineItemNodes
    .map((n) => n.vendor)
    .find((v) => v && v.trim().length > 0);
  return vendor ? vendor.trim() : 'Unknown Supplier';
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function syncShopPurchaseOrders(shopId, shopDomain, encryptedAccessToken, opts = {}) {
  // Prefer a plaintext token from token-exchange (passed by the route handler)
  // over decrypting the stored one (used by the background cron job).
  const token = opts.plaintextToken || decrypt(encryptedAccessToken);
  const session = buildSession(shopDomain, token);
  const client = new shopify.clients.Graphql({ session });

  let created = 0;
  let updated = 0;
  let cursor = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const response = await client.request(DRAFT_ORDERS_QUERY, {
      variables: { cursor },
    });

    const draftOrders = response?.data?.draftOrders;
    if (!draftOrders) break;

    for (const edge of draftOrders.edges) {
      const node = edge.node;
      const lineItemNodes = node.lineItems.edges.map((e) => e.node);
      const supplierName = deriveSupplierName(lineItemNodes);
      const currency = node.totalPriceSet?.shopMoney?.currencyCode || 'INR';
      const totalAmount = node.totalPriceSet?.shopMoney?.amount || '0';

      const existing = await prisma.purchaseOrder.findUnique({
        where: { shopId_shopifyPOId: { shopId, shopifyPOId: node.id } },
        select: { id: true },
      });

      // Auto-create / fetch the supplier for this PO.
      const supplier = await prisma.supplier.upsert({
        where: { shopId_name: { shopId, name: supplierName } },
        update: {},
        create: { shopId, name: supplierName },
      });

      const lineItemsData = lineItemNodes.map((li) => {
        const unitCost = li.originalUnitPriceSet?.shopMoney?.amount || '0';
        const qty = li.quantity || 0;
        return {
          shopifyVariantId: li.variant?.id || null,
          sku: li.sku || li.variant?.sku || null,
          productTitle: li.title || 'Untitled',
          variantTitle: li.variantTitle || li.variant?.title || null,
          quantityOrdered: qty,
          unitCost,
          totalCost: (Number(unitCost) * qty).toFixed(2),
        };
      });

      await prisma.$transaction(async (tx) => {
        const po = await tx.purchaseOrder.upsert({
          where: { shopId_shopifyPOId: { shopId, shopifyPOId: node.id } },
          update: {
            shopifyPONumber: node.name,
            supplierId: supplier.id,
            supplierName,
            status: mapStatus(node.status),
            currency,
            totalAmount,
            noteFromMerchant: node.note2 || null,
            orderedAt: new Date(node.createdAt),
            syncedAt: new Date(),
          },
          create: {
            shopId,
            shopifyPOId: node.id,
            shopifyPONumber: node.name,
            supplierId: supplier.id,
            supplierName,
            status: mapStatus(node.status),
            currency,
            totalAmount,
            noteFromMerchant: node.note2 || null,
            orderedAt: new Date(node.createdAt),
          },
        });

        // Replace line items so edits on the Shopify side are reflected.
        await tx.pOLineItem.deleteMany({ where: { purchaseOrderId: po.id } });
        if (lineItemsData.length > 0) {
          await tx.pOLineItem.createMany({
            data: lineItemsData.map((li) => ({ ...li, purchaseOrderId: po.id })),
          });
        }
      });

      if (existing) updated += 1;
      else created += 1;
    }

    hasNextPage = draftOrders.pageInfo.hasNextPage;
    cursor = draftOrders.pageInfo.endCursor;

    // Respect Shopify's ~2 req/sec Admin API limit.
    if (hasNextPage) await delay(500);
  }

  logger.info(`Sync for ${shopDomain}: ${created} created, ${updated} updated`);
  return { created, updated, synced: created + updated };
}

module.exports = { syncShopPurchaseOrders };
