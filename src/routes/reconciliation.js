const express = require('express');
const { prisma } = require('../config/database');
const { asyncHandler } = require('../middleware/errorHandler');
const { reconcile } = require('../services/reconciler');
const { generateDisputeReport } = require('../services/reportGenerator');

const router = express.Router();

// GET /api/reconciliation — list all reconciliations for this shop
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const [data, total] = await Promise.all([
      prisma.reconciliation.findMany({
        where: { shopId: req.shopId },
        include: {
          _count: { select: { discrepancies: true } },
          purchaseOrder: { select: { shopifyPONumber: true, supplierName: true } },
          invoice: { select: { invoiceNumber: true, supplierName: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.reconciliation.count({ where: { shopId: req.shopId } }),
    ]);

    res.json({ data, total, page, totalPages: Math.ceil(total / limit) });
  })
);

// GET /api/reconciliation/:id — with discrepancies
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const reconciliation = await prisma.reconciliation.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      include: {
        discrepancies: true,
        purchaseOrder: { include: { lineItems: true } },
        invoice: { include: { lineItems: true } },
      },
    });
    if (!reconciliation) {
      return res.status(404).json({ error: 'Reconciliation not found', code: 'NOT_FOUND' });
    }
    res.json(reconciliation);
  })
);

// POST /api/reconciliation — run the comparison engine
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { purchaseOrderId, invoiceId } = req.body;
    if (!purchaseOrderId || !invoiceId) {
      return res
        .status(400)
        .json({ error: 'purchaseOrderId and invoiceId are required', code: 'MISSING_FIELDS' });
    }

    try {
      const reconciliation = await reconcile(purchaseOrderId, invoiceId, req.shopId);
      res.status(201).json(reconciliation);
    } catch (err) {
      if (err.message === 'Unauthorized') {
        return res.status(403).json({ error: 'Unauthorized', code: 'FORBIDDEN' });
      }
      if (/not found/i.test(err.message)) {
        return res.status(404).json({ error: err.message, code: 'NOT_FOUND' });
      }
      throw err;
    }
  })
);

// GET /api/reconciliation/:id/report — generate & stream dispute report PDF
router.get(
  '/:id/report',
  asyncHandler(async (req, res) => {
    const reconciliation = await prisma.reconciliation.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      include: {
        discrepancies: true,
        purchaseOrder: true,
        invoice: true,
      },
    });
    if (!reconciliation) {
      return res.status(404).json({ error: 'Reconciliation not found', code: 'NOT_FOUND' });
    }

    const fileName = `dispute-report-${reconciliation.purchaseOrder?.shopifyPONumber || reconciliation.id}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    await generateDisputeReport(reconciliation, res);
  })
);

// PATCH /api/reconciliation/:id — update status / merchant notes
router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.reconciliation.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      select: { id: true },
    });
    if (!existing) {
      return res.status(404).json({ error: 'Reconciliation not found', code: 'NOT_FOUND' });
    }

    const data = {};
    if (req.body.status !== undefined) {
      const allowed = ['pending', 'reviewed', 'disputed', 'approved'];
      if (!allowed.includes(req.body.status)) {
        return res.status(400).json({ error: 'Invalid status', code: 'INVALID_STATUS' });
      }
      data.status = req.body.status;
    }
    if (req.body.merchantNotes !== undefined) data.merchantNotes = String(req.body.merchantNotes);

    const updated = await prisma.reconciliation.update({ where: { id: existing.id }, data });
    res.json(updated);
  })
);

module.exports = router;
