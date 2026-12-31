import type { LineDiffEntry, N8nNode } from './types';

const MAX_LCS_CELLS = 1_600_000;

export function computeLineDiff(oldText: string, newText: string): LineDiffEntry[] {
  const oldLines = oldText.length === 0 ? [] : oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.length === 0 ? [] : newText.replace(/\r\n/g, '\n').split('\n');

  if (oldLines.length === 0 && newLines.length === 0) {
    return [];
  }

  // Trim identical prefix & suffix to keep DP matrix tiny and fast
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const result: LineDiffEntry[] = [];
  for (let i = 0; i < prefix; i += 1) {
    result.push({
      type: 'context',
      oldLine: i + 1,
      newLine: i + 1,
      content: oldLines[i],
    });
  }

  const midOld = oldLines.slice(prefix, oldEnd + 1);
  const midNew = newLines.slice(prefix, newEnd + 1);

  if (midOld.length * midNew.length <= MAX_LCS_CELLS) {
    const m = midOld.length;
    const n = midNew.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;

    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midOld[i] === midNew[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        result.push({
          type: 'context',
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          content: midOld[i],
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        result.push({
          type: 'remove',
          oldLine: prefix + i + 1,
          content: midOld[i],
        });
        i += 1;
      } else {
        result.push({
          type: 'add',
          newLine: prefix + j + 1,
          content: midNew[j],
        });
        j += 1;
      }
    }

    while (i < m) {
      result.push({
        type: 'remove',
        oldLine: prefix + i + 1,
        content: midOld[i],
      });
      i += 1;
    }

    while (j < n) {
      result.push({
        type: 'add',
        newLine: prefix + j + 1,
        content: midNew[j],
      });
      j += 1;
    }
  } else {
    // Fallback for extremely large multi-thousand-line blocks
    for (let i = 0; i < midOld.length; i += 1) {
      result.push({
        type: 'remove',
        oldLine: prefix + i + 1,
        content: midOld[i],
      });
    }
    for (let j = 0; j < midNew.length; j += 1) {
      result.push({
        type: 'add',
        newLine: prefix + j + 1,
        content: midNew[j],
      });
    }
  }

  for (let i = oldEnd + 1, j = newEnd + 1; i < oldLines.length; i += 1, j += 1) {
    result.push({
      type: 'context',
      oldLine: i + 1,
      newLine: j + 1,
      content: oldLines[i],
    });
  }

  return result;
}

export function collapseDiffContext(lines: LineDiffEntry[], contextLines = 3): LineDiffEntry[] {
  if (lines.length === 0) return [];
  const keep = new Array<boolean>(lines.length).fill(false);

  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].type !== 'context') {
      const start = Math.max(0, i - contextLines);
      const end = Math.min(lines.length - 1, i + contextLines);
      for (let k = start; k <= end; k += 1) {
        keep[k] = true;
      }
    }
  }

  const collapsed: LineDiffEntry[] = [];
  let inGap = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (keep[i]) {
      inGap = false;
      collapsed.push(lines[i]);
    } else if (!inGap) {
      inGap = true;
      collapsed.push({
        type: 'context',
        content: '···',
      });
    }
  }
  return collapsed;
}

export interface ExtractedTextField {
  key: string;
  label: string;
  fieldPath: string;
  kind: 'prompt' | 'code';
  language: 'markdown' | 'javascript' | 'python' | 'text';
  value: string;
}

function getNestedValue(obj: Record<string, unknown> | undefined, path: string[]): unknown {
  let cursor: unknown = obj;
  for (const seg of path) {
    if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) return undefined;
    cursor = (cursor as Record<string, unknown>)[seg];
  }
  return cursor;
}

