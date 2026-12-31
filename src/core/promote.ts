import {
  auditWorkflow,
  getWebhookAuthCredentialStatus,
  isN8nExpression,
  redactSecret,
} from './audit';
import { diffWorkflows } from './diff';
import { deepClone, getNodeKey } from './normalize';
import type {
  CredentialSurfaceItem,
  DeployScripts,
  EndpointSurfaceItem,
  N8nWorkflow,
  N8nWritableWorkflowPayload,
  PromotionPlan,
  PromotionResult,
  PromotionSurface,
  SecretSurfaceItem,
  WebhookSurfaceItem,
} from './types';

export const DEFAULT_N8N_EXAMPLE_URL = 'https://n8n.example.invalid';

const STAGING_CRED_REGEX = /\b(staging|stage|dev|development|test|sandbox|local)\b/i;
const URL_REGEX = /^https?:\/\/[^\s"'`]+$/i;
const NON_PROD_HOST_REGEX =
  /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|ngrok|trycloudflare\.com|staging\.|stage\.|dev\.|sandbox\.|-staging\.|-dev\.|\.internal\b|\.local\b)/i;

const COMPOSITE_SECRET_FIELD_REGEX =
  /(?:^|\.)(jsCode|pythonCode|functionCode|code|command|script|systemMessage|prompt|text|jsonBody|body|query|html|markdown)$/i;

