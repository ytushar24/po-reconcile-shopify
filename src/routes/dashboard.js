const express = require('express');
const { prisma } = require('../config/database');
const { asyncHandler } = require('../middleware/errorHandler');

const router = express.Router();

// GET /api/dashboard/metrics
router.get(
  '/metrics',
  asyncHandler(async (req, res) => {
    const shopId = req.shopId;
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const [
      totalPOs,
      totalInvoices,
      reconciliationsThisMonth,
      pendingReconciliations,
      overcharges,
      discrepancyGroups,
      recentReconciliations,
    ] = await Promise.all([
      prisma.purchaseOrder.count({ where: { shopId } }),
      prisma.supplierInvoice.count({ where: { shopId } }),
      prisma.reconciliation.count({ where: { shopId, createdAt: { gte: startOfMonth } } }),
      prisma.reconciliation.count({ where: { shopId, status: 'pending' } }),
      prisma.reconciliation.findMany({
        where: { shopId, totalDifference: { gt: 0 } },
        select: { totalDifference: true },
      }),
      prisma.discrepancy.groupBy({
        by: ['type'],
        where: { reconciliation: { shopId } },
        _count: { type: true },
        orderBy: { _count: { type: 'desc' } },
      }),
      prisma.reconciliation.findMany({
        where: { shopId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          purchaseOrder: { select: { shopifyPONumber: true, supplierName: true } },
        },
      }),
    ]);

    const totalOverchargesFound = overcharges.reduce(
      (sum, r) => sum + Number(r.totalDifference),
      0
    );

    const recentActivity = recentReconciliations.map((r) => ({
      id: r.id,
      poNumber: r.purchaseOrder?.shopifyPONumber || null,
      supplierName: r.purchaseOrder?.supplierName || null,
      status: r.status,
      totalDifference: Number(r.totalDifference),
      createdAt: r.createdAt,
    }));

    res.json({
      totalPOs,
      totalInvoices,
      reconciliationsThisMonth,
      totalOverchargesFound,
      totalOverchargesCount: overcharges.length,
      pendingReconciliations,
      topDiscrepancyType: discrepancyGroups.length > 0 ? discrepancyGroups[0].type : null,
      recentActivity,
    });
  })
);

module.exports = router;