export function extractSemanticTextFields(node?: N8nNode): ExtractedTextField[] {
  if (!node?.parameters) return [];
  const params = node.parameters;
  const fields: ExtractedTextField[] = [];
  const lowerType = node.type.toLowerCase();
  const isAiNode =
    lowerType.includes('langchain') ||
    lowerType.includes('openai') ||
    lowerType.includes('anthropic') ||
    lowerType.includes('gemini') ||
    lowerType.includes('agent') ||
    lowerType.includes('llm');

  // Prompt paths
  const promptChecks: Array<{ path: string[]; label: string }> = [
    { path: ['options', 'systemMessage'], label: 'System Prompt' },
    { path: ['systemMessage'], label: 'System Prompt' },
    { path: ['prompt'], label: 'Prompt' },
  ];

  if (isAiNode) {
    promptChecks.push({ path: ['text'], label: 'User Prompt' });
  }

  for (const check of promptChecks) {
    const val = getNestedValue(params, check.path);
    if (typeof val === 'string' && val.trim().length > 0) {
      const fieldPath = `parameters.${check.path.join('.')}`;
      fields.push({
        key: fieldPath,
        label: check.label,
        fieldPath,
        kind: 'prompt',
        language: 'markdown',
        value: val,
      });
    }
  }

  // OpenAI / LangChain message arrays
  const messagesObj = params.messages as Record<string, unknown> | undefined;
  const msgArray = Array.isArray(messagesObj?.values)
    ? messagesObj.values
    : Array.isArray(messagesObj?.messageValues)
      ? messagesObj.messageValues
      : null;

  if (msgArray) {
    msgArray.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') return;
      const msg = entry as Record<string, unknown>;
      const content = typeof msg.content === 'string' ? msg.content : typeof msg.message === 'string' ? msg.message : null;
      if (content && content.trim().length > 0) {
        const role = typeof msg.role === 'string' ? msg.role : typeof msg.type === 'string' ? msg.type : `msg[${idx}]`;
        const propName = typeof msg.content === 'string' ? 'content' : 'message';
        const fieldPath = `parameters.messages[${idx}].${propName}`;
        fields.push({
          key: fieldPath,
          label: `Prompt (${role})`,
          fieldPath,
          kind: 'prompt',
          language: 'markdown',
          value: content,
        });
      }
    });
  }

  // Code paths
  const codeChecks: Array<{
    path: string[];
    label: string;
    language: 'javascript' | 'python' | 'text';
  }> = [
    { path: ['jsCode'], label: 'JavaScript Code', language: 'javascript' },
    { path: ['pythonCode'], label: 'Python Code', language: 'python' },
    { path: ['functionCode'], label: 'Function Code', language: 'javascript' },
    { path: ['code'], label: 'Code', language: 'javascript' },
    { path: ['command'], label: 'Shell Command', language: 'text' },
  ];

  for (const check of codeChecks) {
    const val = getNestedValue(params, check.path);
    if (typeof val === 'string' && val.trim().length > 0) {
      const fieldPath = `parameters.${check.path.join('.')}`;
      fields.push({
        key: fieldPath,
        label: check.label,
        fieldPath,
        kind: 'code',
        language: check.language,
        value: val,
      });
    }
  }

  return fields;
}

export function omitExtractedFieldsFromParams(
  params: Record<string, unknown> | undefined,
  extractedPaths: Set<string>,
): Record<string, unknown> {
  if (!params) return {};
  const clone = JSON.parse(JSON.stringify(params)) as Record<string, unknown>;

  for (const fullPath of extractedPaths) {
    if (!fullPath.startsWith('parameters.')) continue;
    const rel = fullPath.slice('parameters.'.length);
    if (rel.includes('[')) continue;
    const segments = rel.split('.');
    let cursor: Record<string, unknown> = clone;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const next = cursor[segments[i]];
      if (!next || typeof next !== 'object' || Array.isArray(next)) {
        cursor = {};
        break;
      }
      cursor = next as Record<string, unknown>;
    }
    const leaf = segments[segments.length - 1];
    if (leaf in cursor) {
      delete cursor[leaf];
    }
  }

  return clone;
}