const WORKFLOW_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_FILENAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CONTROL_OR_SHELL_UNSAFE_URL_REGEX = /[\u0000-\u001f\u007f\s'"`$;&|<>\\]/;

/**
 * Safely single-quotes an arbitrary value for POSIX / Bash scripts.
 * Rejects NUL bytes which cannot exist in shell strings.
 */
export function shellQuote(value: string): string {
  if (value.includes('\0')) {
    throw new Error('Shell argument cannot contain NUL bytes.');
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

const SAFE_URL_PATH_REGEX = /^[A-Za-z0-9._~/-]*$/;
const SAFE_HOSTNAME_REGEX = /^[A-Za-z0-9.-]+$/;

export function validateN8nUrl(rawUrl: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Target n8n URL is required and must start with https://.' };
  }
  if (CONTROL_OR_SHELL_UNSAFE_URL_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Target n8n URL contains disallowed control characters, quotes, whitespace, or shell metacharacters.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Target n8n URL is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Target n8n URL must use https:// (plaintext http:// is forbidden).' };
  }
  if (!parsed.hostname || !SAFE_HOSTNAME_REGEX.test(parsed.hostname)) {
    return { valid: false, error: 'Target n8n URL is missing a valid hostname.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Target n8n URL must not embed credentials.' };
  }
  if (parsed.search || parsed.hash) {
    return { valid: false, error: 'Target n8n URL must not include query strings or URL fragments.' };
  }
  if (!SAFE_URL_PATH_REGEX.test(parsed.pathname)) {
    return { valid: false, error: 'Target n8n URL path contains disallowed characters.' };
  }
  const normalized = trimmed.replace(/\/+$/, '');
  return { valid: true, normalized };
}

export function validateWorkflowId(rawId: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  const trimmed = rawId.trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }
  if (!WORKFLOW_ID_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Production workflow ID must match ^[A-Za-z0-9_-]{1,64}$.',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function validateDeployFileName(rawFileName: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  const trimmed = rawFileName.trim();
  if (!trimmed || trimmed.includes('..') || !SAFE_FILENAME_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Deploy file name must only contain alphanumeric, dot, underscore, or hyphen characters (no paths or leading dots/hyphens).',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function sanitizeEnvVarName(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return 'SECRET_KEY';
  return /^[0-9]/.test(cleaned) ? `ENV_${cleaned}` : cleaned;
}

/**
 * Strips read-only n8n workflow metadata (id, active, createdAt, updatedAt, versionId,
 * meta, pinData, tags, triggerCount) and returns ONLY fields accepted by n8n PUT /api/v1/workflows/:id.
 */
export function toWritableN8nWorkflowPayload(
  workflow: N8nWorkflow,
): N8nWritableWorkflowPayload {
  const payload: N8nWritableWorkflowPayload = {
    name: workflow.name ?? 'Untitled Workflow',
    nodes: deepClone(workflow.nodes),
    connections: deepClone(workflow.connections ?? {}),
    settings: deepClone(workflow.settings ?? {}),
  };
  if (workflow.staticData !== undefined && workflow.staticData !== null) {
    payload.staticData = deepClone(workflow.staticData);
  }
  return payload;
}

/**
 * Determines whether a secret field holds a standalone scalar token (safe for 1-click `$env`
 * replacement) vs composite code/script/prompt/multiline text (must be edited manually).
 */
export function classifySecretReplacementSafety(
  fieldPath: string,
  value: string,
): { manualRequired: boolean; manualReason?: string } {
  if (COMPOSITE_SECRET_FIELD_REGEX.test(fieldPath)) {
    return {
      manualRequired: true,
      manualReason: `Secret is embedded inside "${fieldPath.split('.').pop()}". Edit this node manually to read $env instead of overwriting the entire code/text block.`,
    };
  }
  if (/[\r\n]/.test(value)) {
    return {
      manualRequired: true,
      manualReason:
        'Secret is inside a multi-line value (such as code, script, or PEM key). Replace it manually with an n8n Credential or $env reference.',
    };
  }
  const trimmed = value.trim();
  if (trimmed.includes('-----BEGIN')) {
    return {
      manualRequired: true,
      manualReason: 'Embedded PEM private key must be migrated manually into an n8n Credential.',
    };
  }
  if (trimmed.includes('{{') || trimmed.includes('}}') || trimmed.startsWith('=')) {
    return {
      manualRequired: true,
      manualReason:
        'Secret is inside a mixed n8n expression. Refactor the expression manually to use $env / $credentials.',
    };
  }
  if (URL_REGEX.test(trimmed)) {
    return {
      manualRequired: true,
      manualReason:
        'Secret is embedded inside a URL query string. Move the credential to a header/n8n Credential manually so the endpoint URL is not overwritten.',
    };
  }
  const isStandaloneToken =
    trimmed.length > 0 &&
    trimmed.length <= 256 &&
    (/^\S+$/.test(trimmed) || /^(?:Bearer|Basic|Token)\s+\S+$/i.test(trimmed)) &&
    !/[;{}]/.test(trimmed);

  if (!isStandaloneToken) {
    return {
      manualRequired: true,
      manualReason:
        'Secret is embedded within composite text. Replace the token portion manually with $env.',
    };
  }

  return { manualRequired: false };
}

function suggestEnvVarName(
  nodeName: string,
  fieldPath: string,
  siblingLabel?: string,
): string {
  const cleanNode = nodeName
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  if (siblingLabel && siblingLabel.trim().length > 0) {
    const cleanSibling = siblingLabel
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (cleanSibling) {
      return sanitizeEnvVarName(`${cleanNode}_${cleanSibling}`);
    }
  }
  const leaf = fieldPath.split('.').pop()?.replace(/\[\d+\]/g, '').toUpperCase() ?? 'SECRET';
  if (leaf === 'VALUE' || leaf === 'PARAMETERS') {
    return sanitizeEnvVarName(cleanNode.endsWith('_API') ? `${cleanNode}_KEY` : `${cleanNode}_API_KEY`);
  }
  return sanitizeEnvVarName(`${cleanNode}_${leaf}`);
}

function walkUrls(
  value: unknown,
  prefix: string,
  out: Array<{ fieldPath: string; url: string }>,
): void {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (URL_REGEX.test(trimmed) && !isN8nExpression(trimmed)) {
      out.push({ fieldPath: prefix, url: trimmed });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => walkUrls(item, `${prefix}[${idx}]`, out));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      walkUrls(v, prefix ? `${prefix}.${k}` : k, out);
    }
  }
}

function setByFieldPath(
  root: Record<string, unknown>,
  fieldPath: string,
  newValue: unknown,
): boolean {
  const tokens: Array<string | number> = [];
  const regex = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(fieldPath)) !== null) {
    if (match[1] !== undefined) tokens.push(match[1]);
    else if (match[2] !== undefined) tokens.push(Number(match[2]));
  }
  if (tokens.length === 0) return false;

  let cursor: unknown = root;
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const tok = tokens[i];
    if (cursor === null || typeof cursor !== 'object') return false;
    cursor = (cursor as Record<string | number, unknown>)[tok];
  }
  if (cursor === null || typeof cursor !== 'object') return false;
  const last = tokens[tokens.length - 1];
  (cursor as Record<string | number, unknown>)[last] = newValue;
  return true;
}

