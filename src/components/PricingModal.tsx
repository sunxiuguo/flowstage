import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Mail,
  Send,
  X,
} from 'lucide-react';
import {
  AFDIAN_PAY_URL,
  DIRECT_CONTACT_EMAIL,
  formatBookingSummary,
  type LeadSubmissionPayload,
  type PaymentRailOption,
  submitFlowStageLead,
} from '../utils/leadApi';

interface PricingModalProps {
  open: boolean;
  onClose: () => void;
}

const PLAN_OPTIONS = [
  '48h Single-Instance Setup Sprint ($299 / ¥1,999)',
  '48h Multi-Env / Agency Sprint ($450 / ¥2,999)',
  'Self-Hosted Pro License ($39/mo)',
  'Agency Multi-Client License ($99/mo)',
] as const;

export function PricingModal({ open, onClose }: PricingModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<string>(PLAN_OPTIONS[0]);
  const [email, setEmail] = useState('');
  const [projectUrl, setProjectUrl] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentRailOption>('usd-invoice');
  const [notes, setNotes] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    ref: string;
    message: string;
    submitted: LeadSubmissionPayload;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  const isSprintPlan = (planName: string) => planName.startsWith('48h');
  const sprintCnyAmount = (planName: string) =>
    planName.includes('$450') ? '¥2,999' : '¥1,999';

  const choosePlan = (plan: string) => {
    if (submitting) return;
    setSelectedPlan(plan);
    setReceipt(null);
    setError(null);
    const el = document.getElementById('fs-booking-form');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const currentPayload: LeadSubmissionPayload = {
    product: 'flowstage',
    plan: selectedPlan,
    email,
    projectUrl,
    paymentMethod,
    notes,
    website_hp: honeypot,
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const snapshot: LeadSubmissionPayload = { ...currentPayload };
    setSubmitting(true);
    setError(null);
    const res = await submitFlowStageLead(snapshot);
    setSubmitting(false);
    if (res.ok) {
      setReceipt({
        ref: res.ref,
        message:
          res.message ??
          'Request recorded. Fixed scope confirmation & payment link will arrive within 12 hours.',
        submitted: snapshot,
      });
    } else {
      setError(res.error);
    }
  };

  const activeSummaryPayload = receipt?.submitted ?? currentPayload;
  const activeIsSprint = isSprintPlan(activeSummaryPayload.plan);

  const handleCopySummary = async () => {
    const text = formatBookingSummary(activeSummaryPayload, receipt?.ref);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const backupMailHref = `mailto:${DIRECT_CONTACT_EMAIL}?subject=${encodeURIComponent(
    `FlowStage Request: ${activeSummaryPayload.plan}${receipt ? ` [${receipt.ref}]` : ''}`,
  )}&body=${encodeURIComponent(formatBookingSummary(activeSummaryPayload, receipt?.ref))}`;

  return (
    <div
      className="fs-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="FlowStage Plans & 48h Sprint Booking"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="fs-modal"
        style={{ maxWidth: 900, outline: 'none' }}
      >
        <div className="fs-modal-head">
          <h2>FlowStage Plans — Self-Hosted n8n GitOps Without €667–€800/mo Lock-In</h2>
          <button
            type="button"
            className="fs-btn fs-btn-sm fs-btn-ghost"
            onClick={onClose}
            aria-label="Close plans modal"
          >
            <X size={15} />
          </button>
        </div>

        <div className="fs-modal-body">
          <div className="fs-pricing-grid">
            <div className="fs-tier">
              <div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>Open Source (MIT)</div>
                <div style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
                  Browser workbench, CLI &amp; GitHub Action
                </div>
              </div>
              <div className="fs-tier-price">
                $0<span style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-muted)' }}>/forever</span>
              </div>
              <ul className="fs-tier-list">
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Visual semantic node diff &amp; position-noise filter
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  10 built-in security &amp; prompt-regression rules
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Staging → Prod JSON export &amp; curl scripts
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  GitHub Action PR comments &amp; CI gate
                </li>
              </ul>
              <a
                href="https://github.com/sunxiuguo/flowstage"
                target="_blank"
                rel="noreferrer"
                className="fs-btn"
                style={{ textDecoration: 'none' }}
              >
                Star on GitHub <ExternalLink size={13} />
              </a>
            </div>

            <div className="fs-tier" data-featured="true">
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, fontSize: 15 }}>Self-Hosted Pro</span>
                  <span className="fs-tag fs-tag-added">Teams</span>
                </div>
                <div style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
                  Automated Dev → Staging → Prod promotion
                </div>
              </div>
              <div className="fs-tier-price">
                $39<span style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-muted)' }}>/mo</span>
              </div>
              <ul className="fs-tier-list">
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Live n8n API sync &amp; automated drift detection
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Encrypted credential ID map per environment
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Custom org security rules &amp; Slack approval gates
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  1-click versioned rollback &amp; execution audit trail
                </li>
              </ul>
              <button
                type="button"
                className="fs-btn fs-btn-primary"
                disabled={submitting}
                onClick={() => choosePlan(PLAN_OPTIONS[2])}
              >
                <Send size={13} /> Request Pro License
              </button>
            </div>

            <div className="fs-tier">
              <div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>Agency</div>
                <div style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
                  Multi-client n8n automation shops
                </div>
              </div>
              <div className="fs-tier-price">
                $99<span style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-muted)' }}>/mo</span>
              </div>
              <ul className="fs-tier-list">
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Unlimited client n8n instances &amp; workspaces
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Client handoff security audit reports (PDF/MD)
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Reusable blueprint promotion templates
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Priority onboarding &amp; direct founder support
                </li>
              </ul>
              <button
                type="button"
                className="fs-btn"
                disabled={submitting}
                onClick={() => choosePlan(PLAN_OPTIONS[3])}
              >
                <Send size={13} /> Request Agency Access
              </button>
            </div>
          </div>

          <div className="fs-sprint-card">
            <div className="fs-sprint-head">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--ink-primary)' }}>
                    48h Fixed-Price Setup / Zero-Downtime Migration Sprint ($299–$450 / ¥1,999–¥2,999)
                  </span>
                  <span className="fs-tag fs-tag-added">
                    <Clock size={11} /> 48h SLA · Fixed Scope
                  </span>
                </div>
                <div style={{ color: 'var(--ink-secondary)', fontSize: 13, marginTop: 3 }}>
                  Hands-on self-hosted n8n GitOps setup &amp; staged Staging → Prod cutover with pre-cutover rollback snapshots and zero recurring lock-in.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
                <button
                  type="button"
                  className="fs-btn fs-btn-primary"
                  disabled={submitting}
                  onClick={() => choosePlan(PLAN_OPTIONS[0])}
                >
                  <Send size={13} /> Select $299 Sprint
                </button>
                <button
                  type="button"
                  className="fs-btn"
                  disabled={submitting}
                  onClick={() => choosePlan(PLAN_OPTIONS[1])}
                >
                  Select $450 Multi-Env
                </button>
              </div>
            </div>
            <ul className="fs-sprint-deliverables">
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$299 Single-Instance Sprint (¥1,999 · 48h SLA):</strong> Repo layout + live <code>flowstage.yml</code> PR gate + pre/post 10-rule static audit &amp; config remediation across up to 15 workflows</span>
              </li>
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$450 Multi-Env / Agency Sprint (¥2,999 · 48h SLA):</strong> Everything above plus Staging → Prod credential ID, <code>headerAuth</code> webhook &amp; <code>$env</code> secret remapping + verified n8n API PUT/rollback scripts</span>
              </li>
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>Terms &amp; Settlement:</strong> Fixed scope, 50% deposit or escrow before cutover, up to 2 revision rounds; USD invoice / Upwork / Wise or direct CNY via Afdian (Alipay/WeChat)</span>
              </li>
            </ul>
          </div>

          <section id="fs-booking-form" className="fs-lead-box" aria-label="Book FlowStage Sprint or License">
            <div className="fs-lead-head">
              <div>
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 600 }}>
                  {activeIsSprint
                    ? 'Book 48h Setup Sprint & Get Instant Reference ID'
                    : 'Request Commercial License Onboarding & Quote'}
                </h3>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  {receipt
                    ? `Confirmed for ${receipt.submitted.plan} · Ref ${receipt.ref}`
                    : 'Logged directly to our founder queue — no mail client popup required. Scope & payment link sent within 12 hours.'}
                </div>
              </div>
            </div>

            {receipt ? (
              <div className="fs-lead-success" role="status">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                  <CheckCircle2 size={16} color="#10B981" />
                  <span>Request Logged · Ref <code className="mono">{receipt.ref}</code></span>
                </div>
                <p style={{ margin: '6px 0 10px', fontSize: 13, color: 'var(--ink-secondary)' }}>
                  {activeIsSprint
                    ? receipt.submitted.paymentMethod === 'afdian-cny'
                      ? `${receipt.message} For CNY sprint payment via Afdian, select the ${sprintCnyAmount(receipt.submitted.plan)} tier and include Ref ${receipt.ref} in the order note.`
                      : `${receipt.message} We will email your fixed-scope summary and ${receipt.submitted.paymentMethod} link referencing ${receipt.ref} — no upfront payment required before scope confirmation.`
                    : `${receipt.message} We will email your ${receipt.submitted.plan} onboarding quote and billing link referencing ${receipt.ref} within 12 hours.`}
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {activeIsSprint && receipt.submitted.paymentMethod === 'afdian-cny' && (
                    <a
                      href={AFDIAN_PAY_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="fs-btn fs-btn-primary fs-btn-sm"
                      style={{ textDecoration: 'none' }}
                    >
                      <CreditCard size={13} /> 打开爱发电 ({sprintCnyAmount(receipt.submitted.plan)} · 备注 {receipt.ref}) <ExternalLink size={11} />
                    </a>
                  )}
                  <button type="button" className="fs-btn fs-btn-sm" onClick={() => void handleCopySummary()}>
                    <Copy size={13} /> {copied ? 'Copied Summary' : 'Copy Booking Summary'}
                  </button>
                  <button
                    type="button"
                    className="fs-btn fs-btn-sm fs-btn-ghost"
                    onClick={() => setReceipt(null)}
                  >
                    Submit Another Request
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="fs-lead-form">
                <input
                  type="text"
                  name="website_hp"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }}
                />

                <div className="fs-lead-grid">
                  <label className="fs-lead-field">
                    <span>Plan / Sprint Package</span>
                    <select
                      className="fs-lead-input"
                      value={selectedPlan}
                      onChange={(e) => setSelectedPlan(e.target.value)}
                      disabled={submitting}
                      required
                    >
                      {PLAN_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="fs-lead-field">
                    <span>Work Email *</span>
                    <input
                      type="email"
                      className="fs-lead-input"
                      placeholder="you@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </label>

                  <label className="fs-lead-field">
                    <span>n8n Instances / Workflow Count (Optional)</span>
                    <input
                      type="text"
                      className="fs-lead-input"
                      placeholder="e.g. 2 self-hosted envs, 18 workflows"
                      value={projectUrl}
                      onChange={(e) => setProjectUrl(e.target.value)}
                    />
                  </label>

                  <label className="fs-lead-field">
                    <span>Preferred Settlement Rail</span>
                    <select
                      className="fs-lead-input"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as PaymentRailOption)}
                      disabled={submitting}
                    >
                      <option value="usd-invoice">USD Fixed Quote (Upwork / Wise / Invoice)</option>
                      <option value="afdian-cny">CNY 爱发电直付 (Alipay / WeChat)</option>
                      <option value="upwork">Upwork Escrow Direct Contract</option>
                      <option value="wise">Wise Bank Transfer</option>
                    </select>
                  </label>
                </div>

                <label className="fs-lead-field">
                  <span>Target Cutover Window / Requirements (Optional)</span>
                  <textarea
                    className="fs-lead-input"
                    rows={2}
                    placeholder="Staging/Prod setup goals, timeline, or security audit scope..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </label>

                {error && (
                  <div className="fs-lead-error" role="alert">
                    {error}
                  </div>
                )}

                <div className="fs-lead-actions">
                  <button type="submit" className="fs-btn fs-btn-primary" disabled={submitting}>
                    <Send size={13} /> {submitting ? 'Submitting…' : 'Submit Request & Get Ref ID'}
                  </button>
                  <button
                    type="button"
                    className="fs-btn fs-btn-sm"
                    onClick={() => void handleCopySummary()}
                  >
                    <Copy size={12} /> {copied ? 'Copied' : 'Copy Summary'}
                  </button>
                  <a
                    href={backupMailHref}
                    className="fs-btn fs-btn-sm fs-btn-ghost"
                    style={{ textDecoration: 'none' }}
                  >
                    <Mail size={12} /> Backup Email ({DIRECT_CONTACT_EMAIL})
                  </a>
                </div>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
