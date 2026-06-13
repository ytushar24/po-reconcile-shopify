import { DataTable, Badge, Text } from '@shopify/polaris';
import { formatINR } from '../format.js';

const TYPE_LABEL = {
  PRICE_MISMATCH: 'Price',
  QTY_MISMATCH: 'Quantity',
  EXTRA_ITEM: 'Extra item',
  MISSING_ITEM: 'Missing item',
};

const SEVERITY_TONE = { high: 'critical', medium: 'warning', low: 'info' };

export default function DiscrepancyTable({ discrepancies }) {
  const rows = discrepancies.map((d) => [
    d.productName,
    TYPE_LABEL[d.type] || d.type,
    d.poQty != null ? String(d.poQty) : '—',
    d.poUnitPrice != null ? formatINR(d.poUnitPrice) : '—',
    d.invQty != null ? String(d.invQty) : '—',
    d.invUnitPrice != null ? formatINR(d.invUnitPrice) : '—',
    formatINR(d.financialImpact),
  ]);

  return (
    <DataTable
      columnContentTypes={['text', 'text', 'numeric', 'numeric', 'numeric', 'numeric', 'numeric']}
      headings={['Item', 'Type', 'PO Qty', 'PO Price', 'Inv Qty', 'Inv Price', 'Impact']}
      rows={rows}
    />
  );
}