function getByFieldPath(root: Record<string, unknown>, fieldPath: string): unknown {
  const tokens: Array<string | number> = [];
  const regex = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(fieldPath)) !== null) {
    if (match[1] !== undefined) tokens.push(match[1]);
    else if (match[2] !== undefined) tokens.push(Number(match[2]));
  }
  let cursor: unknown = root;
  for (const tok of tokens) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string | number, unknown>)[tok];
  }
  return cursor;
}

export function extractPromotionSurface(workflow: N8nWorkflow): PromotionSurface {
  const credMap = new Map<string, CredentialSurfaceItem>();
  const webhooks: WebhookSurfaceItem[] = [];
  const endpoints: EndpointSurfaceItem[] = [];
  const nodeMap = new Map<string, N8nWorkflow['nodes'][number]>();

  for (const node of workflow.nodes) {
    const nodeKey = getNodeKey(node);
    nodeMap.set(nodeKey, node);

    // Credentials
    if (node.credentials) {
      for (const [credType, ref] of Object.entries(node.credentials)) {
        const currentId = ref.id ?? '';
        const currentName = ref.name ?? '';
        const surfaceId = `${credType}::${currentId || currentName}`;
        const existing = credMap.get(surfaceId);
        if (existing) {
          existing.usedByNodes.push(node.name);
        } else {
          credMap.set(surfaceId, {
            surfaceId,
            credType,
            currentId,
            currentName,
            usedByNodes: [node.name],
            looksNonProd: STAGING_CRED_REGEX.test(`${currentId} ${currentName}`),
          });
        }
      }
    }

    // Webhooks
    const whStatus = getWebhookAuthCredentialStatus(node);
    if (whStatus.isWebhookLike) {
      const path = typeof node.parameters?.path === 'string' ? node.parameters.path : '';
      const httpMethod =
        typeof node.parameters?.httpMethod === 'string' ? node.parameters.httpMethod : 'POST';
      webhooks.push({
        nodeKey,
        nodeName: node.name,
        path,
        httpMethod,
        authentication: whStatus.authentication,
        webhookId: node.webhookId,
        isUnauthenticated: whStatus.isUnauthenticated,
        missingAuthCredential: whStatus.missingAuthCredential,
        authCredentialId: whStatus.boundCredId,
        authCredentialName: whStatus.boundCredName,
      });
    }

    // Endpoints — NEVER auto-guess a production domain for non-prod hosts!
    const foundUrls: Array<{ fieldPath: string; url: string }> = [];
    walkUrls(node.parameters ?? {}, 'parameters', foundUrls);
    for (const item of foundUrls) {
      const isNonProd = NON_PROD_HOST_REGEX.test(item.url);
      endpoints.push({
        surfaceId: `${nodeKey}::${item.fieldPath}`,
        nodeKey,
        nodeName: node.name,
        fieldPath: item.fieldPath,
        url: item.url,
        isNonProd,
        suggestedProdUrl: isNonProd ? '' : item.url,
      });
    }
  }

  // Hardcoded secrets from auditor
  const audit = auditWorkflow(workflow);
  const secrets: SecretSurfaceItem[] = [];
  const usedEnvVars = new Set<string>();
  for (const finding of audit.findings) {
    if (
      (finding.ruleId === 'FS-SEC-001' || finding.ruleId === 'FS-SEC-002') &&
      finding.nodeKey &&
      finding.nodeName &&
      finding.fieldPath
    ) {
      const targetNode = nodeMap.get(finding.nodeKey);
      const rawValue = targetNode
        ? getByFieldPath(targetNode as unknown as Record<string, unknown>, finding.fieldPath)
        : '';
      let siblingLabel: string | undefined;
      if (targetNode && finding.fieldPath.endsWith('.value')) {
        const parentPath = finding.fieldPath.slice(0, -'.value'.length);
        const parentObj = getByFieldPath(
          targetNode as unknown as Record<string, unknown>,
          parentPath,
        );
        if (parentObj && typeof parentObj === 'object' && typeof (parentObj as Record<string, unknown>).name === 'string') {
          siblingLabel = String((parentObj as Record<string, unknown>).name);
        }
      }
      const classification =
        typeof rawValue === 'string'
          ? classifySecretReplacementSafety(finding.fieldPath, rawValue)
          : { manualRequired: true, manualReason: 'Non-string secret value requires manual review.' };

      const baseVar = suggestEnvVarName(finding.nodeName, finding.fieldPath, siblingLabel);
      let uniqueVar = baseVar;
      let suffix = 2;
      while (usedEnvVars.has(uniqueVar)) {
        uniqueVar = sanitizeEnvVarName(`${baseVar}_${suffix}`);
        suffix += 1;
      }
      usedEnvVars.add(uniqueVar);

      secrets.push({
        surfaceId: `${finding.nodeKey}::${finding.fieldPath}`,
        nodeKey: finding.nodeKey,
        nodeName: finding.nodeName,
        fieldPath: finding.fieldPath,
        redactedPreview: finding.matchedSnippet ?? redactSecret('secret'),
        suggestedEnvVar: uniqueVar,
        manualRequired: classification.manualRequired,
        manualReason: classification.manualReason,
      });
    }
  }

  return {
    workflowName: workflow.name ?? 'Untitled Workflow',
    active: Boolean(workflow.active),
    errorWorkflow: workflow.settings?.errorWorkflow ?? '',
    hasPinData: Boolean(workflow.pinData && Object.keys(workflow.pinData).length > 0),
    credentials: Array.from(credMap.values()).sort(
      (a, b) => Number(b.looksNonProd) - Number(a.looksNonProd),
    ),
    webhooks,
    endpoints: endpoints.sort((a, b) => Number(b.isNonProd) - Number(a.isNonProd)),
    secrets,
  };
}

