const fs = require('fs').promises;
const pdfParse = require('pdf-parse');
const { prisma } = require('../config/database');
const { anthropic } = require('../config/anthropic');
const logger = require('../utils/logger');

const MODEL = 'claude-opus-4-7';

const SYSTEM_PROMPT =
  'You are an expert invoice data extraction system. Extract all line items from ' +
  'supplier invoices accurately. Always respond with valid JSON only. No explanations, ' +
  'no markdown, just the JSON object.';

const EXTRACTION_INSTRUCTIONS = `Extract all information from this supplier invoice.

Return ONLY this JSON structure, nothing else:

{
  "invoiceNumber": "string or null",
  "invoiceDate": "YYYY-MM-DD or null",
  "supplierName": "string",
  "supplierGST": "string or null",
  "currency": "INR",
  "subtotal": number,
  "taxTotal": number or null,
  "grandTotal": number,
  "lineItems": [
    {
      "description": "full product description as written",
      "sku": "product code/SKU if visible, else null",
      "hsnCode": "HSN code if visible, else null",
      "quantity": number,
      "unit": "unit of measure e.g. PCS, KG, MTR",
      "unitPrice": number,
      "discount": number or null,
      "taxRate": number or null (as percentage e.g. 18 for 18%),
      "taxAmount": number or null,
      "totalPrice": number,
      "confidence": number between 0 and 1
    }
  ]
}

Rules:
- All amounts must be numbers (not strings)
- If a field is not found, use null (not empty string)
- Confidence is your certainty that you read this line correctly (0.9+ = very confident)
- If the invoice is unclear or damaged, still extract what you can with lower confidence scores`;

function buildTextPrompt(invoiceText) {
  return [
    {
      type: 'text',
      text: `${EXTRACTION_INSTRUCTIONS}\n\nInvoice content:\n${invoiceText}`,
    },
  ];
}

function buildVisionPrompt(base64Data, mediaType) {
  // Scanned PDFs go through the document block; images through the image block.
  const sourceBlock =
    mediaType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64Data } }
      : { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64Data } };

  return [
    sourceBlock,
    { type: 'text', text: EXTRACTION_INSTRUCTIONS },
  ];
}

// Claude is told not to use markdown, but strip fences defensively before JSON.parse.
function extractJson(rawText) {
  let text = rawText.trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) text = fenceMatch[1].trim();
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(text);
}

async function parseInvoice(invoiceId) {
  const invoice = await prisma.supplierInvoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`);

  await prisma.supplierInvoice.update({
    where: { id: invoiceId },
    data: { parseStatus: 'processing' },
  });

  try {
    const fileBuffer = await fs.readFile(invoice.filePath);

    let content;
    let extractedText = null;

    if (invoice.mimeType === 'application/pdf') {
      // Try text extraction first — free, instant. Fall back to vision for scanned PDFs.
      const pdfData = await pdfParse(fileBuffer);
      extractedText = pdfData.text;
      if (extractedText && extractedText.trim().length > 100) {
        content = buildTextPrompt(extractedText);
      } else {
        extractedText = null;
        content = buildVisionPrompt(fileBuffer.toString('base64'), 'application/pdf');
      }
    } else {
      content = buildVisionPrompt(fileBuffer.toString('base64'), invoice.mimeType);
    }

    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 4096,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content }],
    });

    const textBlock = response.content.find((b) => b.type === 'text');
    if (!textBlock) throw new Error('Claude returned no text content');
    const parsed = extractJson(textBlock.text);

    const lineItems = Array.isArray(parsed.lineItems) ? parsed.lineItems : [];

    await prisma.$transaction(async (tx) => {
      await tx.invoiceLineItem.deleteMany({ where: { invoiceId } });

      if (lineItems.length > 0) {
        await tx.invoiceLineItem.createMany({
          data: lineItems.map((item) => ({
            invoiceId,
            description: item.description || '',
            sku: item.sku ?? null,
            quantityBilled: item.quantity ?? 0,
            unitPrice: item.unitPrice ?? 0,
            totalPrice: item.totalPrice ?? 0,
            taxAmount: item.taxAmount ?? null,
            hsnCode: item.hsnCode ?? null,
            confidence: item.confidence ?? null,
          })),
        });
      }

      await tx.supplierInvoice.update({
        where: { id: invoiceId },
        data: {
          invoiceNumber: parsed.invoiceNumber ?? null,
          invoiceDate: parsed.invoiceDate ? new Date(parsed.invoiceDate) : null,
          supplierName: parsed.supplierName || invoice.supplierName,
          totalAmount: parsed.grandTotal ?? null,
          gstAmount: parsed.taxTotal ?? null,
          rawExtractedText: extractedText || '[Vision mode]',
          parseStatus: 'done',
          parsedAt: new Date(),
        },
      });
    });

    logger.info(`Parsed invoice ${invoiceId}: ${lineItems.length} line items`);
    return { success: true, lineItemCount: lineItems.length };
  } catch (error) {
    await prisma.supplierInvoice.update({
      where: { id: invoiceId },
      data: { parseStatus: 'failed', parseError: error.message },
    });
    throw error;
  }
}

module.exports = { parseInvoice };
