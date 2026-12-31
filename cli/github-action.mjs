// src/cli/github-action-lib.ts
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

// src/core/normalize.ts
var NODE_NOISE_KEYS = /* @__PURE__ */ new Set(["position", "notesInFlow"]);
function isWorkflowObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value;
  return Array.isArray(obj.nodes) && obj.nodes.every(
    (n) => n && typeof n === "object" && typeof n.name === "string" && typeof n.type === "string"
  );
}
function canonicalizeValue(value) {
  if (value === null || value === void 0) return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === "object") {
    const record = value;
    const sorted = {};
    const keys = Object.keys(record).sort();
    for (const key of keys) {
      const val = record[key];
      if (val !== void 0) {
        sorted[key] = canonicalizeValue(val);
      }
    }
    return sorted;
  }
  return value;
}
function stableStringify(value, indent = 2) {
  return JSON.stringify(canonicalizeValue(value), null, indent);
}
function stripNodeNoise(node) {
  const cleaned = {};
  for (const [key, value] of Object.entries(node)) {
    if (NODE_NOISE_KEYS.has(key)) continue;
    if (value === void 0) continue;
    cleaned[key] = canonicalizeValue(value);
  }
  return canonicalizeValue(cleaned);
}
function getNodeKey(node) {
  return node.id && node.id.trim().length > 0 ? node.id.trim() : `name::${node.name}`;
}

// src/core/lineDiff.ts
var MAX_LCS_CELLS = 16e5;
function computeLineDiff(oldText, newText) {
  const oldLines = oldText.length === 0 ? [] : oldText.replace(/\r\n/g, "\n").split("\n");
  const newLines = newText.length === 0 ? [] : newText.replace(/\r\n/g, "\n").split("\n");
  if (oldLines.length === 0 && newLines.length === 0) {
    return [];
  }
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  const result = [];
  for (let i = 0; i < prefix; i += 1) {
    result.push({
      type: "context",
      oldLine: i + 1,
      newLine: i + 1,
      content: oldLines[i]
    });
  }
  const midOld = oldLines.slice(prefix, oldEnd + 1);
  const midNew = newLines.slice(prefix, newEnd + 1);
  if (midOld.length * midNew.length <= MAX_LCS_CELLS) {
    const m = midOld.length;
    const n = midNew.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i2 = m - 1; i2 >= 0; i2 -= 1) {
      for (let j2 = n - 1; j2 >= 0; j2 -= 1) {
        if (midOld[i2] === midNew[j2]) {
          dp[i2 * stride + j2] = dp[(i2 + 1) * stride + (j2 + 1)] + 1;
        } else {
          const down = dp[(i2 + 1) * stride + j2];
          const right = dp[i2 * stride + (j2 + 1)];
          dp[i2 * stride + j2] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        result.push({
          type: "context",
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          content: midOld[i]
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        result.push({
          type: "remove",
          oldLine: prefix + i + 1,
          content: midOld[i]
        });
        i += 1;
      } else {
        result.push({
          type: "add",
          newLine: prefix + j + 1,
          content: midNew[j]
        });
        j += 1;
      }
    }
    while (i < m) {
      result.push({
        type: "remove",
        oldLine: prefix + i + 1,
        content: midOld[i]
      });
      i += 1;
    }
    while (j < n) {
      result.push({
        type: "add",
        newLine: prefix + j + 1,
        content: midNew[j]
      });
      j += 1;
    }
  } else {
    for (let i = 0; i < midOld.length; i += 1) {
      result.push({
        type: "remove",
        oldLine: prefix + i + 1,
        content: midOld[i]
      });
    }
    for (let j = 0; j < midNew.length; j += 1) {
      result.push({
        type: "add",
        newLine: prefix + j + 1,
        content: midNew[j]
      });
    }
  }
  for (let i = oldEnd + 1, j = newEnd + 1; i < oldLines.length; i += 1, j += 1) {
    result.push({
      type: "context",
      oldLine: i + 1,
      newLine: j + 1,
      content: oldLines[i]
    });
  }
  return result;
}
function collapseDiffContext(lines, contextLines = 3) {
  if (lines.length === 0) return [];
  const keep = new Array(lines.length).fill(false);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].type !== "context") {
      const start = Math.max(0, i - contextLines);
      const end = Math.min(lines.length - 1, i + contextLines);
      for (let k = start; k <= end; k += 1) {
        keep[k] = true;
      }
    }
  }
  const collapsed = [];
  let inGap = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (keep[i]) {
      inGap = false;
      collapsed.push(lines[i]);
    } else if (!inGap) {
      inGap = true;
      collapsed.push({
        type: "context",
        content: "\xB7\xB7\xB7"
      });
    }
  }
  return collapsed;
}
function getNestedValue(obj, path) {
  let cursor = obj;
  for (const seg of path) {
    if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) return void 0;
    cursor = cursor[seg];
  }
  return cursor;
}
function extractSemanticTextFields(node) {
  if (!node?.parameters) return [];
  const params = node.parameters;
  const fields = [];
  const lowerType = node.type.toLowerCase();
  const isAiNode = lowerType.includes("langchain") || lowerType.includes("openai") || lowerType.includes("anthropic") || lowerType.includes("gemini") || lowerType.includes("agent") || lowerType.includes("llm");
  const promptChecks = [
    { path: ["options", "systemMessage"], label: "System Prompt" },
    { path: ["systemMessage"], label: "System Prompt" },
    { path: ["prompt"], label: "Prompt" }
  ];
  if (isAiNode) {
    promptChecks.push({ path: ["text"], label: "User Prompt" });
  }
  for (const check of promptChecks) {
    const val = getNestedValue(params, check.path);
    if (typeof val === "string" && val.trim().length > 0) {
      const fieldPath = `parameters.${check.path.join(".")}`;
      fields.push({
        key: fieldPath,
        label: check.label,
        fieldPath,
        kind: "prompt",
        language: "markdown",
        value: val
      });
    }
  }
  const messagesObj = params.messages;
  const msgArray = Array.isArray(messagesObj?.values) ? messagesObj.values : Array.isArray(messagesObj?.messageValues) ? messagesObj.messageValues : null;
  if (msgArray) {
    msgArray.forEach((entry, idx) => {
      if (!entry || typeof entry !== "object") return;
      const msg = entry;
      const content = typeof msg.content === "string" ? msg.content : typeof msg.message === "string" ? msg.message : null;
      if (content && content.trim().length > 0) {
        const role = typeof msg.role === "string" ? msg.role : typeof msg.type === "string" ? msg.type : `msg[${idx}]`;
        const propName = typeof msg.content === "string" ? "content" : "message";
        const fieldPath = `parameters.messages[${idx}].${propName}`;
        fields.push({
          key: fieldPath,
          label: `Prompt (${role})`,
          fieldPath,
          kind: "prompt",
          language: "markdown",
          value: content
        });
      }
    });
  }
  const codeChecks = [
    { path: ["jsCode"], label: "JavaScript Code", language: "javascript" },
    { path: ["pythonCode"], label: "Python Code", language: "python" },
    { path: ["functionCode"], label: "Function Code", language: "javascript" },
    { path: ["code"], label: "Code", language: "javascript" },
    { path: ["command"], label: "Shell Command", language: "text" }
  ];
  for (const check of codeChecks) {
    const val = getNestedValue(params, check.path);
    if (typeof val === "string" && val.trim().length > 0) {
      const fieldPath = `parameters.${check.path.join(".")}`;
      fields.push({
        key: fieldPath,
        label: check.label,
        fieldPath,
        kind: "code",
        language: check.language,
        value: val
      });
    }
  }
  return fields;
}
function omitExtractedFieldsFromParams(params, extractedPaths) {
  if (!params) return {};
  const clone = JSON.parse(JSON.stringify(params));
  for (const fullPath of extractedPaths) {
    if (!fullPath.startsWith("parameters.")) continue;
    const rel = fullPath.slice("parameters.".length);
    if (rel.includes("[")) continue;
    const segments = rel.split(".");
    let cursor = clone;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const next = cursor[segments[i]];
      if (!next || typeof next !== "object" || Array.isArray(next)) {
        cursor = {};
        break;
      }
      cursor = next;
    }
    const leaf = segments[segments.length - 1];
    if (leaf in cursor) {
      delete cursor[leaf];
    }
  }
  return clone;
}

