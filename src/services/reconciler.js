const { prisma } = require('../config/database');
const { anthropic } = require('../config/anthropic');

const MODEL = 'claude-opus-4-7';

function calculateSeverity(amount) {
  if (amount > 5000) return 'high';
  if (amount > 1000) return 'medium';
  return 'low';
}

function findMatch(poItem, invoiceItems, matchedInvoiceItems = new Set()) {
  // Never match an invoice line that's already been claimed by another PO line —
  // one invoice line maps to at most one PO line. Without this guard a PO line
  // with no SKU match can fuzzy-match a line already matched by SKU, double
  // counting it and inflating the discrepancy total.
  const available = invoiceItems.filter((i) => !matchedInvoiceItems.has(i.id));

  // Exact SKU match first.
  if (poItem.sku) {
    const exact = available.find(
      (i) => i.sku && i.sku.toLowerCase() === poItem.sku.toLowerCase()
    );
    if (exact) return exact;
  }
  // Fall back to a basic fuzzy name match.
  const needle = poItem.productTitle.toLowerCase().slice(0, 6);
  return available.find((i) => i.description.toLowerCase().includes(needle)) || null;
}

async function generateSummary(po, invoice, discrepancies, totalDifference) {
  if (discrepancies.length === 0) {
    return 'This invoice matches the purchase order perfectly. All quantities and prices are correct.';
  }

  const discrepancyText = discrepancies.map((d) => `- ${d.type}: ${d.description}`).join('\n');
  const invoiceTotal = invoice.totalAmount != null ? invoice.totalAmount : 'unknown';

  try {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 500,
      messages: [
        {
          role: 'user',
          content: `Summarize these invoice discrepancies in 2-3 sentences for a merchant.
Write in simple, direct language. State the total financial impact clearly.
Focus on what the merchant needs to do next.

PO: ${po.shopifyPONumber} | Supplier: ${po.supplierName}
Agreed total: ₹${po.totalAmount} | Invoice total: ₹${invoiceTotal}
Net difference: ₹${totalDifference.toFixed(2)} ${
            totalDifference > 0 ? '(you are being overcharged)' : '(you are being undercharged)'
          }

Discrepancies:
${discrepancyText}`,
        },
      ],
    });
    const textBlock = response.content.find((b) => b.type === 'text');
    return textBlock ? textBlock.text : '';
  } catch (err) {
    // Summary is a nice-to-have — never let it abort the reconciliation.
    const direction = totalDifference > 0 ? 'overcharged' : 'undercharged';
    return `${discrepancies.length} discrepancy(ies) found. Net difference ₹${totalDifference.toFixed(
      2
    )} (you are being ${direction}). (AI summary unavailable: ${err.message})`;
  }
}

