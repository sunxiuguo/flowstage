import { useEffect } from 'react';
import { Check, ExternalLink, Mail, X } from 'lucide-react';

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
