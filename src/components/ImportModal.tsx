import { useEffect, useState, type ChangeEvent } from 'react';
import { Upload, X } from 'lucide-react';
import { parseWorkflowJson } from '../core';
import type { N8nWorkflow } from '../core';

interface ImportModalProps {
  open: boolean;
  initialBase: N8nWorkflow;
  initialHead: N8nWorkflow;
  onClose: () => void;
  onApply: (base: N8nWorkflow, head: N8nWorkflow) => void;
}

export function ImportModal({
  open,
  initialBase,
  initialHead,
  onClose,
  onApply,
}: ImportModalProps) {
  const [baseText, setBaseText] = useState('');
  const [headText, setHeadText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setBaseText(JSON.stringify(initialBase, null, 2));
      setHeadText(JSON.stringify(initialHead, null, 2));
      setError(null);
    }
  }, [open, initialBase, initialHead]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleFile =
    (setter: (text: string) => void) => (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setter(reader.result);
          setError(null);
        }
      };
      reader.readAsText(file);
    };

  const handleSubmit = () => {
    try {
      const baseWf = parseWorkflowJson(baseText, 'Base (Production) JSON');
      const headWf = parseWorkflowJson(headText, 'Head (Staging / PR) JSON');
      onApply(baseWf, headWf);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse JSON');
    }
  };

  return (
    <div
      className="fs-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Import n8n Workflow JSON"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fs-modal">
        <div className="fs-modal-head">
          <h2>Compare Custom n8n Workflow JSON</h2>
          <button
            type="button"
            className="fs-btn fs-btn-sm fs-btn-ghost"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={15} />
          </button>
        </div>

        <div className="fs-modal-body">
          {error && (
            <div className="fs-finding-card" data-severity="critical">
              <div className="fs-finding-title">Validation Error</div>
              <p className="fs-finding-desc">{error}</p>
            </div>
          )}

          <div className="fs-form-grid">
            <div className="fs-field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label htmlFor="import-base">Base (Production / Main)</label>
                <label className="fs-btn fs-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={12} /> Load .json
                  <input
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={handleFile(setBaseText)}
                  />
                </label>
              </div>
              <textarea
                id="import-base"
                className="fs-textarea"
                rows={12}
                value={baseText}
                onChange={(e) => setBaseText(e.target.value)}
                spellCheck={false}
              />
            </div>

            <div className="fs-field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label htmlFor="import-head">Head (Staging / PR)</label>
                <label className="fs-btn fs-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={12} /> Load .json
                  <input
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={handleFile(setHeadText)}
                  />
                </label>
              </div>
              <textarea
                id="import-head"
                className="fs-textarea"
                rows={12}
                value={headText}
                onChange={(e) => setHeadText(e.target.value)}
                spellCheck={false}
              />
            </div>
          </div>

          <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
            100% client-side execution. Your workflow JSON never leaves this browser tab.
          </div>
        </div>

        <div className="fs-modal-foot">
          <button type="button" className="fs-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="fs-btn fs-btn-primary" onClick={handleSubmit}>
            Run Semantic Diff & Audit
          </button>
        </div>
      </div>
    </div>
  );
}