export function createDefaultPromotionPlan(
  surface: PromotionSurface,
  hints?: {
    errorWorkflow?: string;
    credentialTargets?: Record<string, { targetId: string; targetName: string }>;
    webhookCredentials?: Record<string, { targetId: string; targetName: string }>;
  },
): PromotionPlan {
  const credentials: PromotionPlan['credentials'] = {};
  for (const c of surface.credentials) {
    const hint = hints?.credentialTargets?.[c.currentId] ?? hints?.credentialTargets?.[c.surfaceId];
    const rewrittenId = c.looksNonProd
      ? c.currentId.replace(/(staging|stage|dev|test|sandbox)/gi, 'prod')
      : c.currentId;
    const idActuallyChanged = rewrittenId !== c.currentId && rewrittenId.trim().length > 0;
    const autoId = idActuallyChanged ? rewrittenId : c.currentId;
    // Never rename a staging credential to "Prod ..." while keeping the same non-prod ID
    const autoName =
      c.looksNonProd && idActuallyChanged
        ? c.currentName.replace(/(staging|stage|dev|test|sandbox)/gi, 'Prod')
        : c.currentName;
    credentials[c.surfaceId] = hint ?? {
      targetId: autoId,
      targetName: autoName,
    };
  }

  const webhooks: PromotionPlan['webhooks'] = {};
  for (const w of surface.webhooks) {
    const credHint = hints?.webhookCredentials?.[w.nodeKey];
    webhooks[w.nodeKey] = {
      targetPath: w.path.replace(/^staging[-/]/i, '').replace(/^dev[-/]/i, ''),
      enforceAuth: w.isUnauthenticated || w.missingAuthCredential,
      authCredentialId: credHint?.targetId ?? w.authCredentialId ?? '',
      authCredentialName: credHint?.targetName ?? w.authCredentialName ?? '',
    };
  }

  // Leave non-prod endpoint target URLs blank so user explicitly provides trusted https:// hosts
  const endpoints: PromotionPlan['endpoints'] = {};
  for (const e of surface.endpoints) {
    endpoints[e.surfaceId] = {
      targetUrl: e.isNonProd ? '' : e.url,
    };
  }

  const secrets: PromotionPlan['secrets'] = {};
  for (const s of surface.secrets) {
    secrets[s.surfaceId] = {
      replaceWithEnv: !s.manualRequired,
      envVarName: s.suggestedEnvVar,
      manualRequired: s.manualRequired,
    };
  }

  return {
    workflowName: surface.workflowName.replace(/\s*\[?(Staging|Dev|Test)\]?/gi, '').trim(),
    active: true,
    errorWorkflow: surface.errorWorkflow || hints?.errorWorkflow || 'wf-prod-error-handler-01',
    stripPinData: surface.hasPinData,
    credentials,
    webhooks,
    endpoints,
    secrets,
  };
}

