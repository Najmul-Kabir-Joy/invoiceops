// The structure the model must return, as a JSON Schema, plus a small validator for it.
// The same schema is sent to the model (structured output) and checked again here,
// because output that does not fit is a processing failure, never something to guess at.
//
// Every value is a string exactly as printed. Conversion to dates, yen and tax codes is
// done afterwards by code (src/convert.ts), so the model never does arithmetic or formatting.

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
  enum?: unknown[];
  description?: string;
};

const printed = (description: string): JsonSchema => ({ type: ['string', 'null'], description });

export const EXTRACTION_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'is_invoice',
    'supplier_name',
    'registration_number',
    'invoice_number',
    'issue_date',
    'due_date',
    'currency',
    'headline_total',
    'lines',
    'subtotal',
    'tax_rows',
    'total',
    'handwriting',
    'unclear_fields',
    'page_count_seen',
  ],
  properties: {
    is_invoice: { type: 'boolean', description: 'True only if the document is a supplier invoice (請求書).' },
    supplier_name: printed('The issuing supplier, as printed. Not the addressee (御中).'),
    registration_number: printed('Tax registration number (登録番号), as printed, e.g. T1234567890123.'),
    invoice_number: printed('Invoice number (請求書番号), as printed.'),
    issue_date: printed('Issue date (発行日), exactly as printed, including era names.'),
    due_date: printed('Payment due date (お支払期日), exactly as printed. The printed value, not a handwritten change.'),
    currency: printed('ISO currency code. JPY when amounts are in yen (¥, 円, or no symbol on a Japanese invoice).'),
    headline_total: printed('The headline amount billed (御請求金額), as printed, with any sign or symbol.'),
    lines: {
      type: 'array',
      description: 'Every line item on every page, in order.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['description', 'quantity', 'unit', 'unit_price', 'tax_rate', 'amount'],
        properties: {
          description: { type: 'string', description: 'Description (品名・摘要), as printed.' },
          quantity: printed('Quantity as printed; null if blank.'),
          unit: printed('Unit (単位) as printed, e.g. 個 or 式; null if blank.'),
          unit_price: printed('Unit price as printed; null if blank.'),
          tax_rate: printed('Tax rate shown for this line (rate column or a mark explained on the page); null if the line shows none.'),
          amount: printed('Line amount as printed, keeping any minus, △ or ▲ sign.'),
        },
      },
    },
    subtotal: printed('Subtotal (小計) as printed.'),
    tax_rows: {
      type: 'array',
      description: 'Each consumption tax row (消費税) printed in the totals.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['rate', 'base', 'tax'],
        properties: {
          rate: printed('Rate as printed, e.g. 10%.'),
          base: printed('Taxable amount printed for this rate (対象), or null if not printed.'),
          tax: printed('Tax amount as printed.'),
        },
      },
    },
    total: printed('Total (合計) as printed.'),
    handwriting: {
      type: 'array',
      description: 'Every handwritten mark, note, stamp text or correction. Empty if none.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'location', 'apparent_meaning'],
        properties: {
          text: { type: 'string', description: 'The handwriting, transcribed.' },
          location: { type: 'string', description: 'Where it is, e.g. "beside the due date".' },
          apparent_meaning: { type: 'string', description: 'What it appears to mean, in English.' },
        },
      },
    },
    unclear_fields: {
      type: 'array',
      description: 'Fields you could not read with confidence. Empty if all were clear.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['field', 'note'],
        properties: {
          field: { type: 'string', description: 'Field name as used in this schema, e.g. lines[2].amount.' },
          note: { type: 'string', description: 'Why it is unclear.' },
        },
      },
    },
    page_count_seen: { type: 'integer', description: 'Number of pages you read.' },
  },
};

/** What a second look returns: a fresh reading of the requested fields only. */
export const REREAD_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['readings'],
  properties: {
    readings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['field', 'printed', 'clear'],
        properties: {
          field: { type: 'string', description: 'The field name exactly as requested.' },
          printed: printed('The value exactly as printed on the document; null if not printed.'),
          clear: { type: 'boolean', description: 'False if the printing is hard to read.' },
        },
      },
    },
  },
};

export interface ModelLine {
  description: string;
  quantity: string | null;
  unit: string | null;
  unit_price: string | null;
  tax_rate: string | null;
  amount: string | null;
}

export interface ModelExtraction {
  is_invoice: boolean;
  supplier_name: string | null;
  registration_number: string | null;
  invoice_number: string | null;
  issue_date: string | null;
  due_date: string | null;
  currency: string | null;
  headline_total: string | null;
  lines: ModelLine[];
  subtotal: string | null;
  tax_rows: { rate: string | null; base: string | null; tax: string | null }[];
  total: string | null;
  handwriting: { text: string; location: string; apparent_meaning: string }[];
  unclear_fields: { field: string; note: string }[];
  page_count_seen: number;
}

export interface ModelReread {
  readings: { field: string; printed: string | null; clear: boolean }[];
}

/**
 * Validates a value against the subset of JSON Schema used above.
 * Returns a list of problems; an empty list means the value fits.
 */
export function validate(value: unknown, schema: JsonSchema, where = '$'): string[] {
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length && !types.some((t) => matchesType(value, t))) {
    return [`${where}: expected ${types.join(' or ')}, got ${describe(value)}`];
  }
  if (schema.enum && !schema.enum.includes(value)) return [`${where}: not one of the allowed values`];

  const problems: string[] = [];
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && schema.properties) {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in record)) problems.push(`${where}.${key}: missing`);
    }
    for (const [key, child] of Object.entries(record)) {
      const childSchema = schema.properties[key];
      if (!childSchema) {
        if (schema.additionalProperties === false) problems.push(`${where}.${key}: not expected`);
        continue;
      }
      problems.push(...validate(child, childSchema, `${where}.${key}`));
    }
  }
  const items = schema.items;
  if (Array.isArray(value) && items) {
    for (const [i, item] of value.entries()) problems.push(...validate(item, items, `${where}[${i}]`));
  }
  return problems;
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    default:
      return false;
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
