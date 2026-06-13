const cron = require('node-cron');
const { prisma } = require('../config/database');
const { syncShopPurchaseOrders } = require('../services/shopifySync');
const logger = require('../utils/logger');

// Run every 6 hours (configurable via PO_SYNC_CRON).
function startPurchaseOrderSyncJob() {
  const schedule = process.env.PO_SYNC_CRON || '0 */6 * * *';

  return cron.schedule(schedule, async () => {
    logger.info('Starting scheduled PO sync for all shops');

    const activeShops = await prisma.shop.findMany({ where: { isActive: true } });

    for (const shop of activeShops) {
      try {
        const result = await syncShopPurchaseOrders(shop.id, shop.shopDomain, shop.accessToken);
        logger.info(
          `Synced shop ${shop.shopDomain}: ${result.created} created, ${result.updated} updated`
        );
      } catch (err) {
        logger.error(`Sync failed for shop ${shop.shopDomain}: ${err.message}`);
        // Continue with next shop — don't let one failure stop others.
      }
    }
  });
}

module.exports = { startPurchaseOrderSyncJob };
