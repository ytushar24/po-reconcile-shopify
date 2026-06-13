import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Page,
  Card,
  Box,
  Badge,
  Text,
  BlockStack,
  DataTable,
  Banner,
  SkeletonBodyText,
} from '@shopify/polaris';
import { api } from '../api.js';
import { formatINR, formatDate } from '../format.js';

const PARSE_TONE = { pending: 'attention', processing: 'info', done: 'success', failed: 'critical' };

export default function InvoiceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [invoice, setInvoice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const data = await api.get(`/invoices/${id}`);
        setInvoice(data);
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  if (loading) {
    return (
      <Page title="Invoice" backAction={{ onAction: () => navigate(-1) }}>
        <Card>
          <SkeletonBodyText lines={6} />
        </Card>
      </Page>
    );
  }

  if (error || !invoice) {
    return (
      <Page title="Invoice" backAction={{ onAction: () => navigate(-1) }}>
        <Banner tone="critical" title="Could not load invoice">
          <p>{error || 'Not found'}</p>
        </Banner>
      </Page>
    );
  }

  const rows = (invoice.lineItems || []).map((li) => [
    li.description,
    li.sku || '—',
    li.hsnCode || '—',
    String(li.quantityBilled),
    formatINR(li.unitPrice),
    formatINR(li.totalPrice),
  ]);

  return (
    <Page
      title={invoice.invoiceNumber || 'Invoice'}
      backAction={{ onAction: () => navigate(-1) }}
      titleMetadata={
        <Badge tone={PARSE_TONE[invoice.parseStatus] || 'new'}>{invoice.parseStatus}</Badge>
      }
    >
      <BlockStack gap="400">
        {invoice.parseStatus === 'failed' && (
          <Banner tone="critical" title="Parsing failed">
            <p>{invoice.parseError}</p>
          </Banner>
        )}

        <Card>
          <BlockStack gap="150">
            <Text as="p"><strong>Supplier:</strong> {invoice.supplierName}</Text>
            <Text as="p"><strong>Invoice date:</strong> {formatDate(invoice.invoiceDate)}</Text>
            <Text as="p"><strong>Total:</strong> {formatINR(invoice.totalAmount)}</Text>
            <Text as="p"><strong>GST:</strong> {invoice.gstAmount != null ? formatINR(invoice.gstAmount) : '—'}</Text>
          </BlockStack>
        </Card>

        <Card>
          <BlockStack gap="300">
            <Text as="h2" variant="headingMd">
              Extracted line items
            </Text>
            {rows.length === 0 ? (
              <Text as="p" tone="subdued">No line items extracted.</Text>
            ) : (
              <DataTable
                columnContentTypes={['text', 'text', 'text', 'numeric', 'numeric', 'numeric']}
                headings={['Description', 'SKU', 'HSN', 'Qty', 'Unit price', 'Total']}
                rows={rows}
              />
            )}
          </BlockStack>
        </Card>
      </BlockStack>
    </Page>
  );
}
