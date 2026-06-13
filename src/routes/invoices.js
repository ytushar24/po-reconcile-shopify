const fs = require('fs').promises;
const express = require('express');
const { prisma } = require('../config/database');
const { asyncHandler } = require('../middleware/errorHandler');
const upload = require('../middleware/upload');
const { parseInvoice } = require('../services/invoiceParser');
const logger = require('../utils/logger');

const router = express.Router();

// GET /api/invoices?page&limit&supplierId&parseStatus
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const where = { shopId: req.shopId };
    if (req.query.supplierId) where.supplierId = String(req.query.supplierId);
    if (req.query.parseStatus) where.parseStatus = String(req.query.parseStatus);

    const [data, total] = await Promise.all([
      prisma.supplierInvoice.findMany({
        where,
        include: { _count: { select: { lineItems: true } } },
        orderBy: { uploadedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.supplierInvoice.count({ where }),
    ]);

    res.json({ data, total, page, totalPages: Math.ceil(total / limit) });
  })
);

// GET /api/invoices/:id  (with lineItems)
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const invoice = await prisma.supplierInvoice.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      include: { lineItems: true, supplier: true },
    });
    if (!invoice) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    res.json(invoice);
  })
);

// GET /api/invoices/:id/status
router.get(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const invoice = await prisma.supplierInvoice.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      include: { lineItems: true },
    });
    if (!invoice) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });
    res.json({
      parseStatus: invoice.parseStatus,
      lineItems: invoice.parseStatus === 'done' ? invoice.lineItems : undefined,
      parseError: invoice.parseStatus === 'failed' ? invoice.parseError : undefined,
    });
  })
);

// POST /api/invoices/upload  (multipart/form-data: file, supplierId?)
router.post(
  '/upload',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded', code: 'NO_FILE' });
    }

    let supplierName = 'Unknown Supplier';
    const supplierId = req.body.supplierId || null;
    if (supplierId) {
      const supplier = await prisma.supplier.findFirst({
        where: { id: supplierId, shopId: req.shopId },
      });
      if (supplier) supplierName = supplier.name;
    }

    const invoice = await prisma.supplierInvoice.create({
      data: {
        shopId: req.shopId,
        supplierId,
        supplierName,
        fileName: req.file.filename,
        filePath: req.file.path,
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
        parseStatus: 'pending',
      },
    });

    // Trigger parsing asynchronously — the endpoint returns immediately.
    parseInvoice(invoice.id).catch((err) =>
      logger.error(`Async invoice parse failed for ${invoice.id}: ${err.message}`)
    );

    res.status(202).json({ invoiceId: invoice.id, status: 'processing' });
  })
);

// DELETE /api/invoices/:id — delete record and file from disk
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const invoice = await prisma.supplierInvoice.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
    });
    if (!invoice) return res.status(404).json({ error: 'Invoice not found', code: 'NOT_FOUND' });

    await prisma.supplierInvoice.delete({ where: { id: invoice.id } });
    try {
      await fs.unlink(invoice.filePath);
    } catch (err) {
      logger.warn(`Could not delete file ${invoice.filePath}: ${err.message}`);
    }

    res.json({ deleted: true });
  })
);

module.exports = router;
