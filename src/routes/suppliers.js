const express = require('express');
const { prisma } = require('../config/database');
const { asyncHandler } = require('../middleware/errorHandler');

const router = express.Router();

// GET /api/suppliers — all suppliers with PO count and total spend
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const suppliers = await prisma.supplier.findMany({
      where: { shopId: req.shopId },
      include: { _count: { select: { purchaseOrders: true, invoices: true } } },
      orderBy: { name: 'asc' },
    });

    // Total spend = sum of PO totals per supplier.
    const spendRows = await prisma.purchaseOrder.groupBy({
      by: ['supplierId'],
      where: { shopId: req.shopId, supplierId: { not: null } },
      _sum: { totalAmount: true },
    });
    const spendBySupplier = Object.fromEntries(
      spendRows.map((r) => [r.supplierId, r._sum.totalAmount])
    );

    res.json(
      suppliers.map((s) => ({
        ...s,
        poCount: s._count.purchaseOrders,
        invoiceCount: s._count.invoices,
        totalSpend: spendBySupplier[s.id] || '0',
      }))
    );
  })
);

// GET /api/suppliers/:id — supplier with recent POs and invoices
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const supplier = await prisma.supplier.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      include: {
        purchaseOrders: { orderBy: { orderedAt: 'desc' }, take: 10 },
        invoices: { orderBy: { uploadedAt: 'desc' }, take: 10 },
      },
    });
    if (!supplier) return res.status(404).json({ error: 'Supplier not found', code: 'NOT_FOUND' });
    res.json(supplier);
  })
);

// POST /api/suppliers — create a supplier
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { name, email, phone, address, gstNumber } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'name is required', code: 'VALIDATION' });
    }
    const supplier = await prisma.supplier.create({
      data: { shopId: req.shopId, name: name.trim(), email, phone, address, gstNumber },
    });
    res.status(201).json(supplier);
  })
);

// PATCH /api/suppliers/:id — update supplier details
router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.supplier.findFirst({
      where: { id: req.params.id, shopId: req.shopId },
      select: { id: true },
    });
    if (!existing) return res.status(404).json({ error: 'Supplier not found', code: 'NOT_FOUND' });

    const { name, email, phone, address, gstNumber, notes } = req.body;
    const supplier = await prisma.supplier.update({
      where: { id: existing.id },
      data: { name, email, phone, address, gstNumber, notes },
    });
    res.json(supplier);
  })
);

module.exports = router;
