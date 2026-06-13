const express = require('express');
const { prisma } = require('../config/database');
const { asyncHandler } = require('../middleware/errorHandler');
const { syncShopPurchaseOrders } = require('../services/shopifySync');

const router = express.Router();

// GET /api/purchase-orders?page=1&limit=20&status=&supplierId=
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const where = { shopId: req.shopId };
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.supplierId) where.supplierId = String(req.query.supplierId);

    const [data, total] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where,
        include: { _count: { select: { lineItems: true } } },
        orderBy: { orderedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.purchaseOrder.count({ where }),
    ]);

    res.json({ data, total, page, totalPages: Math.ceil(total / limit) });
  })
);

// GET /api/purchase-orders/:id  (with lineItems)
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const po = await prisma.purchaseOrder.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      include: { lineItems: true, supplier: true },
    });
    if (!po) return res.status(404).json({ error: 'Purchase order not found', code: 'NOT_FOUND' });
    res.json(po);
  })
);

// POST /api/purchase-orders/sync — trigger immediate sync from Shopify
router.post(
  '/sync',
  asyncHandler(async (req, res) => {
    const result = await syncShopPurchaseOrders(
      req.shopId,
      req.shop.shopDomain,
      req.shop.accessToken,
      { plaintextToken: req.shop.decryptedAccessToken }
    );
    res.json({ synced: result.synced, message: `${result.created} created, ${result.updated} updated` });
  })
);

// GET /api/purchase-orders/:id/line-items
router.get(
  '/:id/line-items',
  asyncHandler(async (req, res) => {
    const po = await prisma.purchaseOrder.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      select: { id: true },
    });
    if (!po) return res.status(404).json({ error: 'Purchase order not found', code: 'NOT_FOUND' });
    const lineItems = await prisma.pOLineItem.findMany({ where: { purchaseOrderId: po.id } });
    res.json(lineItems);
  })
);

module.exports = router;
