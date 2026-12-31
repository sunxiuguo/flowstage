import { describe, expect, it, vi } from 'vitest';
import {
  formatBookingSummary,
  sanitizePageUrl,
  submitFlowStageLead,
  validateLeadInput,
} from '../../utils/leadApi';

describe('FlowStage lead intake API client', () => {
  it('validates email and plan before making network requests', async () => {
    expect(validateLeadInput({ plan: '', email: 'ops@acme.io' })).toMatch(/plan/i);
    expect(validateLeadInput({ plan: '48h-sprint-299', email: 'not-an-email' })).toMatch(/email/i);
    const mockFetch = vi.fn();
    const res = await submitFlowStageLead(
      {
        product: 'flowstage',
        plan: '48h-sprint-299',
        email: 'bad',
        paymentMethod: 'usd-invoice',
      },
      mockFetch as unknown as typeof fetch,
    );
    expect(res.ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('submits valid requests and returns the server reference ID', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        ok: true,
        ref: 'LD-20261231-ABC123',
        receivedAt: '2026-12-31T16:00:00Z',
        paymentOptions: { afdianCny: 'https://afdian.com/a/neatjar' },
      }),
    }));

    const res = await submitFlowStageLead(
      {
        product: 'flowstage',
        plan: '48h Single-Instance Sprint ($299 / ¥1,999)',
        email: 'CTO@Acme.IO',
        projectUrl: '12 self-hosted n8n workflows',
        paymentMethod: 'usd-invoice',
        notes: 'Need PR gate + staging to prod cutover this week',
        pageUrl: 'https://sunxiuguo.github.io/flowstage/?token=secret#pricing',
      },
      mockFetch as unknown as typeof fetch,
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.ref).toBe('LD-20261231-ABC123');
    }
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = JSON.parse(String(init.body));
    expect(parsed.product).toBe('flowstage');
    expect(parsed.email).toBe('cto@acme.io');
    expect(parsed.pageUrl).toBe('https://sunxiuguo.github.io/flowstage/');
    expect(sanitizePageUrl('javascript:alert(1)')).toBe('');
  });

  it('rejects non-201 or synthetic non-persisted ref IDs', async () => {
    const fake200 = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, ref: 'LD-RECEIVED' }),
    }));
    const res = await submitFlowStageLead(
      {
        product: 'flowstage',
        plan: '48h-sprint-299',
        email: 'ops@acme.io',
        paymentMethod: 'usd-invoice',
      },
      fake200 as unknown as typeof fetch,
    );
    expect(res.ok).toBe(false);
  });

  it('gracefully degrades when network fails and formats copyable summary', async () => {
    const mockFetch = vi.fn(async () => {
      throw new Error('offline');
    });
    const payload = {
      product: 'flowstage' as const,
      plan: '48h Multi-Env Sprint ($450)',
      email: 'lead@agency.co',
      paymentMethod: 'afdian-cny' as const,
      notes: '3 client instances',
    };
    const res = await submitFlowStageLead(payload, mockFetch as unknown as typeof fetch);
    expect(res.ok).toBe(false);
    const summary = formatBookingSummary(payload, 'LD-20261231-ABC123');
    expect(summary).toContain('LD-20261231-ABC123');
    expect(summary).toContain('lead@agency.co');
  });
});