// src/core/audit.ts
var SECRET_TOKEN_PATTERNS = [
  {
    label: "Stripe API Key",
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/
  },
  {
    label: "OpenAI / API Secret Key",
    regex: /\bsk-(?:live|proj|ant|test|svcacct)?-?[A-Za-z0-9_-]{12,}\b/
  },
  {
    label: "GitHub Personal Access Token",
    regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/
  },
  {
    label: "AWS Access Key ID",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/
  },
  {
    label: "Slack Token",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/
  },
  {
    label: "Google API Key",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/
  },
  {
    label: "Slack Incoming Webhook",
    regex: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/
  },
  {
    label: "Hardcoded Bearer Token",
    regex: /\bBearer\s+(?!\{\{)(?!\$)(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{16,}\b/
  }
];
var SENSITIVE_FIELD_KEY_REGEX = /(?:^|[._-])(password|passwd|pwd|secret|client_?secret|private_?key|api_?key|access_?token|auth_?token|signing_?secret)$/i;
var PEM_PRIVATE_KEY_REGEX = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/;
var NON_PROD_URL_PATTERNS = [
  { label: "localhost", regex: /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?\b/i },
  {
    label: "tunnel URL",
    regex: /\bhttps?:\/\/[^\s"'`]*?(?:ngrok(?:-free)?\.(?:io|app)|trycloudflare\.com|loca\.lt)\b/i
  },
  {
    label: "staging/dev host",
    regex: /\bhttps?:\/\/[^\s"'`]*?(?:staging\.|stage\.|dev\.|sandbox\.|-staging\.|-dev\.|\.internal\b|\.local\b)[^\s"'`]*/i
  }
];
var STAGING_CRED_REGEX = /\b(staging|stage|dev|development|test|sandbox|local|placeholder|dummy)\b/i;
var GUARDRAIL_TOKENS = [
  { match: "NEVER", label: "NEVER" },
  { match: "DO NOT", label: "DO NOT" },
  { match: "MUST NOT", label: "MUST NOT" },
  { match: "STRICT JSON", label: "STRICT JSON" },
  { match: "VALID JSON", label: "VALID JSON" },
  { match: "JSON SCHEMA", label: "JSON SCHEMA" },
  { match: "HALLUCINAT", label: "HALLUCINATE" },
  { match: "FABRICAT", label: "FABRICATE" },
  { match: "CONFIDENTIAL", label: "CONFIDENTIAL" },
  { match: "REFUSE", label: "REFUSE" },
  { match: "PII", label: "PII" },
  { match: "VERIFY", label: "VERIFY" }
];
var WEBHOOK_AUTH_CRED_KEYS = {
  headerauth: ["httpHeaderAuth", "headerAuth"],
  basicauth: ["httpBasicAuth", "basicAuth"],
  jwtauth: ["jwtAuth", "httpJwtAuth"]
};
var SAFE_DYNAMIC_PREFIX_REGEX = /^(?:(?:Bearer|Basic|Token|ApiKey|Api-Key|Bot)\s*:?\s*)?$/i;
var SAFE_LITERAL_IN_EXPR_REGEX = /^(?:(?:Bearer|Basic|Token|ApiKey|Api-Key|Bot)\s*:?\s*|\s*|:|-|_)$/i;
var DYNAMIC_SECRET_SOURCE_REGEX = /\$(?:env|vars|credentials)\b/;
function isPureDynamicSecretRef(value) {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const body = trimmed.startsWith("=") ? trimmed.slice(1) : trimmed;
  const exprMatches = Array.from(body.matchAll(/\{\{([\s\S]*?)\}\}/g));
  if (exprMatches.length === 0) return false;
  const outside = body.replace(/\{\{[\s\S]*?\}\}/g, "").trim();
  if (outside.length > 0 && !SAFE_DYNAMIC_PREFIX_REGEX.test(outside)) {
    return false;
  }
  let hasSecretSource = false;
  for (const m of exprMatches) {
    const expr = (m[1] ?? "").trim();
    if (!expr) return false;
    if (DYNAMIC_SECRET_SOURCE_REGEX.test(expr)) {
      hasSecretSource = true;
    } else {
      return false;
    }
    const withoutBracketKeys = expr.replace(
      /(\$(?:env|vars|credentials)(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*)\s*\[\s*(['"])[A-Za-z0-9_.-]+\2\s*\]/g,
      "$1.KEY"
    );
    const quotedLiterals = Array.from(withoutBracketKeys.matchAll(/(?:'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)")/g));
    for (const qm of quotedLiterals) {
      const lit = qm[1] ?? qm[2] ?? "";
      if (!SAFE_LITERAL_IN_EXPR_REGEX.test(lit)) {
        return false;
      }
    }
    const templateLiterals = Array.from(withoutBracketKeys.matchAll(/`([^`]*)`/g));
    for (const tm of templateLiterals) {
      const rawTpl = tm[1] ?? "";
      const staticPart = rawTpl.replace(/\$\{[^}]*\}/g, "");
      if (staticPart.length > 0 && !SAFE_LITERAL_IN_EXPR_REGEX.test(staticPart)) {
        return false;
      }
    }
  }
  return hasSecretSource;
}
function redactSecret(raw) {
  const trimmed = raw.trim();
  const bearerMatch = trimmed.match(/^(Bearer\s+)(.+)$/i);
  if (bearerMatch) {
    const token = bearerMatch[2].trim();
    if (token.length <= 16) return `${bearerMatch[1]}[REDACTED]`;
    return `${bearerMatch[1]}${token.slice(0, 4)}\u2026[REDACTED]`;
  }
  if (trimmed.length <= 16) return "[REDACTED]";
  return `${trimmed.slice(0, 4)}\u2026[REDACTED]`;
}
function redactSecretsInText(input) {
  if (!input) return input;
  let out = input;
  out = out.replace(
    /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    "[REDACTED_PRIVATE_KEY]"
  );
  out = out.replace(
    /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g,
    "https://hooks.slack.com/services/[REDACTED]"
  );
  out = out.replace(
    /(https?:\/\/[^/\s:@"'`]+:)([^@\s"'`]+)(@)/gi,
    (_m, p1, _secret, p3) => `${p1}[REDACTED]${p3}`
  );
  const prefixedPatterns = [
    /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g,
    /\bsk-(?:live|proj|ant|test|svcacct)?-?[A-Za-z0-9_-]{12,}\b/g,
    /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    /\bAIza[0-9A-Za-z_-]{20,}\b/g
  ];
  for (const rx of prefixedPatterns) {
    out = out.replace(rx, (match) => redactSecret(match));
  }
  out = out.replace(
    /\b(Bearer\s+)(?!\{\{)(?!\$)(?!\[REDACTED\])([A-Za-z0-9._~+/=-]{6,})/gi,
    (_m, prefix, token) => {
      if (token.includes("[REDACTED]")) return `${prefix}${token}`;
      return redactSecret(`${prefix}${token}`);
    }
  );
  out = out.replace(
    /\b(Basic\s+)(?!\{\{)(?!\$)(?!\[REDACTED\])([A-Za-z0-9+/=]{8,})/gi,
    (_m, prefix) => `${prefix}[REDACTED]`
  );
  out = out.replace(
    /(["']?(?:password|passwd|pwd|client_?secret|private_?key|api_?key|access_?token|auth_?token|signing_?secret|secret|token|authorization|x-api-key|x-auth-token)["']?\s*[:=]\s*)(["'])((?:\\.|(?!\2)[^\r\n])+)\2/gi,
    (full, before, quote, val) => {
      const trimmed = val.trim();
      if (!trimmed || trimmed.includes("[REDACTED]") || isPureDynamicSecretRef(trimmed) || /^(none|null|false|true|headerAuth|basicAuth|jwtAuth)$/i.test(trimmed)) {
        return full;
      }
      return `${before}${quote}${redactSecret(trimmed)}${quote}`;
    }
  );
  out = out.replace(
    /\b(password|passwd|pwd|client_secret|private_key|api_key|access_token|auth_token|signing_secret|secret|token)=([^\s&;"'`\r\n]+)/gi,
    (full, key, val) => {
      const trimmed = val.trim();
      if (!trimmed || trimmed.includes("[REDACTED]") || trimmed.startsWith("$") || trimmed.startsWith("{{") || /^(none|null|false|true)$/i.test(trimmed)) {
        return full;
      }
      return `${key}=${redactSecret(trimmed)}`;
    }
  );
  return out;
}
function getWebhookAuthCredentialStatus(node) {
  const lowerType = node.type.toLowerCase();
  const isFormOrChat = lowerType.endsWith(".formtrigger") || lowerType.endsWith(".chattrigger");
  const isWebhookLike = lowerType.endsWith(".webhook") || isFormOrChat;
  const defaultAuthMode = isFormOrChat ? "basicAuth" : "headerAuth";
  const supportedAuthModes = isFormOrChat ? ["basicauth"] : ["headerauth", "basicauth", "jwtauth"];
  if (!isWebhookLike) {
    return {
      isWebhookLike: false,
      authentication: "none",
      isUnauthenticated: false,
      unsupportedAuthMode: false,
      missingAuthCredential: false,
      defaultAuthMode,
      supportedAuthModes
    };
  }
  const rawAuth = node.parameters?.authentication;
  const authentication = typeof rawAuth === "string" && rawAuth.trim().length > 0 ? rawAuth.trim() : "none";
  const lowerAuth = authentication.toLowerCase();
  if (lowerAuth === "none") {
    return {
      isWebhookLike: true,
      authentication: "none",
      isUnauthenticated: true,
      unsupportedAuthMode: false,
      missingAuthCredential: false,
      defaultAuthMode,
      supportedAuthModes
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
      expectedCredKey: defaultAuthMode === "basicAuth" ? "httpBasicAuth" : "httpHeaderAuth"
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
      supportedAuthModes
    };
  }
  const creds = node.credentials ?? {};
  for (const key of expectedKeys) {
    const ref = creds[key];
    if (ref && typeof ref.id === "string" && ref.id.trim().length > 0) {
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
        boundCredName: ref.name ?? ""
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
    expectedCredKey: expectedKeys[0]
  };
}
function walkStringLeaves(value, prefix, keyName, out) {
  if (typeof value === "string") {
    out.push({ fieldPath: prefix, keyName, value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      walkStringLeaves(item, `${prefix}[${idx}]`, keyName, out);
    });
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      walkStringLeaves(v, prefix ? `${prefix}.${k}` : k, k, out);
    }
  }
}
function checkHeaderNameValuePairs(params, nodeKey, nodeName, disabledNote, findings, matchedSecretPaths) {
  if (!params) return;
  const headerParams = params.headerParameters;
  const list = Array.isArray(headerParams?.parameters) ? headerParams.parameters : [];
  list.forEach((entry, idx) => {
    if (!entry || typeof entry !== "object") return;
    const row = entry;
    const headerName = typeof row.name === "string" ? row.name : "";
    const headerVal = typeof row.value === "string" ? row.value : "";
    if (!headerVal || isPureDynamicSecretRef(headerVal)) return;
    const fieldPath = `parameters.headerParameters.parameters[${idx}].value`;
    if (matchedSecretPaths.has(`${nodeKey}:${fieldPath}`)) return;
    if (/^(authorization|x-api-key|api-key|x-auth-token)$/i.test(headerName) && headerVal.trim().length >= 8) {
      matchedSecretPaths.add(`${nodeKey}:${fieldPath}`);
      findings.push({
        id: `FS-SEC-001:${nodeKey}:${fieldPath}`,
        ruleId: "FS-SEC-001",
        severity: "critical",
        title: `Hardcoded "${headerName}" header credential`,
        description: `Node "${nodeName}"${disabledNote} embeds a literal secret in HTTP header "${headerName}" instead of using n8n Credentials or $env.`,
        remediation: "Move this token into an n8n Credential or reference ={{ $env.API_TOKEN }}.",
        nodeKey,
        nodeName,
        fieldPath,
        matchedSnippet: redactSecret(headerVal),
        introducedInDiff: false
      });
    }
  });
}
function scanSingleWorkflow(workflow) {
  const findings = [];
  const matchedSecretPaths = /* @__PURE__ */ new Set();
  const errorWorkflow = workflow.settings?.errorWorkflow;
  if (typeof errorWorkflow !== "string" || errorWorkflow.trim().length === 0) {
    findings.push({
      id: "FS-REL-005:workflow:settings.errorWorkflow",
      ruleId: "FS-REL-005",
      severity: "medium",
      title: "Missing global Error Workflow",
      description: "Workflow settings.errorWorkflow is empty. Production execution failures will drop silently without alerting.",
      remediation: "Assign a dedicated error-handler workflow ID in Workflow Settings before promoting to production.",
      fieldPath: "settings.errorWorkflow",
      introducedInDiff: false
    });
  }
  if (workflow.pinData && Object.keys(workflow.pinData).length > 0) {
    const pinnedNames = Object.keys(workflow.pinData).join(", ");
    findings.push({
      id: "FS-REL-010:workflow:pinData",
      ruleId: "FS-REL-010",
      severity: "low",
      title: "Pinned test data left in workflow export",
      description: `pinData is populated for node(s): ${pinnedNames}. Pinned payloads can leak staging PII or alter manual test runs.`,
      remediation: "Strip pinData before committing or deploying to production.",
      fieldPath: "pinData",
      matchedSnippet: pinnedNames,
      introducedInDiff: false
    });
  }
  for (const node of workflow.nodes) {
    const nodeKey = getNodeKey(node);
    const nodeName = node.name;
    const lowerType = node.type.toLowerCase();
    const disabledNote = node.disabled ? " (disabled node)" : "";
    const leaves = [];
    walkStringLeaves(node.parameters ?? {}, "parameters", "", leaves);
    for (const leaf of leaves) {
      if (!leaf.value) continue;
      if (isPureDynamicSecretRef(leaf.value)) continue;
      for (const pat of SECRET_TOKEN_PATTERNS) {
        const match = leaf.value.match(pat.regex);
        if (match) {
          matchedSecretPaths.add(`${nodeKey}:${leaf.fieldPath}`);
          findings.push({
            id: `FS-SEC-001:${nodeKey}:${leaf.fieldPath}`,
            ruleId: "FS-SEC-001",
            severity: "critical",
            title: `Hardcoded ${pat.label}`,
            description: `Node "${nodeName}"${disabledNote} contains a hardcoded ${pat.label} in ${leaf.fieldPath}.`,
            remediation: "Revoke the exposed key immediately and replace with an n8n Credential or ={{ $env.SECRET_KEY }}.",
            nodeKey,
            nodeName,
            fieldPath: leaf.fieldPath,
            matchedSnippet: redactSecret(match[0]),
            introducedInDiff: false
          });
          break;
        }
      }
    }
    checkHeaderNameValuePairs(
      node.parameters,
      nodeKey,
      nodeName,
      disabledNote,
      findings,
      matchedSecretPaths
    );
    for (const leaf of leaves) {
      if (!leaf.value) continue;
      if (matchedSecretPaths.has(`${nodeKey}:${leaf.fieldPath}`)) continue;
      if (PEM_PRIVATE_KEY_REGEX.test(leaf.value)) {
        matchedSecretPaths.add(`${nodeKey}:${leaf.fieldPath}`);
        findings.push({
          id: `FS-SEC-002:${nodeKey}:${leaf.fieldPath}`,
          ruleId: "FS-SEC-002",
          severity: "critical",
          title: "Embedded PEM private key",
          description: `Node "${nodeName}"${disabledNote} embeds a raw PEM private key block in ${leaf.fieldPath}.`,
          remediation: "Store private keys in n8n encrypted credentials or a secrets manager.",
          nodeKey,
          nodeName,
          fieldPath: leaf.fieldPath,
          matchedSnippet: "[REDACTED_PRIVATE_KEY]",
          introducedInDiff: false
        });
        continue;
      }
      if (isPureDynamicSecretRef(leaf.value)) continue;
      if (SENSITIVE_FIELD_KEY_REGEX.test(leaf.keyName) && leaf.value.trim().length >= 6 && !/^(none|null|false|true|headerAuth|basicAuth|jwtAuth)$/i.test(leaf.value.trim())) {
        matchedSecretPaths.add(`${nodeKey}:${leaf.fieldPath}`);
        findings.push({
          id: `FS-SEC-002:${nodeKey}:${leaf.fieldPath}`,
          ruleId: "FS-SEC-002",
          severity: "critical",
          title: `Plaintext "${leaf.keyName}" value`,
          description: `Node "${nodeName}"${disabledNote} stores a literal sensitive value in ${leaf.fieldPath}.`,
          remediation: "Replace literal passwords/secrets with n8n Credentials or environment variables.",
          nodeKey,
          nodeName,
          fieldPath: leaf.fieldPath,
          matchedSnippet: redactSecret(leaf.value),
          introducedInDiff: false
        });
      }
    }
    const whStatus = getWebhookAuthCredentialStatus(node);
    if (whStatus.isWebhookLike) {
      const path = typeof node.parameters?.path === "string" ? node.parameters.path : "(default)";
      if (whStatus.isUnauthenticated) {
        findings.push({
          id: `FS-SEC-003:${nodeKey}:parameters.authentication`,
          ruleId: "FS-SEC-003",
          severity: "high",
          title: "Unauthenticated public Webhook endpoint",
          description: `Webhook "${nodeName}"${disabledNote} (path: /${path}) has authentication set to "none". Any internet caller can trigger this workflow.`,
          remediation: "Enable Header Auth, Basic Auth, or JWT Auth and bind a production credential ID on the webhook node before deploying.",
          nodeKey,
          nodeName,
          fieldPath: "parameters.authentication",
          matchedSnippet: `authentication: "none" (/${path})`,
          introducedInDiff: false
        });
      } else if (whStatus.unsupportedAuthMode) {
        const expectedCred = whStatus.expectedCredKey ?? "httpBasicAuth";
        findings.push({
          id: `FS-SEC-003:${nodeKey}:parameters.authentication`,
          ruleId: "FS-SEC-003",
          severity: "high",
          title: `Unsupported trigger auth "${whStatus.authentication}"`,
          description: `Trigger "${nodeName}"${disabledNote} (${node.type}) sets authentication="${whStatus.authentication}", which is not supported by this node type.`,
          remediation: `Switch authentication to "${whStatus.defaultAuthMode}" and bind a production "${expectedCred}" credential ID.`,
          nodeKey,
          nodeName,
          fieldPath: "parameters.authentication",
          matchedSnippet: `authentication: "${whStatus.authentication}" (use ${whStatus.defaultAuthMode})`,
          introducedInDiff: false
        });
      } else if (whStatus.missingAuthCredential) {
        const expectedCred = whStatus.expectedCredKey ?? "httpHeaderAuth";
        findings.push({
          id: `FS-SEC-003:${nodeKey}:credentials.${expectedCred}`,
          ruleId: "FS-SEC-003",
          severity: "high",
          title: `Webhook "${whStatus.authentication}" missing bound credential`,
          description: `Webhook "${nodeName}"${disabledNote} (path: /${path}) sets authentication="${whStatus.authentication}" without binding a valid "${expectedCred}" credential ID.`,
          remediation: `Bind a production "${expectedCred}" credential ID on this webhook node before deploying.`,
          nodeKey,
          nodeName,
          fieldPath: `credentials.${expectedCred}`,
          matchedSnippet: `authentication: "${whStatus.authentication}" (missing ${expectedCred} credential)`,
          introducedInDiff: false
        });
      }
    }
    for (const leaf of leaves) {
      if (!leaf.value) continue;
      for (const pat of NON_PROD_URL_PATTERNS) {
        const match = leaf.value.match(pat.regex);
        if (match) {
          findings.push({
            id: `FS-SEC-004:${nodeKey}:${leaf.fieldPath}`,
            ruleId: "FS-SEC-004",
            severity: "high",
            title: `Non-production ${pat.label} reference`,
            description: `Node "${nodeName}"${disabledNote} points to a non-production endpoint (${match[0]}) in ${leaf.fieldPath}.`,
            remediation: "Map this URL to an explicit trusted https:// production host in Promote to Prod or parameterize via $env.",
            nodeKey,
            nodeName,
            fieldPath: leaf.fieldPath,
            matchedSnippet: match[0],
            introducedInDiff: false
          });
          break;
        }
      }
    }
    if (lowerType.endsWith(".executecommand") || lowerType.endsWith(".ssh")) {
      const cmd = typeof node.parameters?.command === "string" ? node.parameters.command : "";
      const safeCmdPreview = redactSecretsInText(cmd.slice(0, 96));
      const hasInterpolation = cmd.includes("{{");
      findings.push({
        id: `FS-SEC-006:${nodeKey}:parameters.command`,
        ruleId: "FS-SEC-006",
        severity: hasInterpolation ? "critical" : "high",
        title: hasInterpolation ? "Command injection risk in Execute Command" : "OS Execute Command node enabled",
        description: hasInterpolation ? `Node "${nodeName}"${disabledNote} interpolates workflow input directly into a shell command ("${redactSecretsInText(cmd.slice(0, 80))}").` : `Node "${nodeName}"${disabledNote} executes host shell commands directly on the n8n runner.`,
        remediation: hasInterpolation ? "Avoid shell interpolation of untrusted inputs; sanitize strictly or replace with a typed HTTP/SDK call." : "Audit shell commands carefully and isolate self-hosted runners with least privilege.",
        nodeKey,
        nodeName,
        fieldPath: "parameters.command",
        matchedSnippet: safeCmdPreview || node.type,
        introducedInDiff: false
      });
    } else if (lowerType.endsWith(".code") || lowerType.endsWith(".function")) {
      const code = typeof node.parameters?.jsCode === "string" ? node.parameters.jsCode : typeof node.parameters?.functionCode === "string" ? node.parameters.functionCode : "";
      const dangerousMatch = code.match(/\b(child_process|execSync|spawnSync|eval\s*\(|new Function)\b/);
      if (dangerousMatch) {
        findings.push({
          id: `FS-SEC-006:${nodeKey}:parameters.jsCode`,
          ruleId: "FS-SEC-006",
          severity: "high",
          title: `Dangerous runtime call "${dangerousMatch[1]}" in Code node`,
          description: `Code node "${nodeName}"${disabledNote} invokes "${dangerousMatch[1]}", bypassing safe data-transform isolation.`,
          remediation: "Remove shell execution or dynamic code evaluation from Code nodes.",
          nodeKey,
          nodeName,
          fieldPath: "parameters.jsCode",
          matchedSnippet: dangerousMatch[0],
          introducedInDiff: false
        });
      }
    }
    if (node.credentials) {
      for (const [credType, credRef] of Object.entries(node.credentials)) {
        const combined = `${credRef.id ?? ""} ${credRef.name ?? ""}`;
        if (STAGING_CRED_REGEX.test(combined)) {
          findings.push({
            id: `FS-OPS-007:${nodeKey}:credentials.${credType}`,
            ruleId: "FS-OPS-007",
            severity: "high",
            title: `Staging/non-prod credential bound (${credType})`,
            description: `Node "${nodeName}"${disabledNote} binds credential "${credRef.name}" (id: ${credRef.id ?? "unset"}), which appears scoped to a non-production environment.`,
            remediation: "Map this credential to its Production Credential ID in Promote to Prod.",
            nodeKey,
            nodeName,
            fieldPath: `credentials.${credType}`,
            matchedSnippet: `${credRef.name} (${credRef.id ?? "no-id"})`,
            introducedInDiff: false
          });
        }
      }
    }
    const options = node.parameters?.options;
    if (options?.allowUnauthorizedCerts === true || options?.ignoreSSLIssues === true || node.parameters?.allowUnauthorizedCerts === true) {
      findings.push({
        id: `FS-SEC-008:${nodeKey}:parameters.options.allowUnauthorizedCerts`,
        ruleId: "FS-SEC-008",
        severity: "medium",
        title: "TLS certificate verification disabled",
        description: `Node "${nodeName}"${disabledNote} sets allowUnauthorizedCerts/ignoreSSLIssues = true, exposing outbound traffic to MITM interception.`,
        remediation: "Re-enable TLS certificate validation and install trusted internal CA certs on the n8n host.",
        nodeKey,
        nodeName,
        fieldPath: "parameters.options.allowUnauthorizedCerts",
        matchedSnippet: "allowUnauthorizedCerts: true",
        introducedInDiff: false
      });
    } else {
      for (const leaf of leaves) {
        const plainHttp = leaf.value.match(
          /\bhttp:\/\/(?!localhost\b|127\.0\.0\.1\b|0\.0\.0\.0\b)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}[^\s"'`]*/i
        );
        if (plainHttp) {
          findings.push({
            id: `FS-SEC-008:${nodeKey}:${leaf.fieldPath}`,
            ruleId: "FS-SEC-008",
            severity: "medium",
            title: "Unencrypted plaintext HTTP endpoint",
            description: `Node "${nodeName}"${disabledNote} sends data over plaintext http:// (${redactSecretsInText(plainHttp[0])}).`,
            remediation: "Upgrade the target endpoint to HTTPS.",
            nodeKey,
            nodeName,
            fieldPath: leaf.fieldPath,
            matchedSnippet: redactSecretsInText(plainHttp[0]),
            introducedInDiff: false
          });
          break;
        }
      }
    }
  }
  return findings;
}
function scanDiffRegressions(diff) {
  const findings = [];
  for (const nodeDiff of diff.nodes) {
    if (nodeDiff.status !== "modified") continue;
    for (const block of nodeDiff.textDiffs) {
      if (block.kind !== "prompt") continue;
      const removedText = block.lines.filter((l) => l.type === "remove").map((l) => l.content).join("\n");
      const keptAndAddedText = block.lines.filter((l) => l.type !== "remove").map((l) => l.content).join("\n");
      const upperRemoved = removedText.toUpperCase();
      const upperAfter = keptAndAddedText.toUpperCase();
      const droppedGuardrails = GUARDRAIL_TOKENS.filter(
        (token) => upperRemoved.includes(token.match) && !upperAfter.includes(token.match)
      ).map((token) => token.label);
      const oldLength = block.lines.filter((l) => l.type !== "add").reduce((acc, l) => acc + l.content.length, 0);
      const newLength = block.lines.filter((l) => l.type !== "remove").reduce((acc, l) => acc + l.content.length, 0);
      const significantShrink = oldLength >= 120 && newLength < oldLength * 0.65 && block.removedLines >= 2;
      if (droppedGuardrails.length > 0 || significantShrink) {
        const detail = droppedGuardrails.length > 0 ? `Removed guardrail constraints (${droppedGuardrails.slice(0, 4).join(", ")})` : `System prompt shrank by ${Math.round((oldLength - newLength) / oldLength * 100)}%`;
        findings.push({
          id: `FS-AI-009:${nodeDiff.key}:${block.fieldPath}`,
          ruleId: "FS-AI-009",
          severity: "high",
          title: "AI prompt guardrail regression detected",
          description: `Node "${nodeDiff.name}" modified ${block.label}: ${detail}. This frequently breaks downstream JSON parsers or leaks unverified claims.`,
          remediation: "Restore explicit output schema and safety boundaries before merging to production.",
          nodeKey: nodeDiff.key,
          nodeName: nodeDiff.name,
          fieldPath: block.fieldPath,
          matchedSnippet: detail,
          introducedInDiff: true
        });
      }
    }
  }
  return findings;
}
var SEVERITY_RANK = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3
};
function auditWorkflow(headWorkflow, diff, baseWorkflow) {
  const headFindings = scanSingleWorkflow(headWorkflow);
  const baseFindingIds = new Set(
    baseWorkflow ? scanSingleWorkflow(baseWorkflow).map((f) => f.id) : []
  );
  for (const finding of headFindings) {
    if (baseWorkflow) {
      finding.introducedInDiff = !baseFindingIds.has(finding.id);
    } else if (diff && finding.nodeKey) {
      const nodeDiff = diff.nodes.find((n) => n.key === finding.nodeKey);
      finding.introducedInDiff = nodeDiff?.status === "added" || nodeDiff?.status === "modified";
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
    if (f.severity === "critical") critical += 1;
    else if (f.severity === "high") high += 1;
    else if (f.severity === "medium") medium += 1;
    else low += 1;
    if (f.introducedInDiff) introducedCount += 1;
  }
  const verdict = critical > 0 || high > 0 ? "blocked" : medium > 0 ? "warning" : "passed";
  return {
    findings: allFindings,
    summary: {
      total: allFindings.length,
      critical,
      high,
      medium,
      low,
      introducedCount,
      verdict
    }
  };
}
function severityMeetsThreshold(severity, threshold) {
  if (threshold === "none") return false;
  return SEVERITY_RANK[severity] <= SEVERITY_RANK[threshold];
}

// src/core/diff.ts
function diffCredentials(baseNode, headNode) {
  const baseCreds = baseNode?.credentials ?? {};
  const headCreds = headNode?.credentials ?? {};
  const allTypes = /* @__PURE__ */ new Set([...Object.keys(baseCreds), ...Object.keys(headCreds)]);
  const changes = [];
  for (const credType of Array.from(allTypes).sort()) {
    const before = baseCreds[credType];
    const after = headCreds[credType];
    if (!before && after) {
      changes.push({ credType, status: "added", after });
    } else if (before && !after) {
      changes.push({ credType, status: "removed", before });
    } else if (before && after && (before.id !== after.id || before.name !== after.name)) {
      changes.push({ credType, status: "modified", before, after });
    }
  }
  return changes;
}
var DIFF_SENSITIVE_HEADER_NAME_REGEX = /"name"\s*:\s*"([^"]*(?:authorization|api[-_]?key|x-api-key|x-auth-token|x-access-token|secret|token|password|passwd|bearer|signature)[^"]*)"/i;
var DIFF_JSON_VALUE_LINE_REGEX = /^(\s*"value"\s*:\s*")((?:\\.|[^"\\])*)("(?:,)?\s*)$/;
function scrubSensitiveHeaderValuesBeforeCollapse(entries) {
  let pendingSensitiveHeader = false;
  return entries.map((entry) => {
    let content = entry.content;
    if (DIFF_SENSITIVE_HEADER_NAME_REGEX.test(content)) {
      pendingSensitiveHeader = true;
    } else if (pendingSensitiveHeader) {
      const m = content.match(DIFF_JSON_VALUE_LINE_REGEX);
      if (m) {
        let decoded = m[2];
        try {
          decoded = JSON.parse(`"${m[2]}"`);
        } catch {
          decoded = m[2];
        }
        if (decoded.trim() && !isPureDynamicSecretRef(decoded)) {
          content = `${m[1]}${redactSecret(decoded)}${m[3]}`;
        }
        if (entry.type !== "remove") {
          pendingSensitiveHeader = false;
        }
      } else if (/[{}]/.test(content)) {
        pendingSensitiveHeader = false;
      }
    }
    return content === entry.content ? entry : { ...entry, content };
  });
}
function buildTextBlockDiff(id, label, fieldPath, kind, language, oldText, newText, collapse = true) {
  if (oldText === newText) return null;
  const computedLines = computeLineDiff(oldText, newText);
  const rawLines = kind === "json" ? scrubSensitiveHeaderValuesBeforeCollapse(computedLines) : computedLines;
  let addedLines = 0;
  let removedLines = 0;
  for (const entry of rawLines) {
    if (entry.type === "add") addedLines += 1;
    else if (entry.type === "remove") removedLines += 1;
  }
  if (addedLines === 0 && removedLines === 0) return null;
  const lines = collapse && rawLines.length > 24 ? collapseDiffContext(rawLines, 3) : rawLines;
  return {
    id,
    label,
    fieldPath,
    kind,
    language,
    addedLines,
    removedLines,
    lines
  };
}
function buildNodeDiff(baseNode, headNode) {
  const activeNode = headNode ?? baseNode;
  const key = getNodeKey(activeNode);
  const id = activeNode.id ?? key;
  const position = headNode?.position ?? baseNode?.position ?? [0, 0];
  if (!baseNode && headNode) {
    const textDiffs2 = [];
    const extracted = extractSemanticTextFields(headNode);
    const extractedPaths2 = new Set(extracted.map((f) => f.fieldPath));
    for (const field of extracted) {
      const block = buildTextBlockDiff(
        `${key}:${field.key}`,
        field.label,
        field.fieldPath,
        field.kind,
        field.language,
        "",
        field.value,
        false
      );
      if (block) textDiffs2.push(block);
    }
    const remainingParams = omitExtractedFieldsFromParams(headNode.parameters, extractedPaths2);
    if (Object.keys(remainingParams).length > 0) {
      const block = buildTextBlockDiff(
        `${key}:params`,
        "Parameters JSON",
        "parameters",
        "json",
        "json",
        "",
        stableStringify(remainingParams),
        false
      );
      if (block) textDiffs2.push(block);
    }
    const credentialChanges2 = diffCredentials(void 0, headNode);
    const categories2 = [];
    if (extracted.some((f) => f.kind === "prompt")) categories2.push("prompt");
    if (extracted.some((f) => f.kind === "code")) categories2.push("code");
    if (Object.keys(remainingParams).length > 0) categories2.push("params");
    if (credentialChanges2.length > 0) categories2.push("credentials");
    return {
      key,
      id,
      name: headNode.name,
      type: headNode.type,
      status: "added",
      categories: categories2,
      headNode,
      position,
      textDiffs: textDiffs2,
      credentialChanges: credentialChanges2,
      summary: `Added ${shortNodeType(headNode.type)} node`
    };
  }
  if (baseNode && !headNode) {
    const textDiffs2 = [];
    const extracted = extractSemanticTextFields(baseNode);
    const extractedPaths2 = new Set(extracted.map((f) => f.fieldPath));
    for (const field of extracted) {
      const block = buildTextBlockDiff(
        `${key}:${field.key}`,
        field.label,
        field.fieldPath,
        field.kind,
        field.language,
        field.value,
        "",
        false
      );
      if (block) textDiffs2.push(block);
    }
    const remainingParams = omitExtractedFieldsFromParams(baseNode.parameters, extractedPaths2);
    if (Object.keys(remainingParams).length > 0) {
      const block = buildTextBlockDiff(
        `${key}:params`,
        "Parameters JSON",
        "parameters",
        "json",
        "json",
        stableStringify(remainingParams),
        "",
        false
      );
      if (block) textDiffs2.push(block);
    }
    const credentialChanges2 = diffCredentials(baseNode, void 0);
    return {
      key,
      id,
      name: baseNode.name,
      type: baseNode.type,
      status: "removed",
      categories: [],
      baseNode,
      position,
      textDiffs: textDiffs2,
      credentialChanges: credentialChanges2,
      summary: `Removed ${shortNodeType(baseNode.type)} node`
    };
  }
  const b = baseNode;
  const h = headNode;
  const baseBody = stableStringify(stripNodeNoise(b), 0);
  const headBody = stableStringify(stripNodeNoise(h), 0);
  const bx = b.position?.[0] ?? 0;
  const by = b.position?.[1] ?? 0;
  const hx = h.position?.[0] ?? 0;
  const hy = h.position?.[1] ?? 0;
  const moved = bx !== hx || by !== hy;
  const positionDelta = moved ? { dx: Math.round(hx - bx), dy: Math.round(hy - by) } : void 0;
  if (baseBody === headBody) {
    const status = moved ? "moved_only" : "unchanged";
    return {
      key,
      id,
      name: h.name,
      type: h.type,
      status,
      categories: [],
      baseNode: b,
      headNode: h,
      position,
      positionDelta,
      textDiffs: [],
      credentialChanges: [],
      summary: moved ? `Moved (${positionDelta.dx >= 0 ? "+" : ""}${positionDelta.dx}, ${positionDelta.dy >= 0 ? "+" : ""}${positionDelta.dy}px)` : "No changes"
    };
  }
  const categories = /* @__PURE__ */ new Set();
  const textDiffs = [];
  if (b.name !== h.name) {
    categories.add("renamed");
  }
  const baseFields = extractSemanticTextFields(b);
  const headFields = extractSemanticTextFields(h);
  const baseFieldMap = new Map(baseFields.map((f) => [f.key, f]));
  const headFieldMap = new Map(headFields.map((f) => [f.key, f]));
  const allFieldKeys = /* @__PURE__ */ new Set([...baseFieldMap.keys(), ...headFieldMap.keys()]);
  const extractedPaths = /* @__PURE__ */ new Set();
  for (const fieldKey of Array.from(allFieldKeys).sort()) {
    const bf = baseFieldMap.get(fieldKey);
    const hf = headFieldMap.get(fieldKey);
    const ref = hf ?? bf;
    extractedPaths.add(ref.fieldPath);
    const oldVal = bf?.value ?? "";
    const newVal = hf?.value ?? "";
    const block = buildTextBlockDiff(
      `${key}:${fieldKey}`,
      ref.label,
      ref.fieldPath,
      ref.kind,
      ref.language,
      oldVal,
      newVal,
      true
    );
    if (block) {
      textDiffs.push(block);
      categories.add(ref.kind);
    }
  }
  const baseRestParams = omitExtractedFieldsFromParams(b.parameters, extractedPaths);
  const headRestParams = omitExtractedFieldsFromParams(h.parameters, extractedPaths);
  const baseRestStr = stableStringify(baseRestParams);
  const headRestStr = stableStringify(headRestParams);
  if (baseRestStr !== headRestStr) {
    const block = buildTextBlockDiff(
      `${key}:params`,
      "Parameters JSON",
      "parameters",
      "json",
      "json",
      baseRestStr,
      headRestStr,
      true
    );
    if (block) {
      textDiffs.push(block);
      categories.add("params");
    }
  }
  const credentialChanges = diffCredentials(b, h);
  if (credentialChanges.length > 0) {
    categories.add("credentials");
  }
  const configKeys = [
    "type",
    "typeVersion",
    "disabled",
    "retryOnFail",
    "maxTries",
    "continueOnFail",
    "onError",
    "notes"
  ];
  const baseConfig = {};
  const headConfig = {};
  let configChanged = false;
  for (const ck of configKeys) {
    const bv = b[ck];
    const hv = h[ck];
    if (stableStringify(bv ?? null, 0) !== stableStringify(hv ?? null, 0)) {
      configChanged = true;
      baseConfig[ck] = bv ?? null;
      headConfig[ck] = hv ?? null;
    }
  }
  if (configChanged) {
    categories.add("config");
    const block = buildTextBlockDiff(
      `${key}:config`,
      "Node Execution Config",
      "config",
      "json",
      "json",
      stableStringify(baseConfig),
      stableStringify(headConfig),
      false
    );
    if (block) textDiffs.push(block);
  }
  const catList = Array.from(categories);
  const summaryParts = [];
  if (categories.has("prompt")) summaryParts.push("Prompt");
  if (categories.has("code")) summaryParts.push("Code");
  if (categories.has("params")) summaryParts.push("Params");
  if (categories.has("credentials")) summaryParts.push("Credentials");
  if (categories.has("config")) summaryParts.push("Config");
  if (categories.has("renamed")) summaryParts.push(`Renamed from "${b.name}"`);
  return {
    key,
    id,
    name: h.name,
    previousName: b.name !== h.name ? b.name : void 0,
    type: h.type,
    status: "modified",
    categories: catList,
    baseNode: b,
    headNode: h,
    position,
    positionDelta,
    textDiffs,
    credentialChanges,
    summary: summaryParts.length > 0 ? `${summaryParts.join(" + ")} updated` : "Node updated"
  };
}
function extractEdges(workflow) {
  const nameToKey = /* @__PURE__ */ new Map();
  for (const node of workflow.nodes) {
    nameToKey.set(node.name, getNodeKey(node));
  }
  const edges = /* @__PURE__ */ new Map();
  const connections = workflow.connections ?? {};
  for (const [sourceName, byType] of Object.entries(connections)) {
    if (!byType || typeof byType !== "object") continue;
    const sourceKey = nameToKey.get(sourceName) ?? `name::${sourceName}`;
    for (const [connectionType, outputs] of Object.entries(byType)) {
      if (!Array.isArray(outputs)) continue;
      outputs.forEach((branch, sourceIndex) => {
        if (!Array.isArray(branch)) return;
        branch.forEach((endpoint) => {
          if (!endpoint || typeof endpoint.node !== "string") return;
          const targetName = endpoint.node;
          const targetKey = nameToKey.get(targetName) ?? `name::${targetName}`;
          const targetIndex = typeof endpoint.index === "number" ? endpoint.index : 0;
          const edgeId = `${sourceKey}::${connectionType}::${sourceIndex}->${targetKey}::${endpoint.type ?? connectionType}::${targetIndex}`;
          edges.set(edgeId, {
            id: edgeId,
            sourceKey,
            sourceName,
            targetKey,
            targetName,
            connectionType,
            sourceIndex,
            targetIndex
          });
        });
      });
    }
  }
  return edges;
}
function diffWorkflowSettings(base, head) {
  const diffs = [];
  if (Boolean(base.active) !== Boolean(head.active)) {
    diffs.push({
      field: "active",
      before: Boolean(base.active),
      after: Boolean(head.active)
    });
  }
  const baseSettings = canonicalizeValue(base.settings ?? {}) ?? {};
  const headSettings = canonicalizeValue(head.settings ?? {}) ?? {};
  const allKeys = /* @__PURE__ */ new Set([...Object.keys(baseSettings), ...Object.keys(headSettings)]);
  for (const field of Array.from(allKeys).sort()) {
    const bv = baseSettings[field];
    const hv = headSettings[field];
    if (stableStringify(bv ?? null, 0) !== stableStringify(hv ?? null, 0)) {
      diffs.push({
        field: `settings.${field}`,
        before: bv ?? null,
        after: hv ?? null
      });
    }
  }
  return diffs;
}
function shortNodeType(type) {
  const clean = type.replace(/^@n8n\/n8n-nodes-langchain\./, "ai.").replace(/^n8n-nodes-base\./, "");
  return clean;
}
function diffWorkflows(base, head) {
  const baseMap = /* @__PURE__ */ new Map();
  const headMap = /* @__PURE__ */ new Map();
  for (const node of base.nodes) {
    baseMap.set(getNodeKey(node), node);
  }
  for (const node of head.nodes) {
    headMap.set(getNodeKey(node), node);
  }
  const orderedKeys = [];
  const seen = /* @__PURE__ */ new Set();
  for (const node of head.nodes) {
    const k = getNodeKey(node);
    if (!seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }
  for (const node of base.nodes) {
    const k = getNodeKey(node);
    if (!seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }
  const nodes = orderedKeys.map(
    (k) => buildNodeDiff(baseMap.get(k), headMap.get(k))
  );
  const baseEdges = extractEdges(base);
  const headEdges = extractEdges(head);
  const allEdgeIds = /* @__PURE__ */ new Set([...baseEdges.keys(), ...headEdges.keys()]);
  const edges = [];
  for (const edgeId of Array.from(allEdgeIds).sort()) {
    const be = baseEdges.get(edgeId);
    const he = headEdges.get(edgeId);
    if (!be && he) {
      edges.push({ ...he, status: "added" });
    } else if (be && !he) {
      edges.push({ ...be, status: "removed" });
    } else if (be && he) {
      edges.push({ ...he, status: "unchanged" });
    }
  }
  const settingDiffs = diffWorkflowSettings(base, head);
  let addedNodes = 0;
  let removedNodes = 0;
  let modifiedNodes = 0;
  let movedOnlyNodes = 0;
  let unchangedNodes = 0;
  let semanticChangedLines = settingDiffs.length;
  for (const n of nodes) {
    if (n.status === "added") addedNodes += 1;
    else if (n.status === "removed") removedNodes += 1;
    else if (n.status === "modified") modifiedNodes += 1;
    else if (n.status === "moved_only") movedOnlyNodes += 1;
    else unchangedNodes += 1;
    for (const block of n.textDiffs) {
      semanticChangedLines += block.addedLines + block.removedLines;
    }
    semanticChangedLines += n.credentialChanges.length;
  }
  let addedEdges = 0;
  let removedEdges = 0;
  for (const e of edges) {
    if (e.status === "added") addedEdges += 1;
    else if (e.status === "removed") removedEdges += 1;
  }
  semanticChangedLines += addedEdges + removedEdges;
  const rawDiff = computeLineDiff(
    JSON.stringify(base, null, 2),
    JSON.stringify(head, null, 2)
  );
  let rawJsonChangedLines = 0;
  for (const line of rawDiff) {
    if (line.type === "add" || line.type === "remove") {
      rawJsonChangedLines += 1;
    }
  }
  const noiseReductionPercent = rawJsonChangedLines > 0 ? Math.max(
    0,
    Math.min(
      99,
      Math.round(
        (rawJsonChangedLines - Math.min(rawJsonChangedLines, semanticChangedLines)) / rawJsonChangedLines * 100
      )
    )
  ) : 0;
  return {
    workflowName: head.name ?? base.name ?? "Untitled Workflow",
    baseName: base.name ?? "Base Workflow",
    headName: head.name ?? "Head Workflow",
    nodes,
    edges,
    settingDiffs,
    summary: {
      totalNodes: nodes.length,
      addedNodes,
      removedNodes,
      modifiedNodes,
      movedOnlyNodes,
      unchangedNodes,
      addedEdges,
      removedEdges,
      settingChanges: settingDiffs.length,
      rawJsonChangedLines,
      semanticChangedLines,
      noiseReductionPercent
    }
  };
}

// src/core/markdown.ts
var SEVERITY_BADGE = {
  critical: "CRITICAL",
  high: "HIGH",
  medium: "MEDIUM",
  low: "LOW"
};
var SENSITIVE_HEADER_NAME_LINE_REGEX = /"name"\s*:\s*"(?:authorization|x-api-key|api-key|x-auth-token|x-secret|x-access-token|x-webhook-secret)"/i;
var JSON_VALUE_LINE_REGEX = /^(\s*"value"\s*:\s*")((?:\\.|[^"\\])*)(".*)$/;
var PEM_START_LINE_REGEX = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/;
var PEM_END_LINE_REGEX = /-----END [A-Z ]*PRIVATE KEY-----/;
function escapeHtml(input) {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function escapeMarkdownTableCell(input) {
  const scrubbed = redactSecretsInText(input);
  return scrubbed.replace(/[\r\n]+/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|").replace(/`/g, "\\`");
}
function formatMarkdownInlineCode(input) {
  const cleaned = redactSecretsInText(input).replace(/[\r\n]+/g, " ");
  const matches = cleaned.match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const delim = "`".repeat(maxRun + 1);
  const pad = cleaned.startsWith("`") || cleaned.endsWith("`") || cleaned.startsWith(" ") || cleaned.endsWith(" ") ? " " : "";
  return `${delim}${pad}${cleaned}${pad}${delim}`;
}
function escapeHeadingText(input) {
  return redactSecretsInText(input).replace(/[\r\n]+/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/`/g, "\\`");
}
function formatFencedCodeBlock(body, language = "") {
  const matches = body.match(/`{3,}/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = "`".repeat(Math.max(3, maxRun + 1));
  return `${fence}${language}
${body}
${fence}`;
}
function sanitizeDiffLines(entries) {
  let pendingSensitiveHeader = false;
  let insidePemBlock = false;
  const out = [];
  for (const entry of entries) {
    const sign = entry.type === "add" ? "+" : entry.type === "remove" ? "-" : " ";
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
          decodedVal = JSON.parse(`"${rawJsonInner}"`);
        } catch {
          decodedVal = rawJsonInner;
        }
        if (decodedVal.trim() && !isPureDynamicSecretRef(decodedVal)) {
          content = `${valMatch[1]}${redactSecret(decodedVal)}${valMatch[3]}`;
        }
        if (entry.type !== "remove") {
          pendingSensitiveHeader = false;
        }
      } else if (/[{}]/.test(content)) {
        pendingSensitiveHeader = false;
      }
    }
    const scrubbed = redactSecretsInText(content).replace(/[\r\n]+/g, " ");
    out.push(`${sign} ${scrubbed}`);
  }
  return out;
}
function formatMarkdownReport(diff, audit, options) {
  const lines = [];
  const maxLines = options?.maxDiffLinesPerBlock ?? 60;
  if (options?.includeMarker !== false) {
    lines.push("<!-- flowstage-diff-report -->");
  }
  const gateIcon = audit.summary.verdict === "blocked" ? "BLOCKED" : audit.summary.verdict === "warning" ? "REVIEW" : "PASSED";
  const titleSuffix = options?.filePath ? ` (${formatMarkdownInlineCode(options.filePath)})` : "";
  lines.push(`## FlowStage Semantic Diff: ${escapeHeadingText(diff.workflowName)}${titleSuffix}`);
  lines.push("");
  lines.push(
    `**Security Gate:** \`${gateIcon}\` \u2014 **${audit.summary.critical} Critical**, **${audit.summary.high} High**, **${audit.summary.medium} Medium** | **Noise Stripped:** \`${diff.summary.movedOnlyNodes}\` moved-only nodes hidden (\`${diff.summary.noiseReductionPercent}%\` JSON churn removed)`
  );
  lines.push("");
  lines.push("| Metric | Count |");
  lines.push("| :--- | ---: |");
  lines.push(`| Nodes Added | +${diff.summary.addedNodes} |`);
  lines.push(`| Nodes Modified | ~${diff.summary.modifiedNodes} |`);
  lines.push(`| Nodes Removed | -${diff.summary.removedNodes} |`);
  lines.push(`| Position-Only Noise Filtered | ${diff.summary.movedOnlyNodes} |`);
  lines.push(`| Connections Changed | +${diff.summary.addedEdges} / -${diff.summary.removedEdges} |`);
  lines.push(`| Workflow Settings Changed | ${diff.summary.settingChanges} |`);
  lines.push("");
  if (audit.findings.length > 0) {
    lines.push("### Security & Production Redlines");
    lines.push("");
    lines.push("| Severity | Rule | Node / Scope | Issue |");
    lines.push("| :--- | :--- | :--- | :--- |");
    for (const f of audit.findings) {
      const scope = f.nodeName ? escapeMarkdownTableCell(f.nodeName) : "workflow";
      const tag = f.introducedInDiff ? " *(new in PR)*" : "";
      const safeTitle = escapeMarkdownTableCell(f.title);
      const snippet = f.matchedSnippet ? ` \u2014 ${escapeMarkdownTableCell(f.matchedSnippet)}` : "";
      lines.push(
        `| **${SEVERITY_BADGE[f.severity]}** | \`${f.ruleId}\` | ${scope} | ${safeTitle}${snippet}${tag} |`
      );
    }
    lines.push("");
  } else {
    lines.push("### Security & Production Redlines");
    lines.push("");
    lines.push("All 10 production security & reliability rules passed.");
    lines.push("");
  }
  const meaningfulNodes = diff.nodes.filter(
    (n) => n.status === "added" || n.status === "removed" || n.status === "modified"
  );
  if (meaningfulNodes.length > 0) {
    lines.push("### Semantic Node Changes");
    lines.push("");
    for (const node of meaningfulNodes) {
      const prefix = node.status === "added" ? "+" : node.status === "removed" ? "-" : "~";
      const safeName = escapeHtml(redactSecretsInText(node.name).replace(/[\r\n]+/g, " "));
      const safeType = escapeHtml(shortNodeType(node.type).replace(/[\r\n]+/g, " "));
      const safeSummary = escapeHtml(redactSecretsInText(node.summary).replace(/[\r\n]+/g, " "));
      lines.push(
        `<details><summary><code>${prefix}</code> <strong>${safeName}</strong> (<code>${safeType}</code>) \u2014 ${safeSummary}</summary>`
      );
      lines.push("");
      if (node.credentialChanges.length > 0) {
        lines.push("**Credentials:**");
        for (const c of node.credentialChanges) {
          const beforeStr = c.before ? `${c.before.name} (${c.before.id ?? "no-id"})` : "none";
          const afterStr = c.after ? `${c.after.name} (${c.after.id ?? "no-id"})` : "none";
          lines.push(
            `- ${formatMarkdownInlineCode(c.credType)}: ${formatMarkdownInlineCode(beforeStr)} -> ${formatMarkdownInlineCode(afterStr)}`
          );
        }
        lines.push("");
      }
      for (const block of node.textDiffs) {
        lines.push(`**${escapeHeadingText(block.label)}** (\`+${block.addedLines} / -${block.removedLines}\`)`);
        lines.push("");
        const slice = block.lines.slice(0, maxLines);
        const sanitized = sanitizeDiffLines(slice);
        if (block.lines.length > maxLines) {
          sanitized.push(`  ... (${block.lines.length - maxLines} more lines truncated)`);
        }
        lines.push(formatFencedCodeBlock(sanitized.join("\n"), "diff"));
        lines.push("");
      }
      lines.push("</details>");
      lines.push("");
    }
  } else {
    lines.push("### Semantic Node Changes");
    lines.push("");
    lines.push("No semantic node changes detected (layout/metadata noise only).");
    lines.push("");
  }
  if (diff.settingDiffs.length > 0) {
    lines.push("### Workflow Settings Diff");
    lines.push("");
    for (const s of diff.settingDiffs) {
      const beforeVal = redactSecretsInText(JSON.stringify(s.before));
      const afterVal = redactSecretsInText(JSON.stringify(s.after));
      lines.push(
        `- ${formatMarkdownInlineCode(s.field)}: ${formatMarkdownInlineCode(beforeVal)} -> ${formatMarkdownInlineCode(afterVal)}`
      );
    }
    lines.push("");
  }
  lines.push("---");
  lines.push(
    "*Generated by [FlowStage](https://sunxiuguo.github.io/flowstage/) \u2014 Open-Source Semantic Diff & GitOps for Self-Hosted n8n*"
  );
  return lines.join("\n");
}

// src/cli/github-action-lib.ts
var FLOWSTAGE_COMMENT_MARKER = "<!-- flowstage-diff-report -->";
var WORKING_TREE_SENTINEL = "WORKING_TREE";
function getInput(name, fallback = "", env = process.env) {
  const altKey = `INPUT_${name.toUpperCase()}`;
  const key = `INPUT_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  const raw = env[altKey] ?? env[key];
  if (raw !== void 0 && raw.trim().length > 0) {
    return raw.trim();
  }
  return fallback.trim();
}
function neutralizeWorkflowCommands(text) {
  return text.replace(/(^|\r?\n)([ \t]*)::/g, "$1$2[escaped-cmd]::");
}
function setOutput(name, value, env = process.env) {
  const outFile = env.GITHUB_OUTPUT;
  if (!outFile) return;
  if (value.includes("\n")) {
    const delim = `FLOWSTAGE_EOF_${Date.now()}`;
    appendFileSync(outFile, `${name}<<${delim}
${value}
${delim}
`);
  } else {
    appendFileSync(outFile, `${name}=${value}
`);
  }
}
function runGitRaw(args, cwd) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024
  });
}
function verifyGitCommitRef(ref, cwd) {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith("-") || /[\0\r\n]/.test(trimmed)) {
    return false;
  }
  try {
    runGitRaw(["rev-parse", "--verify", "--quiet", `${trimmed}^{commit}`], cwd);
    return true;
  } catch {
    return false;
  }
}
function readEventPayload(eventPath) {
  if (!eventPath || !existsSync(eventPath)) return null;
  try {
    return JSON.parse(readFileSync(eventPath, "utf8"));
  } catch {
    return null;
  }
}
function resolveBaseRef(options) {
  const env = options.env ?? process.env;
  const cwd = options.cwd;
  const explicit = (options.explicitBaseRef ?? "").trim();
  if (explicit.length > 0) {
    if (!verifyGitCommitRef(explicit, cwd)) {
      throw new Error(
        `Configured base-ref "${explicit}" is invalid or unavailable in git history. Ensure actions/checkout uses fetch-depth: 0.`
      );
    }
    return explicit;
  }
  const eventPayload = options.eventPayload !== void 0 ? options.eventPayload : readEventPayload(env.GITHUB_EVENT_PATH);
  const candidates = [];
  const prBaseSha = eventPayload?.pull_request?.base?.sha?.trim();
  if (prBaseSha) candidates.push(prBaseSha);
  const ghBaseRef = env.GITHUB_BASE_REF?.trim();
  if (ghBaseRef) candidates.push(`origin/${ghBaseRef}`);
  candidates.push("HEAD~1");
  const uniqueCandidates = Array.from(new Set(candidates));
  for (const candidate of uniqueCandidates) {
    if (verifyGitCommitRef(candidate, cwd)) {
      return candidate;
    }
  }
  throw new Error(
    `Unable to resolve a valid base-ref for FlowStage diff (tried: ${uniqueCandidates.join(", ")}). Ensure actions/checkout uses fetch-depth: 0 or pass base-ref explicitly.`
  );
}
function resolveHeadRef(rawHeadRef, cwd) {
  const trimmed = rawHeadRef.trim() || "HEAD";
  if (trimmed === WORKING_TREE_SENTINEL) {
    return WORKING_TREE_SENTINEL;
  }
  if (!verifyGitCommitRef(trimmed, cwd)) {
    throw new Error(
      `Configured head-ref "${trimmed}" is invalid or unavailable in git history.`
    );
  }
  return trimmed;
}
function parseNullSeparatedJsonPaths(rawOutput) {
  return rawOutput.split("\0").filter((entry) => entry.length > 0 && entry.endsWith(".json"));
}
function listChangedJsonFiles(baseRef, headRef, workflowDir = "", cwd) {
  if (!baseRef || baseRef.startsWith("-")) {
    throw new Error(`Invalid baseRef "${baseRef}".`);
  }
  const cleanDir = workflowDir.trim();
  if (cleanDir.startsWith("-")) {
    throw new Error(`Invalid workflow-dir "${cleanDir}".`);
  }
  if (headRef === WORKING_TREE_SENTINEL) {
    const args = ["diff", "--name-only", "-z", "--diff-filter=ACMRT", baseRef];
    if (cleanDir) args.push("--", cleanDir);
    return parseNullSeparatedJsonPaths(runGitRaw(args, cwd));
  }
  const threeDotArgs = [
    "diff",
    "--name-only",
    "-z",
    "--diff-filter=ACMRT",
    `${baseRef}...${headRef}`
  ];
  if (cleanDir) threeDotArgs.push("--", cleanDir);
  try {
    return parseNullSeparatedJsonPaths(runGitRaw(threeDotArgs, cwd));
  } catch {
    const twoDotArgs = [
      "diff",
      "--name-only",
      "-z",
      "--diff-filter=ACMRT",
      `${baseRef}..${headRef}`
    ];
    if (cleanDir) twoDotArgs.push("--", cleanDir);
    return parseNullSeparatedJsonPaths(runGitRaw(twoDotArgs, cwd));
  }
}
function tryReadGitFile(ref, filePath, cwd) {
  try {
    const raw = runGitRaw(["show", `${ref}:${filePath}`], cwd);
    const parsed = JSON.parse(raw);
    return isWorkflowObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function tryReadLocalFile(filePath, cwd) {
  try {
    const fullPath = cwd ? resolve(cwd, filePath) : filePath;
    if (!existsSync(fullPath)) return null;
    const raw = readFileSync(fullPath, "utf8");
    const parsed = JSON.parse(raw);
    return isWorkflowObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
async function upsertPrComment(token, repo, prNumber, body, options) {
  const fetchFn = options?.fetchImpl ?? fetch;
  const maxPages = options?.maxPages ?? 50;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "flowstage-action"
  };
  const allowedAuthors = new Set(
    (options?.allowedAuthors ?? ["github-actions[bot]"]).map((a) => a.toLowerCase())
  );
  if (!options?.allowedAuthors) {
    try {
      const userRes = await fetchFn("https://api.github.com/user", { headers });
      if (userRes.ok) {
        const userJson = await userRes.json();
        if (typeof userJson.login === "string" && userJson.login.trim().length > 0) {
          allowedAuthors.add(userJson.login.trim().toLowerCase());
        }
      }
    } catch {
    }
  }
  let existingId;
  for (let page = 1; page <= maxPages; page += 1) {
    const listUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`;
    const listRes = await fetchFn(listUrl, { headers });
    if (!listRes.ok) {
      throw new Error(`Failed to list PR comments (page ${page}, status ${listRes.status})`);
    }
    const comments = await listRes.json();
    const match = comments.find((c) => {
      const login = c.user?.login?.toLowerCase();
      return typeof c.body === "string" && c.body.includes(FLOWSTAGE_COMMENT_MARKER) && typeof login === "string" && allowedAuthors.has(login);
    });
    if (match) {
      existingId = match.id;
      break;
    }
    if (comments.length < 100) {
      break;
    }
  }
  if (existingId !== void 0) {
    const patchUrl = `https://api.github.com/repos/${repo}/issues/comments/${existingId}`;
    const patchRes = await fetchFn(patchUrl, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ body })
    });
    if (!patchRes.ok) {
      throw new Error(`Failed to update PR comment (${patchRes.status})`);
    }
    return { action: "updated", commentId: existingId };
  }
  const createUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/comments`;
  const createRes = await fetchFn(createUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ body })
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create PR comment (${createRes.status})`);
  }
  const created = await createRes.json().catch(() => ({}));
  return { action: "created", commentId: created.id };
}
async function runGithubAction(options) {
  const env = options?.env ?? process.env;
  const cwd = options?.cwd;
  const writeStdout = options?.writeStdout ?? ((t) => process.stdout.write(t));
  const writeStderr = options?.writeStderr ?? ((t) => process.stderr.write(t));
  const eventPayload = readEventPayload(env.GITHUB_EVENT_PATH);
  const explicitBaseRef = getInput("base-ref", "", env);
  const baseRef = resolveBaseRef({ explicitBaseRef, env, cwd, eventPayload });
  const headRef = resolveHeadRef(getInput("head-ref", "HEAD", env), cwd);
  const workflowDir = getInput("workflow-dir", "", env);
  const failOnRaw = getInput("fail-on-severity", "critical", env).toLowerCase();
  const failOn = failOnRaw === "critical" || failOnRaw === "high" || failOnRaw === "medium" || failOnRaw === "low" || failOnRaw === "none" ? failOnRaw : "critical";
  const commentPr = getInput("comment-pr", "true", env).toLowerCase() === "true";
  const githubToken = getInput("github-token", env.GITHUB_TOKEN ?? "", env);
  const changedFiles = listChangedJsonFiles(baseRef, headRef, workflowDir, cwd);
  const reports = [];
  let totalCritical = 0;
  let totalHigh = 0;
  let totalFindings = 0;
  let shouldBlock = false;
  let processedCount = 0;
  const emptyWf = { name: "New Workflow", nodes: [], connections: {} };
  for (const file of changedFiles) {
    const baseWf = tryReadGitFile(baseRef, file, cwd);
    const headWf = headRef === WORKING_TREE_SENTINEL ? tryReadLocalFile(file, cwd) : tryReadGitFile(headRef, file, cwd);
    if (!baseWf && !headWf) continue;
    processedCount += 1;
    const diff = diffWorkflows(baseWf ?? emptyWf, headWf ?? emptyWf);
    const audit = auditWorkflow(headWf ?? emptyWf, diff, baseWf ?? void 0);
    totalCritical += audit.summary.critical;
    totalHigh += audit.summary.high;
    totalFindings += audit.summary.total;
    if (audit.findings.some((f) => severityMeetsThreshold(f.severity, failOn))) {
      shouldBlock = true;
    }
    reports.push(
      formatMarkdownReport(diff, audit, {
        filePath: file,
        includeMarker: false
      })
    );
  }
  const finalMarkdown = processedCount === 0 ? `${FLOWSTAGE_COMMENT_MARKER}
## FlowStage: No n8n workflow JSON changes detected.` : `${FLOWSTAGE_COMMENT_MARKER}
${reports.join("\n\n")}`;
  setOutput("workflows_checked", String(processedCount), env);
  setOutput("critical_count", String(totalCritical), env);
  setOutput("high_count", String(totalHigh), env);
  setOutput("total_findings", String(totalFindings), env);
  setOutput("blocked", String(shouldBlock), env);
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, `${finalMarkdown}
`);
  }
  writeStdout(
    `FlowStage completed: workflows_checked=${processedCount} critical=${totalCritical} high=${totalHigh} total_findings=${totalFindings} blocked=${shouldBlock}
`
  );
  if (commentPr && githubToken && eventPayload?.pull_request?.number && env.GITHUB_REPOSITORY) {
    try {
      await upsertPrComment(
        githubToken,
        env.GITHUB_REPOSITORY,
        eventPayload.pull_request.number,
        finalMarkdown,
        { fetchImpl: options?.fetchImpl }
      );
    } catch (err) {
      const msg = neutralizeWorkflowCommands(err instanceof Error ? err.message : String(err));
      writeStderr(`flowstage-action warning: PR comment skipped (${msg})
`);
    }
  }
  if (shouldBlock) {
    writeStderr(
      `FlowStage Security Gate blocked merge: findings met or exceeded "${failOn}" severity threshold.
`
    );
  }
  return {
    baseRef,
    headRef,
    changedFiles,
    processedCount,
    totalCritical,
    totalHigh,
    totalFindings,
    shouldBlock,
    finalMarkdown
  };
}

// src/cli/github-action.ts
runGithubAction().then((result) => {
  if (result.shouldBlock) {
    process.exitCode = 1;
  }
}).catch((err) => {
  const msg = neutralizeWorkflowCommands(err instanceof Error ? err.message : String(err));
  process.stderr.write(`flowstage-action error: ${msg}
`);
  process.exitCode = 1;
});
