export const LEADS_API_ENDPOINT = 'https://growth-leads-api.sunxiuguo.workers.dev/api/lead';
export const AFDIAN_PAY_URL = 'https://afdian.com/a/neatjar';
export const DIRECT_CONTACT_EMAIL = 'sunxg5512@gmail.com';

export type PaymentRailOption = 'usd-invoice' | 'afdian-cny' | 'upwork' | 'wise' | 'undecided';

export interface LeadSubmissionPayload {
  product: 'flowstage';
  plan: string;
  email: string;
  name?: string;
  company?: string;
  projectUrl?: string;
  paymentMethod: PaymentRailOption;
  notes?: string;
  pageUrl?: string;
  website_hp?: string;
}

export interface LeadSubmissionSuccess {
  ok: true;
  ref: string;
  receivedAt: string;
  message?: string;
  paymentOptions?: {
    afdianCny?: string;
    directEmail?: string;
  };
}

export interface LeadSubmissionFailure {
  ok: false;
  error: string;
}

export type LeadSubmissionResult = LeadSubmissionSuccess | LeadSubmissionFailure;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_REF_RE = /^LD-\d{8}-[A-F0-9]{6}$/;
const MAX_EMAIL_LEN = 180;

export function sanitizePageUrl(raw?: string): string {
  const input =
    raw ?? ((globalThis as { location?: { href?: string } }).location?.href ?? '');
  if (!input.trim()) return '';
  try {
    const parsed = new URL(input);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return `${parsed.origin}${parsed.pathname}`.slice(0, 300);
  } catch {
    return '';
  }
}

export function validateLeadInput(payload: Pick<LeadSubmissionPayload, 'plan' | 'email'>): string | null {
  const email = payload.email.trim();
  if (!payload.plan.trim()) return 'Please select a plan or sprint package.';
  if (email.length > MAX_EMAIL_LEN) return 'Email address is too long (max 180 characters).';
  if (!EMAIL_RE.test(email)) return 'Please enter a valid work email address.';
  return null;
}

export async function submitFlowStageLead(
  payload: LeadSubmissionPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<LeadSubmissionResult> {
  const validationError = validateLeadInput(payload);
  if (validationError) {
    return { ok: false, error: validationError };
  }

  try {
    const response = await fetchImpl(LEADS_API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product: 'flowstage',
        plan: payload.plan.trim(),
        email: payload.email.trim().toLowerCase(),
        name: (payload.name ?? '').trim(),
        company: (payload.company ?? '').trim(),
        projectUrl: (payload.projectUrl ?? '').trim(),
        paymentMethod: payload.paymentMethod,
        notes: (payload.notes ?? '').trim(),
        pageUrl: sanitizePageUrl(payload.pageUrl),
        website_hp: payload.website_hp ?? '',
      }),
    });

    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (
      response.status !== 201 ||
      !data ||
      data.ok !== true ||
      typeof data.ref !== 'string' ||
      !VALID_REF_RE.test(data.ref)
    ) {
      const code = typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`;
      return { ok: false, error: `Could not log request (${code}). Use direct email or copy summary below.` };
    }

    return {
      ok: true,
      ref: data.ref,
      receivedAt: typeof data.receivedAt === 'string' ? data.receivedAt : new Date().toISOString(),
      message: typeof data.message === 'string' ? data.message : undefined,
      paymentOptions:
        data.paymentOptions && typeof data.paymentOptions === 'object'
          ? (data.paymentOptions as LeadSubmissionSuccess['paymentOptions'])
          : undefined,
    };
  } catch {
    return {
      ok: false,
      error: 'Network blocked or offline. Copy the request summary or use the backup email link below.',
    };
  }
}

export function formatBookingSummary(payload: LeadSubmissionPayload, ref?: string): string {
  const lines = [
    `FlowStage Commercial Request${ref ? ` (${ref})` : ''}`,
    `Plan: ${payload.plan}`,
    `Email: ${payload.email}`,
    payload.company ? `Team / Company: ${payload.company}` : '',
    payload.projectUrl ? `n8n Scope / URL: ${payload.projectUrl}` : '',
    `Preferred Payment Rail: ${payload.paymentMethod}`,
    payload.notes ? `Notes: ${payload.notes}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}
