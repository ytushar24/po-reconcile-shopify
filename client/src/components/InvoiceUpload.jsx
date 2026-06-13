import { useState, useCallback, useEffect, useRef } from 'react';
import {
  Modal,
  Box,
  DropZone,
  BlockStack,
  Text,
  Spinner,
  Banner,
  Select,
  DataTable,
  InlineStack,
} from '@shopify/polaris';
import { api } from '../api.js';
import { formatINR } from '../format.js';

// 3-step invoice flow: 1) upload, 2) processing (poll status), 3) review extraction.
export default function InvoiceUpload({ open, onClose, purchaseOrder, onReconciled }) {
  const [step, setStep] = useState('upload');
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [invoiceId, setInvoiceId] = useState(null);
  const [lineItems, setLineItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const pollRef = useRef(null);

  const reset = useCallback(() => {
    setStep('upload');
    setFile(null);
    setError(null);
    setInvoiceId(null);
    setLineItems([]);
    setBusy(false);
    if (pollRef.current) clearInterval(pollRef.current);
  }, []);

  useEffect(() => () => pollRef.current && clearInterval(pollRef.current), []);

  const handleDrop = useCallback((_files, accepted) => {
    if (accepted.length) {
      setFile(accepted[0]);
      setError(null);
    }
  }, []);

  const startUpload = useCallback(async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await api.upload('/invoices/upload', form);
      setInvoiceId(res.invoiceId);
      setStep('processing');

      // Poll status every 3s until done/failed.
      pollRef.current = setInterval(async () => {
        try {
          const status = await api.get(`/invoices/${res.invoiceId}/status`);
          if (status.parseStatus === 'done') {
            clearInterval(pollRef.current);
            setLineItems(status.lineItems || []);
            setStep('review');
          } else if (status.parseStatus === 'failed') {
            clearInterval(pollRef.current);
            setError(status.parseError || 'Invoice parsing failed.');
            setStep('upload');
          }
        } catch (e) {
          clearInterval(pollRef.current);
          setError(e.message);
          setStep('upload');
        }
      }, 3000);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [file]);

  const runReconciliation = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const rec = await api.post('/reconciliation', {
        purchaseOrderId: purchaseOrder.id,
        invoiceId,
      });
      reset();
      onReconciled(rec.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [purchaseOrder, invoiceId, reset, onReconciled]);

  const close = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  const rows = lineItems.map((li) => [
    li.description,
    li.sku || '—',
    String(li.quantityBilled),
    formatINR(li.unitPrice),
    formatINR(li.totalPrice),
  ]);

  let title = 'Upload supplier invoice';
  let primaryAction = { content: 'Upload', onAction: startUpload, disabled: !file, loading: busy };
  if (step === 'processing') {
    title = 'Reading invoice…';
    primaryAction = null;
  } else if (step === 'review') {
    title = 'Review extracted line items';
    primaryAction = { content: 'Looks correct — reconcile', onAction: runReconciliation, loading: busy };
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      primaryAction={primaryAction}
      secondaryActions={[{ content: 'Cancel', onAction: close }]}
    >
      <Modal.Section>
        <BlockStack gap="400">
          {error && (
            <Banner tone="critical" title="Something went wrong" onDismiss={() => setError(null)}>
              <p>{error}</p>
            </Banner>
          )}

          {purchaseOrder && (
            <Text as="p" variant="bodyMd" tone="subdued">
              Matching to {purchaseOrder.shopifyPONumber} · {purchaseOrder.supplierName}
            </Text>
          )}

          {step === 'upload' && (
            <DropZone accept="application/pdf,image/*" type="file" onDrop={handleDrop} allowMultiple={false}>
              {file ? (
                <Box padding="400">
                  <Text as="p">{file.name}</Text>
                </Box>
              ) : (
                <DropZone.FileUpload actionTitle="Add invoice" actionHint="PDF, JPG or PNG up to 20MB" />
              )}
            </DropZone>
          )}

          {step === 'processing' && (
            <InlineStack gap="300" blockAlign="center">
              <Spinner accessibilityLabel="Reading invoice" size="small" />
              <Text as="p">Reading invoice with AI… this can take a few seconds.</Text>
            </InlineStack>
          )}

          {step === 'review' && (
            <BlockStack gap="200">
              <Text as="p" variant="bodyMd">
                Extracted {lineItems.length} line item{lineItems.length === 1 ? '' : 's'}.
              </Text>
              <DataTable
                columnContentTypes={['text', 'text', 'numeric', 'numeric', 'numeric']}
                headings={['Description', 'SKU', 'Qty', 'Unit price', 'Total']}
                rows={rows}
              />
            </BlockStack>
          )}
        </BlockStack>
      </Modal.Section>
    </Modal>
  );
}
