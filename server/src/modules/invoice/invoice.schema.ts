const nullableString = { type: ['string', 'null'] };
const nullableNumber = { type: ['number', 'null'] };

const partySchema = {
  type: 'object',
  properties: {
    name: nullableString,
    originalName: {
      type: ['string', 'null'],
      description: 'Company/person name exactly as printed on the invoice (Japanese, not translated).',
    },
    address: nullableString,
    email: nullableString,
    phone: nullableString,
    taxId: nullableString,
  },
  required: ['name', 'originalName', 'address', 'email', 'phone', 'taxId'],
};

export const invoiceSchema: { [k: string]: unknown } = {
  type: 'object',
  properties: {
    vendor: partySchema,
    customer: partySchema,
    invoiceNumber: nullableString,
    purchaseOrderNumber: nullableString,
    issueDate: {
      type: ['string', 'null'],
      description: 'Invoice issue date, preferably YYYY-MM-DD if clear.',
    },
    dueDate: {
      type: ['string', 'null'],
      description: 'Payment due date, preferably YYYY-MM-DD if clear.',
    },
    currency: {
      type: ['string', 'null'],
      description: 'Always "JPY".',
    },
    subtotal: nullableNumber,
    taxAmount: nullableNumber,
    discountAmount: nullableNumber,
    totalAmount: nullableNumber,
    amountPaid: nullableNumber,
    balanceDue: nullableNumber,
    paymentTerms: nullableString,
    paymentMethod: nullableString,
    lineItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Line description (品名・摘要) exactly as printed, in Japanese.',
          },
          unit: {
            type: ['string', 'null'],
            description: 'Unit of measure if shown (e.g., pcs, hours, 式, 個, 本).',
          },
          quantity: nullableNumber,
          unitPrice: nullableNumber,
          amount: nullableNumber,
          taxCode: {
            type: ['string', 'null'],
            description:
              '"T10" for 10%, "T08" for the 8% reduced rate (※ / 軽減税率), else null.',
          },
        },
        required: ['description', 'unit', 'quantity', 'unitPrice', 'amount', 'taxCode'],
      },
    },
    notes: nullableString,
    detectedLanguage: {
      type: ['string', 'null'],
      description: 'Primary language of the invoice in English (expected: "Japanese").',
    },
    summary: {
      type: 'string',
      description: 'Concise 1-2 sentence English summary of this invoice for the reviewer.',
    },
    confidenceScore: {
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description:
        'Overall extraction confidence score from 0 to 100 based on text legibility, scan/handwriting clarity, and field completeness.',
    },
    confidenceNotes: {
      type: ['string', 'null'],
      description: 'Any illegible fields, arithmetic discrepancies, or ambiguities spotted.',
    },
  },
  required: [
    'vendor',
    'customer',
    'invoiceNumber',
    'purchaseOrderNumber',
    'issueDate',
    'dueDate',
    'currency',
    'subtotal',
    'taxAmount',
    'discountAmount',
    'totalAmount',
    'amountPaid',
    'balanceDue',
    'paymentTerms',
    'paymentMethod',
    'lineItems',
    'notes',
    'detectedLanguage',
    'summary',
    'confidenceScore',
    'confidenceNotes',
  ],
};