export function applyPromotionPlan(
  workflow: N8nWorkflow,
  plan: PromotionPlan,
  baseWorkflow?: N8nWorkflow,
): PromotionResult {
  const prod = deepClone(workflow);
  let changesApplied = 0;

  if (plan.workflowName.trim() && plan.workflowName !== prod.name) {
    prod.name = plan.workflowName.trim();
    changesApplied += 1;
  }

  if (Boolean(prod.active) !== plan.active) {
    prod.active = plan.active;
    changesApplied += 1;
  }

  prod.settings = { ...(prod.settings ?? {}) };
  if (plan.errorWorkflow.trim() && prod.settings.errorWorkflow !== plan.errorWorkflow.trim()) {
    prod.settings.errorWorkflow = plan.errorWorkflow.trim();
    changesApplied += 1;
  }

  if (plan.stripPinData && prod.pinData && Object.keys(prod.pinData).length > 0) {
    delete prod.pinData;
    changesApplied += 1;
  }

  for (const node of prod.nodes) {
    const nodeKey = getNodeKey(node);

    // Map credentials
    if (node.credentials) {
      for (const [credType, ref] of Object.entries(node.credentials)) {
        const surfaceId = `${credType}::${ref.id || ref.name}`;
        const mapping = plan.credentials[surfaceId];
        if (mapping) {
          if (mapping.targetId !== (ref.id ?? '') || mapping.targetName !== ref.name) {
            node.credentials[credType] = {
              id: mapping.targetId,
              name: mapping.targetName,
            };
            changesApplied += 1;
          }
        }
      }
    }

    // Map webhook path, auth mode, AND bound production auth credential
    const whPlan = plan.webhooks[nodeKey];
    if (whPlan && node.parameters) {
      if (whPlan.targetPath && node.parameters.path !== whPlan.targetPath) {
        node.parameters.path = whPlan.targetPath;
        changesApplied += 1;
      }
      if (whPlan.enforceAuth) {
        const whStatus = getWebhookAuthCredentialStatus(node);
        const currentAuth = String(node.parameters.authentication ?? '').trim();
        const lowerCurrent = currentAuth.toLowerCase();
        if (
          !currentAuth ||
          lowerCurrent === 'none' ||
          !whStatus.supportedAuthModes.includes(lowerCurrent)
        ) {
          node.parameters.authentication = whStatus.defaultAuthMode;
          changesApplied += 1;
        }
        const authCredId = (whPlan.authCredentialId ?? '').trim();
        if (authCredId.length > 0) {
          const authMode = String(node.parameters.authentication || whStatus.defaultAuthMode).toLowerCase();
          const credKey =
            authMode === 'basicauth'
              ? 'httpBasicAuth'
              : authMode === 'jwtauth'
                ? 'jwtAuth'
                : 'httpHeaderAuth';
          const authCredName =
            (whPlan.authCredentialName ?? '').trim() || `Prod ${credKey}`;
          node.credentials = { ...(node.credentials ?? {}) };
          const prev = node.credentials[credKey];
          if (!prev || prev.id !== authCredId || prev.name !== authCredName) {
            node.credentials[credKey] = {
              id: authCredId,
              name: authCredName,
            };
            changesApplied += 1;
          }
        }
      }
    }

    // Map endpoints (only when user provided a non-empty targetUrl)
    for (const [surfaceId, epPlan] of Object.entries(plan.endpoints)) {
      if (!surfaceId.startsWith(`${nodeKey}::`)) continue;
      const fieldPath = surfaceId.slice(nodeKey.length + 2);
      const currentVal = getByFieldPath(node as unknown as Record<string, unknown>, fieldPath);
      const targetUrl = epPlan.targetUrl.trim();
      if (typeof currentVal === 'string' && targetUrl.length > 0 && targetUrl !== currentVal) {
        if (setByFieldPath(node as unknown as Record<string, unknown>, fieldPath, targetUrl)) {
          changesApplied += 1;
        }
      }
    }

    // Replace ONLY standalone scalar secrets with $env expression; refuse to clobber composite code/text
    for (const [surfaceId, secPlan] of Object.entries(plan.secrets)) {
      if (!secPlan.replaceWithEnv || secPlan.manualRequired || !surfaceId.startsWith(`${nodeKey}::`)) {
        continue;
      }
      const fieldPath = surfaceId.slice(nodeKey.length + 2);
      const currentVal = getByFieldPath(node as unknown as Record<string, unknown>, fieldPath);
      if (typeof currentVal === 'string') {
        const safety = classifySecretReplacementSafety(fieldPath, currentVal);
        if (safety.manualRequired) {
          continue;
        }
        const safeVar = sanitizeEnvVarName(secPlan.envVarName);
        const isBearer = /^Bearer\s+/i.test(currentVal.trim());
        const envExpr = isBearer
          ? `={{ "Bearer " + $env.${safeVar} }}`
          : `={{ $env.${safeVar} }}`;
        if (setByFieldPath(node as unknown as Record<string, unknown>, fieldPath, envExpr)) {
          changesApplied += 1;
        }
      }
    }

    // Auto-fix allowUnauthorizedCerts ONLY when endpoint was explicitly promoted to a trusted https:// prod host
    const opts = node.parameters?.options as Record<string, unknown> | undefined;
    if (opts?.allowUnauthorizedCerts === true) {
      const urlVal = typeof node.parameters?.url === 'string' ? node.parameters.url : '';
      if (urlVal.startsWith('https://') && !NON_PROD_HOST_REGEX.test(urlVal)) {
        opts.allowUnauthorizedCerts = false;
        changesApplied += 1;
      }
    }
  }

  const diffFromStaging = diffWorkflows(workflow, prod);
  const diffFromBase = baseWorkflow ? diffWorkflows(baseWorkflow, prod) : undefined;
  const postAudit = baseWorkflow
    ? auditWorkflow(prod, diffFromBase, baseWorkflow)
    : auditWorkflow(prod);
  const prodApiPayload = toWritableN8nWorkflowPayload(prod);

  return {
    prodWorkflow: prod,
    prodApiPayload,
    changesApplied,
    diffFromStaging,
    diffFromBase,
    postAudit,
  };
}

