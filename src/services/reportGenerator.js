const PDFDocument = require('pdfkit');

// Standard PDF fonts (Helvetica) have no ₹ glyph — use "Rs." in generated PDFs.
function money(value) {
  const n = Number(value || 0);
  return `Rs. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

// Streams a dispute-report PDF for a reconciliation (must include purchaseOrder,
// invoice, and discrepancies) into the provided writable stream. Resolves on finish.
function generateDisputeReport(reconciliation, stream) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    doc.on('error', reject);
    stream.on('error', reject);
    stream.on('finish', resolve);
    doc.pipe(stream);

    const po = reconciliation.purchaseOrder || {};
    const invoice = reconciliation.invoice || {};
    const discrepancies = reconciliation.discrepancies || [];
    const totalDiff = Number(reconciliation.totalDifference || 0);

    // Header
    doc.fontSize(20).font('Helvetica-Bold').text('Invoice Dispute Report', { align: 'left' });
    doc.moveDown(0.3);
    doc.fontSize(9).font('Helvetica').fillColor('#666')
      .text(`Generated ${formatDate(new Date())}  |  Reconciliation ID: ${reconciliation.id}`);
    doc.fillColor('#000').moveDown(1);

    // Parties / references
    doc.fontSize(11).font('Helvetica-Bold').text('Purchase Order');
    doc.font('Helvetica').fontSize(10)
      .text(`PO Number: ${po.shopifyPONumber || '—'}`)
      .text(`Supplier: ${po.supplierName || '—'}`)
      .text(`Ordered: ${formatDate(po.orderedAt)}`)
      .text(`Agreed Total: ${money(reconciliation.totalPOAmount)}`);
    doc.moveDown(0.5);

    doc.fontSize(11).font('Helvetica-Bold').text('Supplier Invoice');
    doc.font('Helvetica').fontSize(10)
      .text(`Invoice Number: ${invoice.invoiceNumber || '—'}`)
      .text(`Invoice Date: ${formatDate(invoice.invoiceDate)}`)
      .text(`Invoiced Total: ${money(reconciliation.totalInvAmount)}`);
    doc.moveDown(1);

    // Headline impact
    const overcharged = totalDiff > 0;
    doc.fontSize(14).font('Helvetica-Bold')
      .fillColor(overcharged ? '#b00020' : '#1a7f37')
      .text(
        overcharged
          ? `Net Overcharge: ${money(totalDiff)}`
          : totalDiff < 0
            ? `Net Undercharge: ${money(Math.abs(totalDiff))}`
            : 'No financial difference detected'
      );
    doc.fillColor('#000').moveDown(0.5);

    if (reconciliation.summary) {
      doc.fontSize(10).font('Helvetica-Oblique').text(reconciliation.summary, { align: 'left' });
      doc.font('Helvetica').moveDown(1);
    }

    // Discrepancy detail
    doc.fontSize(12).font('Helvetica-Bold').text(`Discrepancies (${discrepancies.length})`);
    doc.moveDown(0.5);

    if (discrepancies.length === 0) {
      doc.fontSize(10).font('Helvetica').text('No discrepancies found. Invoice matches the purchase order.');
    } else {
      discrepancies.forEach((d, i) => {
        doc.fontSize(10).font('Helvetica-Bold')
          .text(`${i + 1}. ${d.productName}  [${d.type} · ${String(d.severity).toUpperCase()}]`);
        doc.font('Helvetica').fontSize(9).fillColor('#333')
          .text(d.description, { indent: 12 });
        const poCol = `PO: qty ${d.poQty ?? '—'} @ ${d.poUnitPrice != null ? money(d.poUnitPrice) : '—'}`;
        const invCol = `Invoice: qty ${d.invQty ?? '—'} @ ${d.invUnitPrice != null ? money(d.invUnitPrice) : '—'}`;
        doc.text(`${poCol}   |   ${invCol}   |   Impact: ${money(d.financialImpact)}`, { indent: 12 });
        doc.fillColor('#000').moveDown(0.6);
      });
    }

    doc.moveDown(1);
    doc.fontSize(8).font('Helvetica').fillColor('#888')
      .text('This report was generated automatically by PO Reconcile. Please review discrepancies with your supplier.', { align: 'center' });

    doc.end();
  });
}

module.exports = { generateDisputeReport };
