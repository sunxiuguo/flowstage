import { getNodeKey } from './normalize';
import type {
  AuditResult,
  AuditRuleId,
  AuditSeverity,
  N8nNode,
  N8nWorkflow,
  SecurityFinding,
  WorkflowDiffResult,
} from './types';

const EXPRESSION_REGEX = /^\s*=|(\{\{[\s\S]*?\}\})/;

const SECRET_TOKEN_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'Stripe API Key',
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/,
  },
  {
    label: 'OpenAI / API Secret Key',
    regex: /\bsk-(?:live|proj|ant|test|svcacct)?-?[A-Za-z0-9_-]{12,}\b/,
  },
  {
    label: 'GitHub Personal Access Token',
    regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  },
  {
    label: 'AWS Access Key ID',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    label: 'Slack Token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    label: 'Google API Key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    label: 'Slack Incoming Webhook',
    regex: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/,
  },
  {
    label: 'Hardcoded Bearer Token',
    regex: /\bBearer\s+(?!\{\{)(?!\$)(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{16,}\b/,
  },
];

const SENSITIVE_FIELD_KEY_REGEX =
  /(?:^|[._-])(password|passwd|pwd|secret|client_?secret|private_?key|api_?key|access_?token|auth_?token|signing_?secret)$/i;

const PEM_PRIVATE_KEY_REGEX = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/;

const NON_PROD_URL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'localhost', regex: /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?\b/i },
  {
    label: 'tunnel URL',
    regex: /\bhttps?:\/\/[^\s"'`]*?(?:ngrok(?:-free)?\.(?:io|app)|trycloudflare\.com|loca\.lt)\b/i,
  },
  {
    label: 'staging/dev host',
    regex: /\bhttps?:\/\/[^\s"'`]*?(?:staging\.|stage\.|dev\.|sandbox\.|-staging\.|-dev\.|\.internal\b|\.local\b)[^\s"'`]*/i,
  },
];

const STAGING_CRED_REGEX = /\b(staging|stage|dev|development|test|sandbox|local|placeholder|dummy)\b/i;

const GUARDRAIL_TOKENS: Array<{ match: string; label: string }> = [
  { match: 'NEVER', label: 'NEVER' },
  { match: 'DO NOT', label: 'DO NOT' },
  { match: 'MUST NOT', label: 'MUST NOT' },
  { match: 'STRICT JSON', label: 'STRICT JSON' },
  { match: 'VALID JSON', label: 'VALID JSON' },
  { match: 'JSON SCHEMA', label: 'JSON SCHEMA' },
  { match: 'HALLUCINAT', label: 'HALLUCINATE' },
  { match: 'FABRICAT', label: 'FABRICATE' },
  { match: 'CONFIDENTIAL', label: 'CONFIDENTIAL' },
  { match: 'REFUSE', label: 'REFUSE' },
  { match: 'PII', label: 'PII' },
  { match: 'VERIFY', label: 'VERIFY' },
];

export const WEBHOOK_AUTH_CRED_KEYS: Record<string, string[]> = {
  headerauth: ['httpHeaderAuth', 'headerAuth'],
  basicauth: ['httpBasicAuth', 'basicAuth'],
  jwtauth: ['jwtAuth', 'httpJwtAuth'],
};

const SAFE_DYNAMIC_PREFIX_REGEX = /^(?:(?:Bearer|Basic|Token|ApiKey|Api-Key|Bot)\s*:?\s*)?$/i;
const SAFE_LITERAL_IN_EXPR_REGEX = /^(?:(?:Bearer|Basic|Token|ApiKey|Api-Key|Bot)\s*:?\s*|\s*|:|-|_)$/i;
const DYNAMIC_SECRET_SOURCE_REGEX = /\$(?:env|vars|credentials)\b/;

export function isN8nExpression(value: string): boolean {
  return EXPRESSION_REGEX.test(value);
}

/**
 * Returns true ONLY when the string is a pure dynamic secret reference backed
 * by n8n `$env`, `$vars`, or `$credentials` with no embedded hardcoded secret
 * literals (allowing only standard auth scheme prefixes like "Bearer ").
 */
export function isPureDynamicSecretRef(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;

  const body = trimmed.startsWith('=') ? trimmed.slice(1) : trimmed;
  const exprMatches = Array.from(body.matchAll(/\{\{([\s\S]*?)\}\}/g));
  if (exprMatches.length === 0) return false;

  // Outside {{ ... }} blocks, only whitespace or short auth scheme prefixes are allowed.
  const outside = body.replace(/\{\{[\s\S]*?\}\}/g, '').trim();
  if (outside.length > 0 && !SAFE_DYNAMIC_PREFIX_REGEX.test(outside)) {
    return false;
  }

  let hasSecretSource = false;

  for (const m of exprMatches) {
    const expr = (m[1] ?? '').trim();
    if (!expr) return false;
    if (DYNAMIC_SECRET_SOURCE_REGEX.test(expr)) {
      hasSecretSource = true;
    } else {
      // Every {{ ... }} block in a secret field must reference $env/$vars/$credentials.
      return false;
    }

    // Strip bracket property lookups like $env["API_KEY"] or $vars['TOKEN'] before checking string literals.
    const withoutBracketKeys = expr.replace(
      /(\$(?:env|vars|credentials)(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*)\s*\[\s*(['"])[A-Za-z0-9_.-]+\2\s*\]/g,
      '$1.KEY',
    );

    // Inspect quoted string literals (single or double quotes).
    const quotedLiterals = Array.from(withoutBracketKeys.matchAll(/(?:'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)")/g));
    for (const qm of quotedLiterals) {
      const lit = qm[1] ?? qm[2] ?? '';
      if (!SAFE_LITERAL_IN_EXPR_REGEX.test(lit)) {
        return false;
      }
    }

    // Inspect template literal static chunks (`Bearer ${$env.TOKEN}`).
    const templateLiterals = Array.from(withoutBracketKeys.matchAll(/`([^`]*)`/g));
    for (const tm of templateLiterals) {
      const rawTpl = tm[1] ?? '';
      const staticPart = rawTpl.replace(/\$\{[^}]*\}/g, '');
      if (staticPart.length > 0 && !SAFE_LITERAL_IN_EXPR_REGEX.test(staticPart)) {
        return false;
      }
    }
  }

  return hasSecretSource;
}

/**
 * Redacts a secret string safely:
 * - Short secrets (<= 16 chars) are fully masked as `[REDACTED]` (never exposing prefix/suffix).
 * - Long secrets (> 16 chars) retain at most the first 4 characters + `…[REDACTED]`.
 */
export function redactSecret(raw: string): string {
  const trimmed = raw.trim();
  const bearerMatch = trimmed.match(/^(Bearer\s+)(.+)$/i);
  if (bearerMatch) {
    const token = bearerMatch[2].trim();
    if (token.length <= 16) return `${bearerMatch[1]}[REDACTED]`;
    return `${bearerMatch[1]}${token.slice(0, 4)}…[REDACTED]`;
  }
  if (trimmed.length <= 16) return '[REDACTED]';
  return `${trimmed.slice(0, 4)}…[REDACTED]`;
}

/**
 * Scrubs any known secret token, PEM private key, Bearer/Basic token, URL credential,
 * or sensitive key/value literal from arbitrary text before rendering PR comments/reports.
 */
export function redactSecretsInText(input: string): string {
  if (!input) return input;
  let out = input;

  // 1. Full or partial PEM private key blocks
  out = out.replace(
    /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    '[REDACTED_PRIVATE_KEY]',
  );

  // 2. Slack Incoming Webhooks
  out = out.replace(
    /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g,
    'https://hooks.slack.com/services/[REDACTED]',
  );

  // 3. URL embedded credentials (https://user:pass@host)
  out = out.replace(
    /(https?:\/\/[^/\s:@"'`]+:)([^@\s"'`]+)(@)/gi,
    (_m, p1: string, _secret: string, p3: string) => `${p1}[REDACTED]${p3}`,
  );

  // 4. Known prefixed API keys & tokens (Stripe, OpenAI, GitHub, AWS, Slack, Google)
  const prefixedPatterns: RegExp[] = [
    /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g,
    /\bsk-(?:live|proj|ant|test|svcacct)?-?[A-Za-z0-9_-]{12,}\b/g,
    /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  ];
  for (const rx of prefixedPatterns) {
    out = out.replace(rx, (match) => redactSecret(match));
  }

  // 5. Bearer & Basic auth literals (skip dynamic {{ }} or already redacted values)
  out = out.replace(
    /\b(Bearer\s+)(?!\{\{)(?!\$)(?!\[REDACTED\])([A-Za-z0-9._~+/=-]{6,})/gi,
    (_m, prefix: string, token: string) => {
      if (token.includes('[REDACTED]')) return `${prefix}${token}`;
      return redactSecret(`${prefix}${token}`);
    },
  );
  out = out.replace(
    /\b(Basic\s+)(?!\{\{)(?!\$)(?!\[REDACTED\])([A-Za-z0-9+/=]{8,})/gi,
    (_m, prefix: string) => `${prefix}[REDACTED]`,
  );

  // 6. Sensitive JSON / JS / YAML / env key-value assignments (quoted, matching quote delimiter)
  out = out.replace(
    /(["']?(?:password|passwd|pwd|client_?secret|private_?key|api_?key|access_?token|auth_?token|signing_?secret|secret|token|authorization|x-api-key|x-auth-token)["']?\s*[:=]\s*)(["'])((?:\\.|(?!\2)[^\r\n])+)\2/gi,
    (full, before: string, quote: string, val: string) => {
      const trimmed = val.trim();
      if (
        !trimmed ||
        trimmed.includes('[REDACTED]') ||
        isPureDynamicSecretRef(trimmed) ||
        /^(none|null|false|true|headerAuth|basicAuth|jwtAuth)$/i.test(trimmed)
      ) {
        return full;
      }
      return `${before}${quote}${redactSecret(trimmed)}${quote}`;
    },
  );

  // 7. Sensitive unquoted key=value pairs (e.g. query strings or env lines: password=foo)
  out = out.replace(
    /\b(password|passwd|pwd|client_secret|private_key|api_key|access_token|auth_token|signing_secret|secret|token)=([^\s&;"'`\r\n]+)/gi,
    (full, key: string, val: string) => {
      const trimmed = val.trim();
      if (
        !trimmed ||
        trimmed.includes('[REDACTED]') ||
        trimmed.startsWith('$') ||
        trimmed.startsWith('{{') ||
        /^(none|null|false|true)$/i.test(trimmed)
      ) {
        return full;
      }
      return `${key}=${redactSecret(trimmed)}`;
    },
  );

  return out;
}

export function getWebhookAuthCredentialStatus(node: N8nNode): {
  isWebhookLike: boolean;
  authentication: string;
  isUnauthenticated: boolean;
  unsupportedAuthMode: boolean;
  missingAuthCredential: boolean;
  defaultAuthMode: 'headerAuth' | 'basicAuth';
  supportedAuthModes: string[];
  expectedCredKey?: string;
  boundCredId?: string;
  boundCredName?: string;
} {
  const lowerType = node.type.toLowerCase();
  const isFormOrChat =
    lowerType.endsWith('.formtrigger') || lowerType.endsWith('.chattrigger');
  const isWebhookLike = lowerType.endsWith('.webhook') || isFormOrChat;
  const defaultAuthMode: 'headerAuth' | 'basicAuth' = isFormOrChat ? 'basicAuth' : 'headerAuth';
  const supportedAuthModes = isFormOrChat
    ? ['basicauth']
    : ['headerauth', 'basicauth', 'jwtauth'];

  if (!isWebhookLike) {
    return {
      isWebhookLike: false,
      authentication: 'none',
      isUnauthenticated: false,
      unsupportedAuthMode: false,
      missingAuthCredential: false,
      defaultAuthMode,
      supportedAuthModes,
    };
  }

  const rawAuth = node.parameters?.authentication;
  const authentication =
    typeof rawAuth === 'string' && rawAuth.trim().length > 0 ? rawAuth.trim() : 'none';
  const lowerAuth = authentication.toLowerCase();

  if (lowerAuth === 'none') {
    return {
      isWebhookLike: true,
      authentication: 'none',
      isUnauthenticated: true,
      unsupportedAuthMode: false,
      missingAuthCredential: false,
      defaultAuthMode,
      supportedAuthModes,
    };
  }

  if (!supportedAuthModes.includes(lowerAuth)) {
    return {
      isWebhookLike: true,
      authentication,
      isUnauthenticated: false,
      unsupportedAuthMode: true,
      missingAuthCredential: true,
      defaultAuthMode,
      supportedAuthModes,
      expectedCredKey: defaultAuthMode === 'basicAuth' ? 'httpBasicAuth' : 'httpHeaderAuth',
    };
  }

  const expectedKeys = WEBHOOK_AUTH_CRED_KEYS[lowerAuth];
  if (!expectedKeys) {
    return {
      isWebhookLike: true,
      authentication,
      isUnauthenticated: false,
      unsupportedAuthMode: false,
      missingAuthCredential: false,
      defaultAuthMode,
      supportedAuthModes,
    };
  }

  const creds = node.credentials ?? {};
  for (const key of expectedKeys) {
    const ref = creds[key];
    if (ref && typeof ref.id === 'string' && ref.id.trim().length > 0) {
      return {
        isWebhookLike: true,
        authentication,
        isUnauthenticated: false,
        unsupportedAuthMode: false,
        missingAuthCredential: false,
        defaultAuthMode,
        supportedAuthModes,
        expectedCredKey: expectedKeys[0],
        boundCredId: ref.id.trim(),
        boundCredName: ref.name ?? '',
      };
    }
  }

  return {
    isWebhookLike: true,
    authentication,
    isUnauthenticated: false,
    unsupportedAuthMode: false,
    missingAuthCredential: true,
    defaultAuthMode,
    supportedAuthModes,
    expectedCredKey: expectedKeys[0],
  };
}

interface StringLeaf {
  fieldPath: string;
  keyName: string;
  value: string;
}

function walkStringLeaves(
  value: unknown,
  prefix: string,
  keyName: string,
  out: StringLeaf[],
): void {
  if (typeof value === 'string') {
    out.push({ fieldPath: prefix, keyName, value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      walkStringLeaves(item, `${prefix}[${idx}]`, keyName, out);
    });
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      walkStringLeaves(v, prefix ? `${prefix}.${k}` : k, k, out);
    }
  }
}

function checkHeaderNameValuePairs(
  params: Record<string, unknown> | undefined,
  nodeKey: string,
  nodeName: string,
  disabledNote: string,
  findings: SecurityFinding[],
  matchedSecretPaths: Set<string>,
): void {
  if (!params) return;
  const headerParams = params.headerParameters as Record<string, unknown> | undefined;
  const list = Array.isArray(headerParams?.parameters) ? headerParams.parameters : [];

  list.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const row = entry as Record<string, unknown>;
    const headerName = typeof row.name === 'string' ? row.name : '';
    const headerVal = typeof row.value === 'string' ? row.value : '';
    if (!headerVal || isPureDynamicSecretRef(headerVal)) return;

    const fieldPath = `parameters.headerParameters.parameters[${idx}].value`;
    if (matchedSecretPaths.has(`${nodeKey}:${fieldPath}`)) return;

    if (
      /^(authorization|x-api-key|api-key|x-auth-token)$/i.test(headerName) &&
      headerVal.trim().length >= 8
    ) {
      matchedSecretPaths.add(`${nodeKey}:${fieldPath}`);
      findings.push({
        id: `FS-SEC-001:${nodeKey}:${fieldPath}`,
        ruleId: 'FS-SEC-001',
        severity: 'critical',
        title: `Hardcoded "${headerName}" header credential`,
        description: `Node "${nodeName}"${disabledNote} embeds a literal secret in HTTP header "${headerName}" instead of using n8n Credentials or $env.`,
        remediation: 'Move this token into an n8n Credential or reference ={{ $env.API_TOKEN }}.',
        nodeKey,
        nodeName,
        fieldPath,
        matchedSnippet: redactSecret(headerVal),
        introducedInDiff: false,
      });
    }
  });
}

function scanSingleWorkflow(workflow: N8nWorkflow): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const matchedSecretPaths = new Set<string>();

  // Rule FS-REL-005: Missing Error Workflow
  const errorWorkflow = workflow.settings?.errorWorkflow;
  if (typeof errorWorkflow !== 'string' || errorWorkflow.trim().length === 0) {
    findings.push({
      id: 'FS-REL-005:workflow:settings.errorWorkflow',
      ruleId: 'FS-REL-005',
      severity: 'medium',
      title: 'Missing global Error Workflow',
      description:
        'Workflow settings.errorWorkflow is empty. Production execution failures will drop silently without alerting.',
      remediation: 'Assign a dedicated error-handler workflow ID in Workflow Settings before promoting to production.',
      fieldPath: 'settings.errorWorkflow',
      introducedInDiff: false,
    });
  }

  // Rule FS-REL-010: Pinned Test Data
  if (workflow.pinData && Object.keys(workflow.pinData).length > 0) {
    const pinnedNames = Object.keys(workflow.pinData).join(', ');
    findings.push({
      id: 'FS-REL-010:workflow:pinData',
      ruleId: 'FS-REL-010',
      severity: 'low',
      title: 'Pinned test data left in workflow export',
      description: `pinData is populated for node(s): ${pinnedNames}. Pinned payloads can leak staging PII or alter manual test runs.`,
      remediation: 'Strip pinData before committing or deploying to production.',
      fieldPath: 'pinData',
      matchedSnippet: pinnedNames,
      introducedInDiff: false,
    });
  }

  // Scan ALL nodes including disabled nodes (secrets in disabled nodes still leak into Git!)
  for (const node of workflow.nodes) {
    const nodeKey = getNodeKey(node);
    const nodeName = node.name;
    const lowerType = node.type.toLowerCase();
    const disabledNote = node.disabled ? ' (disabled node)' : '';

    const leaves: StringLeaf[] = [];
    walkStringLeaves(node.parameters ?? {}, 'parameters', '', leaves);

    // Rule FS-SEC-001: Hardcoded API Keys / Bearer Tokens (including inside mixed expressions!)
    for (const leaf of leaves) {
      if (!leaf.value) continue;
      if (isPureDynamicSecretRef(leaf.value)) continue;
      for (const pat of SECRET_TOKEN_PATTERNS) {
        const match = leaf.value.match(pat.regex);
        if (match) {
          matchedSecretPaths.add(`${nodeKey}:${leaf.fieldPath}`);
          findings.push({
            id: `FS-SEC-001:${nodeKey}:${leaf.fieldPath}`,
            ruleId: 'FS-SEC-001',
            severity: 'critical',
            title: `Hardcoded ${pat.label}`,
            description: `Node "${nodeName}"${disabledNote} contains a hardcoded ${pat.label} in ${leaf.fieldPath}.`,
            remediation: 'Revoke the exposed key immediately and replace with an n8n Credential or ={{ $env.SECRET_KEY }}.',
            nodeKey,
            nodeName,
            fieldPath: leaf.fieldPath,
            matchedSnippet: redactSecret(match[0]),
            introducedInDiff: false,
          });
          break;
        }
      }
    }

    // Header auth literal check
    checkHeaderNameValuePairs(
      node.parameters,
      nodeKey,
      nodeName,
      disabledNote,
      findings,
      matchedSecretPaths,
    );

    // Rule FS-SEC-002: Plaintext Passwords / Private Keys
    for (const leaf of leaves) {
      if (!leaf.value) continue;
      if (matchedSecretPaths.has(`${nodeKey}:${leaf.fieldPath}`)) continue;

      if (PEM_PRIVATE_KEY_REGEX.test(leaf.value)) {
        matchedSecretPaths.add(`${nodeKey}:${leaf.fieldPath}`);
        findings.push({
          id: `FS-SEC-002:${nodeKey}:${leaf.fieldPath}`,
          ruleId: 'FS-SEC-002',
          severity: 'critical',
          title: 'Embedded PEM private key',
          description: `Node "${nodeName}"${disabledNote} embeds a raw PEM private key block in ${leaf.fieldPath}.`,
          remediation: 'Store private keys in n8n encrypted credentials or a secrets manager.',
          nodeKey,
          nodeName,
          fieldPath: leaf.fieldPath,
          matchedSnippet: '[REDACTED_PRIVATE_KEY]',
          introducedInDiff: false,
        });
        continue;
      }

      if (isPureDynamicSecretRef(leaf.value)) continue;

      if (
        SENSITIVE_FIELD_KEY_REGEX.test(leaf.keyName) &&
        leaf.value.trim().length >= 6 &&
        !/^(none|null|false|true|headerAuth|basicAuth|jwtAuth)$/i.test(leaf.value.trim())
      ) {
        matchedSecretPaths.add(`${nodeKey}:${leaf.fieldPath}`);
        findings.push({
          id: `FS-SEC-002:${nodeKey}:${leaf.fieldPath}`,
          ruleId: 'FS-SEC-002',
          severity: 'critical',
          title: `Plaintext "${leaf.keyName}" value`,
          description: `Node "${nodeName}"${disabledNote} stores a literal sensitive value in ${leaf.fieldPath}.`,
          remediation: 'Replace literal passwords/secrets with n8n Credentials or environment variables.',
          nodeKey,
          nodeName,
          fieldPath: leaf.fieldPath,
          matchedSnippet: redactSecret(leaf.value),
          introducedInDiff: false,
        });
      }
    }

    // Rule FS-SEC-003: Unauthenticated Public Webhook / Missing Bound Auth Credential
    const whStatus = getWebhookAuthCredentialStatus(node);
    if (whStatus.isWebhookLike) {
      const path = typeof node.parameters?.path === 'string' ? node.parameters.path : '(default)';
      if (whStatus.isUnauthenticated) {
        findings.push({
          id: `FS-SEC-003:${nodeKey}:parameters.authentication`,
          ruleId: 'FS-SEC-003',
          severity: 'high',
          title: 'Unauthenticated public Webhook endpoint',
          description: `Webhook "${nodeName}"${disabledNote} (path: /${path}) has authentication set to "none". Any internet caller can trigger this workflow.`,
          remediation: 'Enable Header Auth, Basic Auth, or JWT Auth and bind a production credential ID on the webhook node before deploying.',
          nodeKey,
          nodeName,
          fieldPath: 'parameters.authentication',
          matchedSnippet: `authentication: "none" (/${path})`,
          introducedInDiff: false,
        });
      } else if (whStatus.unsupportedAuthMode) {
        const expectedCred = whStatus.expectedCredKey ?? 'httpBasicAuth';
        findings.push({
          id: `FS-SEC-003:${nodeKey}:parameters.authentication`,
          ruleId: 'FS-SEC-003',
          severity: 'high',
          title: `Unsupported trigger auth "${whStatus.authentication}"`,
          description: `Trigger "${nodeName}"${disabledNote} (${node.type}) sets authentication="${whStatus.authentication}", which is not supported by this node type.`,
          remediation: `Switch authentication to "${whStatus.defaultAuthMode}" and bind a production "${expectedCred}" credential ID.`,
          nodeKey,
          nodeName,
          fieldPath: 'parameters.authentication',
          matchedSnippet: `authentication: "${whStatus.authentication}" (use ${whStatus.defaultAuthMode})`,
          introducedInDiff: false,
        });
      } else if (whStatus.missingAuthCredential) {
        const expectedCred = whStatus.expectedCredKey ?? 'httpHeaderAuth';
        findings.push({
          id: `FS-SEC-003:${nodeKey}:credentials.${expectedCred}`,
          ruleId: 'FS-SEC-003',
          severity: 'high',
          title: `Webhook "${whStatus.authentication}" missing bound credential`,
          description: `Webhook "${nodeName}"${disabledNote} (path: /${path}) sets authentication="${whStatus.authentication}" without binding a valid "${expectedCred}" credential ID.`,
          remediation: `Bind a production "${expectedCred}" credential ID on this webhook node before deploying.`,
          nodeKey,
          nodeName,
          fieldPath: `credentials.${expectedCred}`,
          matchedSnippet: `authentication: "${whStatus.authentication}" (missing ${expectedCred} credential)`,
          introducedInDiff: false,
        });
      }
    }

    // Rule FS-SEC-004: Non-production URL / Host Leak
    for (const leaf of leaves) {
      if (!leaf.value) continue;
      for (const pat of NON_PROD_URL_PATTERNS) {
        const match = leaf.value.match(pat.regex);
        if (match) {
          findings.push({
            id: `FS-SEC-004:${nodeKey}:${leaf.fieldPath}`,
            ruleId: 'FS-SEC-004',
            severity: 'high',
            title: `Non-production ${pat.label} reference`,
            description: `Node "${nodeName}"${disabledNote} points to a non-production endpoint (${match[0]}) in ${leaf.fieldPath}.`,
            remediation: 'Map this URL to an explicit trusted https:// production host in Promote to Prod or parameterize via $env.',
            nodeKey,
            nodeName,
            fieldPath: leaf.fieldPath,
            matchedSnippet: match[0],
            introducedInDiff: false,
          });
          break;
        }
      }
    }

    // Rule FS-SEC-006: High-Risk Shell / OS Execution & Injection
    if (lowerType.endsWith('.executecommand') || lowerType.endsWith('.ssh')) {
      const cmd = typeof node.parameters?.command === 'string' ? node.parameters.command : '';
      const safeCmdPreview = redactSecretsInText(cmd.slice(0, 96));
      const hasInterpolation = cmd.includes('{{');
      findings.push({
        id: `FS-SEC-006:${nodeKey}:parameters.command`,
        ruleId: 'FS-SEC-006',
        severity: hasInterpolation ? 'critical' : 'high',
        title: hasInterpolation
          ? 'Command injection risk in Execute Command'
          : 'OS Execute Command node enabled',
        description: hasInterpolation
          ? `Node "${nodeName}"${disabledNote} interpolates workflow input directly into a shell command ("${redactSecretsInText(cmd.slice(0, 80))}").`
          : `Node "${nodeName}"${disabledNote} executes host shell commands directly on the n8n runner.`,
        remediation: hasInterpolation
          ? 'Avoid shell interpolation of untrusted inputs; sanitize strictly or replace with a typed HTTP/SDK call.'
          : 'Audit shell commands carefully and isolate self-hosted runners with least privilege.',
        nodeKey,
        nodeName,
        fieldPath: 'parameters.command',
        matchedSnippet: safeCmdPreview || node.type,
        introducedInDiff: false,
      });
    } else if (lowerType.endsWith('.code') || lowerType.endsWith('.function')) {
      const code =
        typeof node.parameters?.jsCode === 'string'
          ? node.parameters.jsCode
          : typeof node.parameters?.functionCode === 'string'
            ? node.parameters.functionCode
            : '';
      const dangerousMatch = code.match(/\b(child_process|execSync|spawnSync|eval\s*\(|new Function)\b/);
      if (dangerousMatch) {
        findings.push({
          id: `FS-SEC-006:${nodeKey}:parameters.jsCode`,
          ruleId: 'FS-SEC-006',
          severity: 'high',
          title: `Dangerous runtime call "${dangerousMatch[1]}" in Code node`,
          description: `Code node "${nodeName}"${disabledNote} invokes "${dangerousMatch[1]}", bypassing safe data-transform isolation.`,
          remediation: 'Remove shell execution or dynamic code evaluation from Code nodes.',
          nodeKey,
          nodeName,
          fieldPath: 'parameters.jsCode',
          matchedSnippet: dangerousMatch[0],
          introducedInDiff: false,
        });
      }
    }

    // Rule FS-OPS-007: Staging / Unmapped Credential Reference
    if (node.credentials) {
      for (const [credType, credRef] of Object.entries(node.credentials)) {
        const combined = `${credRef.id ?? ''} ${credRef.name ?? ''}`;
        if (STAGING_CRED_REGEX.test(combined)) {
          findings.push({
            id: `FS-OPS-007:${nodeKey}:credentials.${credType}`,
            ruleId: 'FS-OPS-007',
            severity: 'high',
            title: `Staging/non-prod credential bound (${credType})`,
            description: `Node "${nodeName}"${disabledNote} binds credential "${credRef.name}" (id: ${credRef.id ?? 'unset'}), which appears scoped to a non-production environment.`,
            remediation: 'Map this credential to its Production Credential ID in Promote to Prod.',
            nodeKey,
            nodeName,
            fieldPath: `credentials.${credType}`,
            matchedSnippet: `${credRef.name} (${credRef.id ?? 'no-id'})`,
            introducedInDiff: false,
          });
        }
      }
    }

    // Rule FS-SEC-008: Disabled TLS Verification or Plaintext HTTP External Call
    const options = node.parameters?.options as Record<string, unknown> | undefined;
    if (
      options?.allowUnauthorizedCerts === true ||
      options?.ignoreSSLIssues === true ||
      node.parameters?.allowUnauthorizedCerts === true
    ) {
      findings.push({
        id: `FS-SEC-008:${nodeKey}:parameters.options.allowUnauthorizedCerts`,
        ruleId: 'FS-SEC-008',
        severity: 'medium',
        title: 'TLS certificate verification disabled',
        description: `Node "${nodeName}"${disabledNote} sets allowUnauthorizedCerts/ignoreSSLIssues = true, exposing outbound traffic to MITM interception.`,
        remediation: 'Re-enable TLS certificate validation and install trusted internal CA certs on the n8n host.',
        nodeKey,
        nodeName,
        fieldPath: 'parameters.options.allowUnauthorizedCerts',
        matchedSnippet: 'allowUnauthorizedCerts: true',
        introducedInDiff: false,
      });
    } else {
      for (const leaf of leaves) {
        const plainHttp = leaf.value.match(
          /\bhttp:\/\/(?!localhost\b|127\.0\.0\.1\b|0\.0\.0\.0\b)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}[^\s"'`]*/i,
        );
        if (plainHttp) {
          findings.push({
            id: `FS-SEC-008:${nodeKey}:${leaf.fieldPath}`,
            ruleId: 'FS-SEC-008',
            severity: 'medium',
            title: 'Unencrypted plaintext HTTP endpoint',
            description: `Node "${nodeName}"${disabledNote} sends data over plaintext http:// (${redactSecretsInText(plainHttp[0])}).`,
            remediation: 'Upgrade the target endpoint to HTTPS.',
            nodeKey,
            nodeName,
            fieldPath: leaf.fieldPath,
            matchedSnippet: redactSecretsInText(plainHttp[0]),
            introducedInDiff: false,
          });
          break;
        }
      }
    }
  }

  return findings;
}

function scanDiffRegressions(diff: WorkflowDiffResult): SecurityFinding[] {
  const findings: SecurityFinding[] = [];

  for (const nodeDiff of diff.nodes) {
    if (nodeDiff.status !== 'modified') continue;

    for (const block of nodeDiff.textDiffs) {
      if (block.kind !== 'prompt') continue;

      const removedText = block.lines
        .filter((l) => l.type === 'remove')
        .map((l) => l.content)
        .join('\n');
      const keptAndAddedText = block.lines
        .filter((l) => l.type !== 'remove')
        .map((l) => l.content)
        .join('\n');

      const upperRemoved = removedText.toUpperCase();
      const upperAfter = keptAndAddedText.toUpperCase();
      const droppedGuardrails = GUARDRAIL_TOKENS.filter(
        (token) => upperRemoved.includes(token.match) && !upperAfter.includes(token.match),
      ).map((token) => token.label);

      const oldLength = block.lines
        .filter((l) => l.type !== 'add')
        .reduce((acc, l) => acc + l.content.length, 0);
      const newLength = block.lines
        .filter((l) => l.type !== 'remove')
        .reduce((acc, l) => acc + l.content.length, 0);
      const significantShrink =
        oldLength >= 120 && newLength < oldLength * 0.65 && block.removedLines >= 2;

      if (droppedGuardrails.length > 0 || significantShrink) {
        const detail =
          droppedGuardrails.length > 0
            ? `Removed guardrail constraints (${droppedGuardrails.slice(0, 4).join(', ')})`
            : `System prompt shrank by ${Math.round(((oldLength - newLength) / oldLength) * 100)}%`;

        findings.push({
          id: `FS-AI-009:${nodeDiff.key}:${block.fieldPath}`,
          ruleId: 'FS-AI-009',
          severity: 'high',
          title: 'AI prompt guardrail regression detected',
          description: `Node "${nodeDiff.name}" modified ${block.label}: ${detail}. This frequently breaks downstream JSON parsers or leaks unverified claims.`,
          remediation: 'Restore explicit output schema and safety boundaries before merging to production.',
          nodeKey: nodeDiff.key,
          nodeName: nodeDiff.name,
          fieldPath: block.fieldPath,
          matchedSnippet: detail,
          introducedInDiff: true,
        });
      }
    }
  }

  return findings;
}

const SEVERITY_RANK: Record<AuditSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function auditWorkflow(
  headWorkflow: N8nWorkflow,
  diff?: WorkflowDiffResult,
  baseWorkflow?: N8nWorkflow,
): AuditResult {
  const headFindings = scanSingleWorkflow(headWorkflow);
  const baseFindingIds = new Set(
    baseWorkflow ? scanSingleWorkflow(baseWorkflow).map((f) => f.id) : [],
  );

  for (const finding of headFindings) {
    if (baseWorkflow) {
      finding.introducedInDiff = !baseFindingIds.has(finding.id);
    } else if (diff && finding.nodeKey) {
      const nodeDiff = diff.nodes.find((n) => n.key === finding.nodeKey);
      finding.introducedInDiff =
        nodeDiff?.status === 'added' || nodeDiff?.status === 'modified';
    }
  }

  const regressionFindings = diff ? scanDiffRegressions(diff) : [];
  const allFindings = [...headFindings, ...regressionFindings].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.introducedInDiff !== b.introducedInDiff) return a.introducedInDiff ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  let critical = 0;
  let high = 0;
  let medium = 0;
  let low = 0;
  let introducedCount = 0;

  for (const f of allFindings) {
    if (f.severity === 'critical') critical += 1;
    else if (f.severity === 'high') high += 1;
    else if (f.severity === 'medium') medium += 1;
    else low += 1;
    if (f.introducedInDiff) introducedCount += 1;
  }

  const verdict: AuditResult['summary']['verdict'] =
    critical > 0 || high > 0 ? 'blocked' : medium > 0 ? 'warning' : 'passed';

  return {
    findings: allFindings,
    summary: {
      total: allFindings.length,
      critical,
      high,
      medium,
      low,
      introducedCount,
      verdict,
    },
  };
}

export function severityMeetsThreshold(
  severity: AuditSeverity,
  threshold: AuditSeverity | 'none',
): boolean {
  if (threshold === 'none') return false;
  return SEVERITY_RANK[severity] <= SEVERITY_RANK[threshold];
}

export function getRuleMetadata(): Array<{
  ruleId: AuditRuleId;
  severity: AuditSeverity;
  name: string;
}> {
  return [
    { ruleId: 'FS-SEC-001', severity: 'critical', name: 'Hardcoded API Keys & Bearer Tokens' },
    { ruleId: 'FS-SEC-002', severity: 'critical', name: 'Plaintext Passwords & Private Keys' },
    { ruleId: 'FS-SEC-003', severity: 'high', name: 'Unauthenticated Public Webhook / Missing Auth Credential' },
    { ruleId: 'FS-SEC-004', severity: 'high', name: 'Non-Production URL / Host Leak' },
    { ruleId: 'FS-REL-005', severity: 'medium', name: 'Missing Global Error Workflow' },
    { ruleId: 'FS-SEC-006', severity: 'critical', name: 'Shell Execution & Command Injection' },
    { ruleId: 'FS-OPS-007', severity: 'high', name: 'Staging / Unmapped Credential Binding' },
    { ruleId: 'FS-SEC-008', severity: 'medium', name: 'Disabled TLS / Plaintext HTTP' },
    { ruleId: 'FS-AI-009', severity: 'high', name: 'AI Prompt Guardrail Regression' },
    { ruleId: 'FS-REL-010', severity: 'low', name: 'Pinned Test Data in Workflow' },
  ];
}
