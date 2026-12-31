import { useEffect } from 'react';
import { Check, Clock, ExternalLink, Mail, X } from 'lucide-react';

interface PricingModalProps {
  open: boolean;
  onClose: () => void;
}

export function PricingModal({ open, onClose }: PricingModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fs-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="FlowStage Plans"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fs-modal" style={{ maxWidth: 880 }}>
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
                  Browser workbench, CLI & GitHub Action
                </div>
              </div>
              <div className="fs-tier-price">
                $0<span style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-muted)' }}>/forever</span>
              </div>
              <ul className="fs-tier-list">
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Visual semantic node diff & position-noise filter
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  10 built-in security & prompt-regression rules
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Staging → Prod JSON export & curl scripts
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  GitHub Action PR comments & CI gate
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
                  Live n8n API sync & automated drift detection
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Encrypted credential ID map per environment
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  Custom org security rules & Slack approval gates
                </li>
                <li>
                  <Check size={14} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                  1-click versioned rollback & execution audit trail
                </li>
              </ul>
              <a
                href="mailto:sunxg5512@gmail.com?subject=FlowStage%20Self-Hosted%20Pro%20(%2439%2Fmo)%20Early%20Access"
                className="fs-btn fs-btn-primary"
                style={{ textDecoration: 'none' }}
              >
                <Mail size={13} /> Request Pro License
              </a>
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
                  Unlimited client n8n instances & workspaces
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
                  Priority onboarding & direct founder support
                </li>
              </ul>
              <a
                href="mailto:sunxg5512@gmail.com?subject=FlowStage%20Agency%20(%2499%2Fmo)%20Inquiry"
                className="fs-btn"
                style={{ textDecoration: 'none' }}
              >
                <Mail size={13} /> Contact Agency Sales
              </a>
            </div>
          </div>

          <div className="fs-sprint-card">
            <div className="fs-sprint-head">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--ink-primary)' }}>
                    Need a 48h Fixed-Price Setup / Zero-Downtime Migration Sprint? ($299–$450)
                  </span>
                  <span className="fs-tag fs-tag-added">
                    <Clock size={11} /> 48h SLA · Fixed Scope
                  </span>
                </div>
                <div style={{ color: 'var(--ink-secondary)', fontSize: 13, marginTop: 3 }}>
                  Hands-on self-hosted n8n GitOps setup &amp; staged Staging → Prod cutover with pre-cutover rollback snapshots and zero recurring lock-in.
                </div>
              </div>
              <a
                href="mailto:sunxg5512@gmail.com?subject=FlowStage%2048h%20Fixed-Price%20Setup%20Sprint%20(%24299-%24450)&body=Hi%20Lubai%2C%0D%0A%0D%0AWe%20want%20to%20book%20a%2048h%20FlowStage%20setup%20%2F%20migration%20sprint%20(%24299-%24450).%0D%0A%0D%0A-%20Self-hosted%20n8n%20instances%20%2F%20workflows%3A%0D%0A-%20Target%20window%3A%0D%0A-%20Notes%3A"
                className="fs-btn fs-btn-primary"
                style={{ textDecoration: 'none', flexShrink: 0 }}
              >
                <Mail size={13} /> Book 48h Sprint
              </a>
            </div>
            <ul className="fs-sprint-deliverables">
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$299 Single-Instance Sprint (48h SLA):</strong> Repo layout + live <code>flowstage.yml</code> PR gate + pre/post 10-rule static audit &amp; config remediation across up to 15 workflows</span>
              </li>
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$450 Multi-Env / Agency Sprint (48h SLA):</strong> Everything above plus Staging → Prod credential ID, <code>headerAuth</code> webhook &amp; <code>$env</code> secret remapping + verified n8n API PUT/rollback scripts</span>
              </li>
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>Acceptance &amp; Scope:</strong> Auto-remediable secret/host/credential rules cleared under FlowStage&apos;s 10 static checks; manual AI prompt/shell items documented for owner sign-off; rollback snapshot verified on n8n API</span>
              </li>
            </ul>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              fontSize: 13,
              color: 'var(--ink-secondary)',
              paddingTop: 4,
            }}
          >
            <span>
              Direct commercial inquiries & custom self-hosted deployments:{' '}
              <a
                href="mailto:sunxg5512@gmail.com"
                className="mono"
                style={{ color: 'var(--ink-primary)' }}
              >
                sunxg5512@gmail.com
              </a>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
