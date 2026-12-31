import { isPureDynamicSecretRef, redactSecret, redactSecretsInText } from './audit';
import { shortNodeType } from './diff';
import type { AuditResult, AuditSeverity, LineDiffEntry, WorkflowDiffResult } from './types';

const SEVERITY_BADGE: Record<AuditSeverity, string> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
};

const SENSITIVE_HEADER_NAME_LINE_REGEX =
  /"name"\s*:\s*"(?:authorization|x-api-key|api-key|x-auth-token|x-secret|x-access-token|x-webhook-secret)"/i;
const JSON_VALUE_LINE_REGEX = /^(\s*"value"\s*:\s*")((?:\\.|[^"\\])*)(".*)$/;
const PEM_START_LINE_REGEX = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/;
const PEM_END_LINE_REGEX = /-----END [A-Z ]*PRIVATE KEY-----/;

export interface MarkdownReportOptions {
  filePath?: string;
  includeMarker?: boolean;
  maxDiffLinesPerBlock?: number;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Escapes untrusted text for safe placement inside a GFM table cell:
 * - Scrubs secrets first
 * - Flattens CR/LF newlines to spaces
 * - Escapes `<`, `>`, `|`, and backticks `` ` `` so neither table structure nor HTML can break out
 */
export function escapeMarkdownTableCell(input: string): string {
  const scrubbed = redactSecretsInText(input);
  return scrubbed
    .replace(/[\r\n]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`');
}

/**
 * Formats inline code safely (used outside tables), dynamically sizing the
 * backtick delimiter so embedded backticks cannot close the code span early.
 */
export function formatMarkdownInlineCode(input: string): string {
  const cleaned = redactSecretsInText(input).replace(/[\r\n]+/g, ' ');
  const matches = cleaned.match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const delim = '`'.repeat(maxRun + 1);
  const pad = cleaned.startsWith('`') || cleaned.endsWith('`') || cleaned.startsWith(' ') || cleaned.endsWith(' ')
    ? ' '
    : '';
  return `${delim}${pad}${cleaned}${pad}${delim}`;
}

/**
 * Escapes inline text for headings or bullet labels (single line, no raw HTML or table breakage).
 */
function escapeHeadingText(input: string): string {
  return redactSecretsInText(input)
    .replace(/[\r\n]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`/g, '\\`');
}

/**
 * Computes a fenced code block delimiter strictly longer than any backtick run inside `body`
 * so untrusted diff lines containing ``` cannot close the fence and inject Markdown/HTML.
 */
export function formatFencedCodeBlock(body: string, language = ''): string {
  const matches = body.match(/`{3,}/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `${fence}${language}\n${body}\n${fence}`;
}

/**
 * Scrubs diff hunk lines with both per-line pattern redaction and multi-line awareness
 * (sensitive HTTP header name -> value pairs, and multi-line PEM private key blocks).
 */
function sanitizeDiffLines(entries: LineDiffEntry[]): string[] {
  let pendingSensitiveHeader = false;
  let insidePemBlock = false;
  const out: string[] = [];

  for (const entry of entries) {
    const sign = entry.type === 'add' ? '+' : entry.type === 'remove' ? '-' : ' ';
    let content = entry.content;

    if (PEM_START_LINE_REGEX.test(content)) {
      insidePemBlock = true;
      out.push(`${sign} [REDACTED_PRIVATE_KEY]`);
      if (PEM_END_LINE_REGEX.test(content)) {
        insidePemBlock = false;
      }
      continue;
    }

    if (insidePemBlock) {
      if (PEM_END_LINE_REGEX.test(content)) {
        insidePemBlock = false;
      }
      out.push(`${sign} [REDACTED_PRIVATE_KEY_LINE]`);
      continue;
    }

    if (SENSITIVE_HEADER_NAME_LINE_REGEX.test(content)) {
      pendingSensitiveHeader = true;
    } else if (pendingSensitiveHeader) {
      const valMatch = content.match(JSON_VALUE_LINE_REGEX);
      if (valMatch) {
        const rawJsonInner = valMatch[2];
        let decodedVal = rawJsonInner;
        try {
          decodedVal = JSON.parse(`"${rawJsonInner}"`) as string;
        } catch {
          decodedVal = rawJsonInner;
        }
        if (decodedVal.trim() && !isPureDynamicSecretRef(decodedVal)) {
          content = `${valMatch[1]}${redactSecret(decodedVal)}${valMatch[3]}`;
        }
        // Keep pendingSensitiveHeader true if this was a removed line (next line may be the added value)
        if (entry.type !== 'remove') {
          pendingSensitiveHeader = false;
        }
      } else if (/[{}]/.test(content)) {
        pendingSensitiveHeader = false;
      }
    }

    const scrubbed = redactSecretsInText(content).replace(/[\r\n]+/g, ' ');
    out.push(`${sign} ${scrubbed}`);
  }

  return out;
}

export function formatMarkdownReport(
  diff: WorkflowDiffResult,
  audit: AuditResult,
  options?: MarkdownReportOptions,
): string {
  const lines: string[] = [];
  const maxLines = options?.maxDiffLinesPerBlock ?? 60;

  if (options?.includeMarker !== false) {
    lines.push('<!-- flowstage-diff-report -->');
  }

  const gateIcon =
    audit.summary.verdict === 'blocked'
      ? 'BLOCKED'
      : audit.summary.verdict === 'warning'
        ? 'REVIEW'
        : 'PASSED';

  const titleSuffix = options?.filePath ? ` (${formatMarkdownInlineCode(options.filePath)})` : '';
  lines.push(`## FlowStage Semantic Diff: ${escapeHeadingText(diff.workflowName)}${titleSuffix}`);
  lines.push('');
  lines.push(
    `**Security Gate:** \`${gateIcon}\` — **${audit.summary.critical} Critical**, **${audit.summary.high} High**, **${audit.summary.medium} Medium** | **Noise Stripped:** \`${diff.summary.movedOnlyNodes}\` moved-only nodes hidden (\`${diff.summary.noiseReductionPercent}%\` JSON churn removed)`,
  );
  lines.push('');

  // Semantic summary table
  lines.push('| Metric | Count |');
  lines.push('| :--- | ---: |');
  lines.push(`| Nodes Added | +${diff.summary.addedNodes} |`);
  lines.push(`| Nodes Modified | ~${diff.summary.modifiedNodes} |`);
  lines.push(`| Nodes Removed | -${diff.summary.removedNodes} |`);
  lines.push(`| Position-Only Noise Filtered | ${diff.summary.movedOnlyNodes} |`);
  lines.push(`| Connections Changed | +${diff.summary.addedEdges} / -${diff.summary.removedEdges} |`);
  lines.push(`| Workflow Settings Changed | ${diff.summary.settingChanges} |`);
  lines.push('');

  // Security Findings
  if (audit.findings.length > 0) {
    lines.push('### Security & Production Redlines');
    lines.push('');
    lines.push('| Severity | Rule | Node / Scope | Issue |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const f of audit.findings) {
      const scope = f.nodeName ? escapeMarkdownTableCell(f.nodeName) : 'workflow';
      const tag = f.introducedInDiff ? ' *(new in PR)*' : '';
      const safeTitle = escapeMarkdownTableCell(f.title);
      const snippet = f.matchedSnippet ? ` — ${escapeMarkdownTableCell(f.matchedSnippet)}` : '';
      lines.push(
        `| **${SEVERITY_BADGE[f.severity]}** | \`${f.ruleId}\` | ${scope} | ${safeTitle}${snippet}${tag} |`,
      );
    }
    lines.push('');
  } else {
    lines.push('### Security & Production Redlines');
    lines.push('');
    lines.push('All 10 production security & reliability rules passed.');
    lines.push('');
  }

  // Semantic node changes
  const meaningfulNodes = diff.nodes.filter(
    (n) => n.status === 'added' || n.status === 'removed' || n.status === 'modified',
  );

  if (meaningfulNodes.length > 0) {
    lines.push('### Semantic Node Changes');
    lines.push('');
    for (const node of meaningfulNodes) {
      const prefix = node.status === 'added' ? '+' : node.status === 'removed' ? '-' : '~';
      const safeName = escapeHtml(redactSecretsInText(node.name).replace(/[\r\n]+/g, ' '));
      const safeType = escapeHtml(shortNodeType(node.type).replace(/[\r\n]+/g, ' '));
      const safeSummary = escapeHtml(redactSecretsInText(node.summary).replace(/[\r\n]+/g, ' '));
      lines.push(
        `<details><summary><code>${prefix}</code> <strong>${safeName}</strong> (<code>${safeType}</code>) — ${safeSummary}</summary>`,
      );
      lines.push('');

      if (node.credentialChanges.length > 0) {
        lines.push('**Credentials:**');
        for (const c of node.credentialChanges) {
          const beforeStr = c.before ? `${c.before.name} (${c.before.id ?? 'no-id'})` : 'none';
          const afterStr = c.after ? `${c.after.name} (${c.after.id ?? 'no-id'})` : 'none';
          lines.push(
            `- ${formatMarkdownInlineCode(c.credType)}: ${formatMarkdownInlineCode(beforeStr)} -> ${formatMarkdownInlineCode(afterStr)}`,
          );
        }
        lines.push('');
      }

      for (const block of node.textDiffs) {
        lines.push(`**${escapeHeadingText(block.label)}** (\`+${block.addedLines} / -${block.removedLines}\`)`);
        lines.push('');
        const slice = block.lines.slice(0, maxLines);
        const sanitized = sanitizeDiffLines(slice);
        if (block.lines.length > maxLines) {
          sanitized.push(`  ... (${block.lines.length - maxLines} more lines truncated)`);
        }
        lines.push(formatFencedCodeBlock(sanitized.join('\n'), 'diff'));
        lines.push('');
      }

      lines.push('</details>');
      lines.push('');
    }
  } else {
    lines.push('### Semantic Node Changes');
    lines.push('');
    lines.push('No semantic node changes detected (layout/metadata noise only).');
    lines.push('');
  }

  // Settings changes
  if (diff.settingDiffs.length > 0) {
    lines.push('### Workflow Settings Diff');
    lines.push('');
    for (const s of diff.settingDiffs) {
      const beforeVal = redactSecretsInText(JSON.stringify(s.before));
      const afterVal = redactSecretsInText(JSON.stringify(s.after));
      lines.push(
        `- ${formatMarkdownInlineCode(s.field)}: ${formatMarkdownInlineCode(beforeVal)} -> ${formatMarkdownInlineCode(afterVal)}`,
      );
    }
    lines.push('');
  }

  lines.push('---');
  lines.push(
    '*Generated by [FlowStage](https://sunxiuguo.github.io/flowstage/) — Open-Source Semantic Diff & GitOps for Self-Hosted n8n*',
  );

  return lines.join('\n');
}
