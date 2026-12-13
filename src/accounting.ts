// Client for the accounting system's API (TAKE_HOME.md section 4). Used exactly as supplied.

export interface Partner {
  partner_code: string;
  name: string;
  aliases: string[];
  registration_no: string;
}
export interface TaxCode {
  tax_code: string;
  rate: number;
  label: string;
}
export interface AccountingRecord {
  accounting_id: string;
  partner_code: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  line_count: number;
}
export interface InvoicePayload {
  partner_code: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  currency: 'JPY';
  lines: { description: string; quantity: number | null; unit: string; unit_price: number | null; amount: number; tax_code: string }[];
  subtotal: number;
  tax_amount: number;
  total_amount: number;
}

/** The API's response envelope: { success, data, error }. */
export interface ApiEnvelope {
  success?: boolean;
  data?: Record<string, unknown> | null;
  error?: { code?: string; message?: string; details?: unknown } | null;
}
/** The API answered. */
export interface Answered {
  answered: true;
  status: number;
  body: ApiEnvelope;
}
/** No usable answer: connection refused, timeout, or a reply that is not the API's JSON. */
export interface NoAnswer {
  answered: false;
  problem: string;
}

export class AccountingAuthorizationError extends Error {}

export class AccountingClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, apiKey: string, timeoutMs: number) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async request(method: string, path: string, body?: unknown): Promise<Answered | NoAnswer> {
    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        method,
        headers: { 'X-API-Key': this.apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return { answered: false, problem: timedOut ? 'no answer within the time limit' : 'could not connect' };
    }
    try {
      return { answered: true, status: response.status, body: (await response.json()) as ApiEnvelope };
    } catch {
      return { answered: false, problem: `reply was not the API's JSON (HTTP ${response.status})` };
    }
  }

  /** For reads: returns data or throws a plain-language error. */
  private async read<T>(path: string, key: string): Promise<T> {
    const result = await this.request('GET', path);
    if (!result.answered) throw new Error(`Accounting API at ${this.baseUrl}: ${result.problem}.`);
    if (result.status === 401 || result.body?.error?.code === 'UNAUTHORIZED')
      throw new AccountingAuthorizationError('Accounting API rejected the API key (check ACCOUNTING_API_KEY).');
    if (!result.body?.success) {
      const code = result.body?.error?.code ?? `HTTP ${result.status}`;
      throw new Error(`Accounting API error ${code} on ${path}.`);
    }
    return result.body.data?.[key] as T;
  }

  partners(): Promise<Partner[]> {
    return this.read('/partners', 'partners');
  }
  taxCodes(): Promise<TaxCode[]> {
    return this.read('/tax-codes', 'tax_codes');
  }
  invoices(): Promise<AccountingRecord[]> {
    return this.read('/invoices', 'invoices');
  }
  register(payload: InvoicePayload): Promise<Answered | NoAnswer> {
    return this.request('POST', '/invoices', payload);
  }

  async healthy(): Promise<boolean> {
    const result = await this.request('GET', '/health');
    return result.answered && result.body?.success === true;
  }
}