export function generateDeployScripts(
  prodWorkflow: N8nWorkflow,
  options?: {
    n8nBaseUrl?: string;
    targetWorkflowId?: string;
    fileName?: string;
  },
): DeployScripts {
  const urlCheck = validateN8nUrl(options?.n8nBaseUrl ?? DEFAULT_N8N_EXAMPLE_URL);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error(urlCheck.error ?? 'Invalid n8nBaseUrl.');
  }

  // Never reuse staging/source prodWorkflow.id automatically — only accept explicit validated ID
  const idCheck = validateWorkflowId(options?.targetWorkflowId ?? '');
  if (!idCheck.valid) {
    throw new Error(idCheck.error ?? 'Invalid targetWorkflowId.');
  }

  const fileCheck = validateDeployFileName(options?.fileName ?? 'prod.workflow.json');
  if (!fileCheck.valid || !fileCheck.normalized) {
    throw new Error(fileCheck.error ?? 'Invalid fileName.');
  }

  const quotedUrl = shellQuote(urlCheck.normalized);
  const quotedFile = shellQuote(fileCheck.normalized);
  const desiredActive = prodWorkflow.active !== false;
  const expectedActiveStr = desiredActive ? 'true' : 'false';
  const activationAction = desiredActive ? 'activate' : 'deactivate';

  const workflowIdLines = idCheck.normalized
    ? [
        `DEFAULT_WORKFLOW_ID=${shellQuote(idCheck.normalized)}`,
        'WORKFLOW_ID="${N8N_WORKFLOW_ID:-$DEFAULT_WORKFLOW_ID}"',
      ]
    : [
        '# No production workflow ID was hardcoded — set N8N_WORKFLOW_ID explicitly (never reuse staging ID)',
        ': "${N8N_WORKFLOW_ID:?Set N8N_WORKFLOW_ID to your target production workflow ID before running}"',
        'WORKFLOW_ID="${N8N_WORKFLOW_ID}"',
      ];

  const runtimeValidationBlock = `URL_RE='^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?$'
ID_RE='^[A-Za-z0-9_-]{1,64}$'
if [[ ! "\${N8N_URL}" =~ \${URL_RE} ]]; then
  echo "Error: N8N_PROD_URL must be a valid https:// URL without credentials, query strings, or whitespace" >&2
  exit 1
fi
if [[ ! "\${WORKFLOW_ID}" =~ \${ID_RE} ]]; then
  echo "Error: N8N_WORKFLOW_ID must match ^[A-Za-z0-9_-]{1,64}$" >&2
  exit 1
fi`;

  const deployBash = `#!/usr/bin/env bash
set -euo pipefail

# FlowStage Safe Production Promotion Script
# Required env var: export N8N_PROD_API_KEY="your_n8n_api_key"
: "\${N8N_PROD_API_KEY:?Set N8N_PROD_API_KEY before running deploy}"

DEFAULT_N8N_URL=${quotedUrl}
N8N_URL="\${N8N_PROD_URL:-\$DEFAULT_N8N_URL}"
${workflowIdLines.join('\n')}
PAYLOAD_FILE=${quotedFile}
EXPECTED_ACTIVE=${shellQuote(expectedActiveStr)}
ACTIVATION_ACTION=${shellQuote(activationAction)}

${runtimeValidationBlock}

if [[ ! -f "\${PAYLOAD_FILE}" ]]; then
  echo "Error: payload file not found: \${PAYLOAD_FILE}" >&2
  exit 1
fi

BACKUP_FILE="backup-\${WORKFLOW_ID}-\$(date +%Y%m%d-%H%M%S).json"
TMP_PAYLOAD="\$(mktemp)"
TMP_RESP="\$(mktemp)"
trap 'rm -f "\${TMP_PAYLOAD}" "\${TMP_RESP}"' EXIT

n8n_api() {
  local method="\$1"
  local url="\$2"
  local out_file="\$3"
  shift 3
  local status
  status="\$(curl -sS -X "\${method}" -o "\${out_file}" -w '%{http_code}' \\
    -H "X-N8N-API-KEY: \${N8N_PROD_API_KEY}" "\$@" "\${url}")"
  if [[ ! "\${status}" =~ ^2[0-9][0-9]\$ ]]; then
    echo "Error: \${method} \${url} returned HTTP \${status} (redirects and non-2xx responses are rejected)" >&2
    head -c 512 "\${out_file}" >&2 || true
    exit 1
  fi
}

echo "[1/4] Snapshotting current production workflow -> \${BACKUP_FILE}"
n8n_api GET "\${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}" "\${BACKUP_FILE}"

echo "[2/4] Extracting writable n8n PUT payload and promoting \${PAYLOAD_FILE}"
IFS=\$'\\t' read -r EXPECTED_NAME EXPECTED_NODES <<<"$(node -e '
  const fs = require("fs");
  const raw = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const out = {
    name: raw.name,
    nodes: raw.nodes,
    connections: raw.connections || {},
    settings: raw.settings || {},
  };
  if (raw.staticData !== undefined && raw.staticData !== null) {
    out.staticData = raw.staticData;
  }
  fs.writeFileSync(process.argv[2], JSON.stringify(out));
  process.stdout.write(JSON.stringify(String(out.name || "")) + "\\t" + String(Array.isArray(out.nodes) ? out.nodes.length : 0));
' "\${PAYLOAD_FILE}" "\${TMP_PAYLOAD}")"

n8n_api PUT "\${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}" "\${TMP_RESP}" \\
  -H "Content-Type: application/json" \\
  --data-binary @"\${TMP_PAYLOAD}"

echo "[3/4] Applying workflow activation state (\${ACTIVATION_ACTION})"
n8n_api POST "\${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}/\${ACTIVATION_ACTION}" "\${TMP_RESP}"

echo "[4/4] Verifying deployed workflow state"
n8n_api GET "\${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}" "\${TMP_RESP}"
node -e '
  const fs = require("fs");
  const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const expectedActive = process.argv[2] === "true";
  const expectedName = JSON.parse(process.argv[3]);
  const expectedNodes = Number(process.argv[4]);
  const expectedId = process.argv[5];
  if (d.id !== undefined && String(d.id) !== expectedId) {
    console.error("Verification failed: workflow id mismatch");
    process.exit(1);
  }
  if (String(d.name || "") !== expectedName) {
    console.error("Verification failed: expected name=" + expectedName + ", got " + d.name);
    process.exit(1);
  }
  if (Boolean(d.active) !== expectedActive) {
    console.error("Verification failed: expected active=" + expectedActive + ", got active=" + d.active);
    process.exit(1);
  }
  if (!Array.isArray(d.nodes) || d.nodes.length !== expectedNodes) {
    console.error("Verification failed: expected nodes=" + expectedNodes + ", got " + (d.nodes?.length ?? 0));
    process.exit(1);
  }
  console.log("Verified:", d.name, "| active:", d.active, "| nodes:", d.nodes.length);
' "\${TMP_RESP}" "\${EXPECTED_ACTIVE}" "\${EXPECTED_NAME}" "\${EXPECTED_NODES}" "\${WORKFLOW_ID}"

echo "Done. Rollback snapshot saved at: \${BACKUP_FILE}"`;

  const rollbackBash = `#!/usr/bin/env bash
set -euo pipefail

# FlowStage Instant Rollback Script
: "\${N8N_PROD_API_KEY:?Set N8N_PROD_API_KEY before running rollback}"
BACKUP_FILE="\${1:?Usage: ./rollback.sh <backup-file.json>}"

DEFAULT_N8N_URL=${quotedUrl}
N8N_URL="\${N8N_PROD_URL:-\$DEFAULT_N8N_URL}"
${workflowIdLines.join('\n')}

${runtimeValidationBlock}

if [[ ! -f "\${BACKUP_FILE}" ]]; then
  echo "Error: backup snapshot not found: \${BACKUP_FILE}" >&2
  exit 1
fi

TMP_RESTORE="\$(mktemp)"
TMP_RESP="\$(mktemp)"
trap 'rm -f "\${TMP_RESTORE}" "\${TMP_RESP}"' EXIT

n8n_api() {
  local method="\$1"
  local url="\$2"
  local out_file="\$3"
  shift 3
  local status
  status="\$(curl -sS -X "\${method}" -o "\${out_file}" -w '%{http_code}' \\
    -H "X-N8N-API-KEY: \${N8N_PROD_API_KEY}" "\$@" "\${url}")"
  if [[ ! "\${status}" =~ ^2[0-9][0-9]\$ ]]; then
    echo "Error: \${method} \${url} returned HTTP \${status} (redirects and non-2xx responses are rejected)" >&2
    head -c 512 "\${out_file}" >&2 || true
    exit 1
  fi
}

echo "[1/3] Extracting writable fields from backup snapshot \${BACKUP_FILE}"
IFS=\$'\\t' read -r BACKUP_ACTIVE BACKUP_NAME BACKUP_NODES <<<"$(node -e '
  const fs = require("fs");
  const raw = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const out = {
    name: raw.name,
    nodes: raw.nodes,
    connections: raw.connections || {},
    settings: raw.settings || {},
  };
  if (raw.staticData !== undefined && raw.staticData !== null) {
    out.staticData = raw.staticData;
  }
  fs.writeFileSync(process.argv[2], JSON.stringify(out));
  process.stdout.write((raw.active ? "true" : "false") + "\\t" + JSON.stringify(String(out.name || "")) + "\\t" + String(Array.isArray(out.nodes) ? out.nodes.length : 0));
' "\${BACKUP_FILE}" "\${TMP_RESTORE}")"

echo "[2/3] Restoring workflow definition to \${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}"
n8n_api PUT "\${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}" "\${TMP_RESP}" \\
  -H "Content-Type: application/json" \\
  --data-binary @"\${TMP_RESTORE}"

RESTORE_ACTION="deactivate"
if [[ "\${BACKUP_ACTIVE}" == "true" ]]; then
  RESTORE_ACTION="activate"
fi

echo "[3/3] Restoring active state (\${RESTORE_ACTION}) and verifying"
n8n_api POST "\${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}/\${RESTORE_ACTION}" "\${TMP_RESP}"
n8n_api GET "\${N8N_URL}/api/v1/workflows/\${WORKFLOW_ID}" "\${TMP_RESP}"
node -e '
  const fs = require("fs");
  const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const expectedActive = process.argv[2] === "true";
  const expectedName = JSON.parse(process.argv[3]);
  const expectedNodes = Number(process.argv[4]);
  if (String(d.name || "") !== expectedName || Boolean(d.active) !== expectedActive || !Array.isArray(d.nodes) || d.nodes.length !== expectedNodes) {
    console.error("Rollback verification failed: remote workflow does not match backup snapshot");
    process.exit(1);
  }
  console.log("Rollback verified:", d.name, "| active:", d.active, "| nodes:", d.nodes.length);
' "\${TMP_RESP}" "\${BACKUP_ACTIVE}" "\${BACKUP_NAME}" "\${BACKUP_NODES}"

echo "Rollback complete."`;

  return { deployBash, rollbackBash };
}