async function reconcile(purchaseOrderId, invoiceId, shopId) {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    include: { lineItems: true },
  });
  const invoice = await prisma.supplierInvoice.findUnique({
    where: { id: invoiceId },
    include: { lineItems: true },
  });

  if (!po) throw new Error('Purchase order not found');
  if (!invoice) throw new Error('Invoice not found');
  if (po.shopId !== shopId || invoice.shopId !== shopId) {
    throw new Error('Unauthorized');
  }

  const discrepancies = [];
  const matchedInvoiceItems = new Set();

  for (const poItem of po.lineItems) {
    const invItem = findMatch(poItem, invoice.lineItems, matchedInvoiceItems);

    if (!invItem) {
      discrepancies.push({
        type: 'MISSING_ITEM',
        severity: 'low',
        sku: poItem.sku,
        productName: poItem.productTitle,
        poQty: poItem.quantityOrdered,
        poUnitPrice: poItem.unitCost,
        poTotal: poItem.totalCost,
        invQty: null,
        invUnitPrice: null,
        invTotal: null,
        financialImpact: 0,
        description: `"${poItem.productTitle}" is on the PO but not billed in the invoice.`,
      });
      continue;
    }

    matchedInvoiceItems.add(invItem.id);

    const priceDiff = parseFloat(invItem.unitPrice) - parseFloat(poItem.unitCost);
    if (Math.abs(priceDiff) > 0.01) {
      const impact = priceDiff * parseFloat(invItem.quantityBilled);
      discrepancies.push({
        type: 'PRICE_MISMATCH',
        severity: calculateSeverity(Math.abs(impact)),
        sku: poItem.sku || invItem.sku,
        productName: poItem.productTitle,
        poQty: poItem.quantityOrdered,
        poUnitPrice: poItem.unitCost,
        poTotal: poItem.totalCost,
        invQty: invItem.quantityBilled,
        invUnitPrice: invItem.unitPrice,
        invTotal: invItem.totalPrice,
        financialImpact: impact,
        description: `Price changed from ₹${poItem.unitCost} to ₹${invItem.unitPrice} per unit. On ${
          invItem.quantityBilled
        } units = ₹${Math.abs(impact).toFixed(2)} ${impact > 0 ? 'overcharge' : 'undercharge'}.`,
      });
    }

    const qtyDiff = parseFloat(invItem.quantityBilled) - parseFloat(poItem.quantityOrdered);
    if (Math.abs(qtyDiff) > 0.001) {
      const impact = qtyDiff * parseFloat(invItem.unitPrice);
      discrepancies.push({
        type: 'QTY_MISMATCH',
        severity: calculateSeverity(Math.abs(impact)),
        sku: poItem.sku || invItem.sku,
        productName: poItem.productTitle,
        poQty: poItem.quantityOrdered,
        poUnitPrice: poItem.unitCost,
        poTotal: poItem.totalCost,
        invQty: invItem.quantityBilled,
        invUnitPrice: invItem.unitPrice,
        invTotal: invItem.totalPrice,
        financialImpact: impact,
        description: `Quantity ordered: ${poItem.quantityOrdered}, quantity billed: ${
          invItem.quantityBilled
        }. Difference of ${Math.abs(qtyDiff)} units = ₹${Math.abs(impact).toFixed(2)} ${
          impact > 0 ? 'overcharge' : 'undercharge'
        }.`,
      });
    }
  }

  for (const invItem of invoice.lineItems) {
    if (!matchedInvoiceItems.has(invItem.id)) {
      discrepancies.push({
        type: 'EXTRA_ITEM',
        severity: 'high',
        sku: invItem.sku,
        productName: invItem.description,
        poQty: null,
        poUnitPrice: null,
        poTotal: null,
        invQty: invItem.quantityBilled,
        invUnitPrice: invItem.unitPrice,
        invTotal: invItem.totalPrice,
        financialImpact: parseFloat(invItem.totalPrice),
        description: `"${invItem.description}" is billed in the invoice but was NOT in the original PO.`,
      });
    }
  }

  const totalDifference = discrepancies
    .filter((d) => d.type !== 'MISSING_ITEM')
    .reduce((sum, d) => sum + d.financialImpact, 0);

  const summary = await generateSummary(po, invoice, discrepancies, totalDifference);

  const reconciliation = await prisma.$transaction(async (tx) => {
    return tx.reconciliation.create({
      data: {
        shopId,
        purchaseOrderId,
        invoiceId,
        status: 'pending',
        totalPOAmount: po.totalAmount,
        totalInvAmount: invoice.totalAmount || 0,
        totalDifference,
        summary,
        discrepancies: {
          create: discrepancies.map((d) => ({
            type: d.type,
            severity: d.severity,
            sku: d.sku,
            productName: d.productName,
            poQty: d.poQty,
            poUnitPrice: d.poUnitPrice,
            poTotal: d.poTotal,
            invQty: d.invQty,
            invUnitPrice: d.invUnitPrice,
            invTotal: d.invTotal,
            financialImpact: d.financialImpact,
            description: d.description,
          })),
        },
      },
      include: { discrepancies: true },
    });
  });

  return reconciliation;
}

module.exports = { reconcile, generateSummary, findMatch, calculateSeverity };
