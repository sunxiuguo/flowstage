import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_N8N_EXAMPLE_URL,
  applyPromotionPlan,
  auditWorkflow,
  computeLineDiff,
  createDefaultPromotionPlan,
  diffWorkflows,
  extractPromotionSurface,
  formatMarkdownReport,
  generateDeployScripts,
  isPureDynamicSecretRef,
  parseWorkflowJson,
  redactSecret,
  redactSecretsInText,
  severityMeetsThreshold,
  shellQuote,
  stripWorkflowNoise,
  toWritableN8nWorkflowPayload,
} from '../index';
import type { N8nWorkflow } from '../types';
import {
  aiLeadQualifierSample,
  shopifyErpSyncSample,
  slackRagSupportSample,
} from '../../samples';

describe('FlowStage Core Normalization & Parsing', () => {
  it('parses valid workflow JSON and rejects malformed payloads', () => {
    const parsed = parseWorkflowJson(JSON.stringify(aiLeadQualifierSample.base));
    expect(parsed.nodes.length).toBe(16);
    expect(() => parseWorkflowJson('{broken json')).toThrow(/parse failed/i);
    expect(() => parseWorkflowJson('{"foo":"bar"}')).toThrow(/missing a valid "nodes" array/i);
  });

  it('strips noisy workflow and position metadata cleanly', () => {
    const a: N8nWorkflow = {
      name: 'Demo',
      versionId: 'v1',
      updatedAt: '2026-01-01',
      meta: { instanceId: 'a' },
      pinData: { N1: [] },
      nodes: [
        {
          id: '1',
          name: 'Start',
          type: 'n8n-nodes-base.webhook',
          position: [10, 20],
          parameters: { b: 2, a: 1 },
        },
      ],
      connections: {},
    };
    const b: N8nWorkflow = {
      name: 'Demo',
      versionId: 'v999',
      updatedAt: '2026-12-31',
      meta: { instanceId: 'b' },
      nodes: [
        {
          id: '1',
          name: 'Start',
          type: 'n8n-nodes-base.webhook',
          position: [999, 888],
          parameters: { a: 1, b: 2 },
        },
      ],
      connections: {},
    };

    expect(JSON.stringify(stripWorkflowNoise(a))).toBe(JSON.stringify(stripWorkflowNoise(b)));
    const diff = diffWorkflows(a, b);
    expect(diff.summary.modifiedNodes).toBe(0);
    expect(diff.summary.movedOnlyNodes).toBe(1);
    expect(diff.nodes[0].status).toBe('moved_only');
    expect(diff.nodes[0].positionDelta).toEqual({ dx: 989, dy: 868 });
  });
});

describe('Semantic Graph Diff & Line-Level Prompt/Code Diff', () => {
  it('classifies Sample 1 nodes accurately and strips 12 moved-only nodes', () => {
    const diff = diffWorkflows(aiLeadQualifierSample.base, aiLeadQualifierSample.head);
    expect(diff.summary.movedOnlyNodes).toBe(12);
    expect(diff.summary.addedNodes).toBe(1);
    expect(diff.summary.removedNodes).toBe(1);
    expect(diff.summary.modifiedNodes).toBe(2);
    expect(diff.summary.addedEdges).toBe(1);
    expect(diff.summary.removedEdges).toBe(1);

    const aiScorer = diff.nodes.find((n) => n.id === 'n-ai-scorer');
    expect(aiScorer?.status).toBe('modified');
    expect(aiScorer?.categories).toContain('prompt');
    const promptBlock = aiScorer?.textDiffs.find((b) => b.kind === 'prompt');
    expect(promptBlock).toBeDefined();
    expect(promptBlock!.removedLines).toBeGreaterThanOrEqual(4);
    expect(promptBlock!.addedLines).toBeGreaterThanOrEqual(2);
  });

  it('detects JS code diffs and edge additions in Sample 2', () => {
    const diff = diffWorkflows(shopifyErpSyncSample.base, shopifyErpSyncSample.head);
    const transform = diff.nodes.find((n) => n.id === 'shop-transform');
    expect(transform?.status).toBe('modified');
    expect(transform?.categories).toContain('code');
    const codeDiff = transform?.textDiffs.find((b) => b.kind === 'code');
    expect(codeDiff?.language).toBe('javascript');
    expect(codeDiff?.lines.some((l) => l.type === 'add' && l.content.includes('fxRate'))).toBe(true);
    expect(diff.settingDiffs.some((s) => s.field === 'settings.errorWorkflow')).toBe(true);
  });

  it('detects edge rewiring and credential mismatches in Sample 3', () => {
    const diff = diffWorkflows(slackRagSupportSample.base, slackRagSupportSample.head);
    expect(diff.summary.addedNodes).toBe(1);
    expect(diff.summary.addedEdges).toBe(2);
    expect(diff.summary.removedEdges).toBe(1);

    const pinecone = diff.nodes.find((n) => n.id === 'rag-pinecone');
    expect(pinecone?.categories).toContain('credentials');
    expect(pinecone?.credentialChanges[0].before?.id).toBe('cred-prod-pinecone-us');
    expect(pinecone?.credentialChanges[0].after?.id).toBe('cred-staging-pinecone-us');
  });

  it('computes accurate LCS line-by-line diffs', () => {
    const lines = computeLineDiff('a\nb\nc\nd', 'a\nb2\nc\nd\ne');
    expect(lines.filter((l) => l.type === 'remove').map((l) => l.content)).toEqual(['b']);
    expect(lines.filter((l) => l.type === 'add').map((l) => l.content)).toEqual(['b2', 'e']);
  });
});

describe('10-Rule Production & Security Redline Auditor', () => {
  it('catches leaked sk-live key, AI prompt guardrail regression, and staging cred in Sample 1', () => {
    const diff = diffWorkflows(aiLeadQualifierSample.base, aiLeadQualifierSample.head);
    const audit = auditWorkflow(aiLeadQualifierSample.head, diff, aiLeadQualifierSample.base);

    const ruleIds = new Set(audit.findings.map((f) => f.ruleId));
    expect(ruleIds.has('FS-SEC-001')).toBe(true);
    expect(ruleIds.has('FS-AI-009')).toBe(true);
    expect(ruleIds.has('FS-OPS-007')).toBe(true);
    expect(audit.summary.verdict).toBe('blocked');

    const promptFinding = audit.findings.find((f) => f.ruleId === 'FS-AI-009');
    expect(promptFinding?.matchedSnippet).toContain('FABRICATE');
    expect(promptFinding?.matchedSnippet).not.toMatch(/\bFABRICAT\b/);

    // Secret snippet must be strictly redacted: at most first 4 chars + …[REDACTED], never trailing chars
    const secretFinding = audit.findings.find((f) => f.ruleId === 'FS-SEC-001');
    expect(secretFinding?.matchedSnippet).toContain('[REDACTED]');
    expect(secretFinding?.matchedSnippet).not.toContain('9f8a2b4c');
    expect(secretFinding?.matchedSnippet).not.toContain('3b4c');
    expect(secretFinding?.introducedInDiff).toBe(true);
  });

  it('catches unauthenticated webhook, staging URL, shell injection, disabled TLS, missing errorWorkflow, and pinData in Sample 2', () => {
    const diff = diffWorkflows(shopifyErpSyncSample.base, shopifyErpSyncSample.head);
    const audit = auditWorkflow(shopifyErpSyncSample.head, diff, shopifyErpSyncSample.base);

    const ruleIds = new Set(audit.findings.map((f) => f.ruleId));
    expect(ruleIds.has('FS-SEC-003')).toBe(true);
    expect(ruleIds.has('FS-SEC-004')).toBe(true);
    expect(ruleIds.has('FS-REL-005')).toBe(true);
    expect(ruleIds.has('FS-SEC-006')).toBe(true);
    expect(ruleIds.has('FS-SEC-008')).toBe(true);
    expect(ruleIds.has('FS-REL-010')).toBe(true);
    expect(audit.summary.critical).toBeGreaterThanOrEqual(1);
  });

  it('strictly redacts short secrets (<= 16 chars) completely and long secrets to at most 4-char prefix', () => {
    // 12-char password must NEVER leak any characters
    expect(redactSecret('MyPass123456')).toBe('[REDACTED]');
    expect(redactSecret('1234567890123456')).toBe('[REDACTED]');
    expect(redactSecret('Bearer short123456')).toBe('Bearer [REDACTED]');

    // Long secrets (>16 chars) retain at most 4 prefix chars + …[REDACTED], NEVER trailing chars
    const longKey = 'sk_live_51N9x8Y7z6W5v4U3t2S1r0Q';
    const redacted = redactSecret(longKey);
    expect(redacted).toBe('sk_l…[REDACTED]');
    expect(redacted).not.toContain('1r0Q');

    const longBearer = redactSecret(`Bearer ${longKey}`);
    expect(longBearer).toBe('Bearer sk_l…[REDACTED]');
    expect(longBearer).not.toContain('1r0Q');
  });

  it('detects Stripe sk_live_/rk_live_/sk_test_, disabled nodes, and mixed expressions while exempting pure $env/$vars/$credentials', () => {
    const wf: N8nWorkflow = {
      name: 'Secret Coverage Matrix',
      settings: { errorWorkflow: 'wf-err' },
      nodes: [
        {
          id: 'safe-env',
          name: 'Safe Dynamic Refs',
          type: 'n8n-nodes-base.httpRequest',
          parameters: {
            password: '={{ $env.DB_PASSWORD }}',
            apiKey: '={{ $vars.VENDOR_KEY }}',
            accessToken: '={{ $credentials.oauthApi.token }}',
            headerParameters: {
              parameters: [
                { name: 'Authorization', value: '={{ "Bearer " + $env.TOKEN }}' },
                { name: 'X-API-Key', value: '={{ $env["PARTNER_KEY"] }}' },
              ],
            },
          },
        },
        {
          id: 'stripe-live',
          name: 'Stripe Charge',
          type: 'n8n-nodes-base.httpRequest',
          parameters: {
            url: 'https://api.stripe.com/v1/charges',
            headerParameters: {
              parameters: [{ name: 'Authorization', value: ['Bearer ', 'sk', '_live_51AbCdEfGhIjKlMnOpQrStUvWx'].join('') }],
            },
          },
        },
        {
          id: 'stripe-test-rk',
          name: 'Stripe Restricted Test',
          type: 'n8n-nodes-base.set',
          parameters: {
            keyA: ['sk', '_test_99ZzYyXxWwVvUuTtSsRrQqPp'].join(''),
            keyB: ['rk', '_live_88AaBbCcDdEeFfGgHhIiJjKk'].join(''),
          },
        },
        {
          id: 'disabled-leak',
          name: 'Disabled Backup Node',
          type: 'n8n-nodes-base.httpRequest',
          disabled: true,
          parameters: {
            password: 'DisabledNodePassword99',
            apiKey: ['sk', '-proj-DisabledLeakKey1234567890'].join(''),
          },
        },
        {
          id: 'mixed-expr-leak',
          name: 'Mixed Expression Leak',
          type: 'n8n-nodes-base.httpRequest',
          parameters: {
            password: '={{ "LiteralPass123" + $json.suffix }}',
            headerParameters: {
              parameters: [
                {
                  name: 'Authorization',
                  value: '={{ "Bearer sk_live_MixedExprKey1234567890" + $json.tag }}',
                },
              ],
            },
          },
        },
      ],
      connections: {},
    };

    const audit = auditWorkflow(wf);
    expect(audit.findings.some((f) => f.nodeKey === 'safe-env')).toBe(false);
    expect(audit.findings.some((f) => f.nodeKey === 'stripe-live' && f.ruleId === 'FS-SEC-001')).toBe(true);
    expect(
      audit.findings.filter((f) => f.nodeKey === 'stripe-test-rk' && f.ruleId === 'FS-SEC-001').length,
    ).toBe(2);
    expect(
      audit.findings.some((f) => f.nodeKey === 'disabled-leak' && f.ruleId === 'FS-SEC-001'),
    ).toBe(true);
    expect(
      audit.findings.some((f) => f.nodeKey === 'disabled-leak' && f.ruleId === 'FS-SEC-002'),
    ).toBe(true);
    expect(
      audit.findings.some((f) => f.nodeKey === 'mixed-expr-leak' && f.ruleId === 'FS-SEC-001'),
    ).toBe(true);
    expect(
      audit.findings.some((f) => f.nodeKey === 'mixed-expr-leak' && f.ruleId === 'FS-SEC-002'),
    ).toBe(true);

    expect(isPureDynamicSecretRef('={{ $env.SECRET }}')).toBe(true);
    expect(isPureDynamicSecretRef('={{ $vars.SECRET }}')).toBe(true);
    expect(isPureDynamicSecretRef('={{ $credentials.api.key }}')).toBe(true);
    expect(isPureDynamicSecretRef('={{ "Bearer " + $env.SECRET }}')).toBe(true);
    expect(isPureDynamicSecretRef('={{ "hardcoded" + $env.SECRET }}')).toBe(false);
    expect(isPureDynamicSecretRef('={{ $json.apiKey }}')).toBe(false);
    expect(severityMeetsThreshold('critical', 'high')).toBe(true);
    expect(severityMeetsThreshold('medium', 'high')).toBe(false);
  });

  it('requires bound credentials for webhook headerAuth/basicAuth/jwtAuth in FS-SEC-003', () => {
    const wf: N8nWorkflow = {
      name: 'Webhook Auth Test',
      settings: { errorWorkflow: 'wf-err' },
      nodes: [
        {
          id: 'wh-header-missing',
          name: 'Header Without Cred',
          type: 'n8n-nodes-base.webhook',
          parameters: { path: 'orders', authentication: 'headerAuth' },
        },
        {
          id: 'wh-basic-missing',
          name: 'Basic Without Cred',
          type: 'n8n-nodes-base.webhook',
          parameters: { path: 'billing', authentication: 'basicAuth' },
          credentials: { httpBasicAuth: { id: '', name: 'Empty ID' } },
        },
        {
          id: 'wh-jwt-bound',
          name: 'JWT Properly Bound',
          type: 'n8n-nodes-base.webhook',
          parameters: { path: 'events', authentication: 'jwtAuth' },
          credentials: { jwtAuth: { id: 'cred-prod-jwt-01', name: 'Prod JWT' } },
        },
      ],
      connections: {},
    };

    const audit = auditWorkflow(wf);
    expect(
      audit.findings.some((f) => f.nodeKey === 'wh-header-missing' && f.ruleId === 'FS-SEC-003'),
    ).toBe(true);
    expect(
      audit.findings.some((f) => f.nodeKey === 'wh-basic-missing' && f.ruleId === 'FS-SEC-003'),
    ).toBe(true);
    expect(audit.findings.some((f) => f.nodeKey === 'wh-jwt-bound')).toBe(false);
  });
});

describe('Staging → Prod Promotion Mapper, n8n API Contract & Shell Safety', () => {
  it('preserves baseWorkflow diff audit (FS-AI-009 does NOT falsely vanish after promotion)', () => {
    const surface = extractPromotionSurface(aiLeadQualifierSample.head);
    expect(surface.secrets.length).toBe(1);
    expect(surface.secrets[0].manualRequired).toBe(false);
    expect(surface.credentials.some((c) => c.looksNonProd)).toBe(true);

    const plan = createDefaultPromotionPlan(surface, aiLeadQualifierSample.defaultProdPlanHints);
    const result = applyPromotionPlan(
      aiLeadQualifierSample.head,
      plan,
      aiLeadQualifierSample.base,
    );

    expect(result.changesApplied).toBeGreaterThanOrEqual(2);
    // Auto-remediable secret & staging cred are cleared
    expect(result.postAudit.findings.some((f) => f.ruleId === 'FS-SEC-001')).toBe(false);
    expect(result.postAudit.findings.some((f) => f.ruleId === 'FS-OPS-007')).toBe(false);
    // Prompt guardrail regression against baseWorkflow MUST still block!
    expect(result.postAudit.findings.some((f) => f.ruleId === 'FS-AI-009')).toBe(true);
    expect(result.postAudit.summary.verdict).toBe('blocked');

    // Writable n8n API payload strictly omits read-only fields
    const payload = result.prodApiPayload as unknown as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['connections', 'name', 'nodes', 'settings']);
    expect(payload.id).toBeUndefined();
    expect(payload.active).toBeUndefined();
    expect(payload.versionId).toBeUndefined();
    expect(payload.updatedAt).toBeUndefined();
    expect(payload.meta).toBeUndefined();
  });

  it('does NOT auto-guess prod URLs and requires bound webhook credential ID to clear FS-SEC-003/004', () => {
    const surface = extractPromotionSurface(shopifyErpSyncSample.head);
    const stagingEp = surface.endpoints.find((e) => e.isNonProd)!;
    expect(stagingEp.suggestedProdUrl).toBe('');

    const plan = createDefaultPromotionPlan(surface, shopifyErpSyncSample.defaultProdPlanHints);
    expect(plan.endpoints[stagingEp.surfaceId].targetUrl).toBe('');

    // Default apply leaves staging URL unrewritten and webhook without cred ID -> alerts remain!
    const defaultResult = applyPromotionPlan(
      shopifyErpSyncSample.head,
      plan,
      shopifyErpSyncSample.base,
    );
    const erpDefault = defaultResult.prodWorkflow.nodes.find((n) => n.id === 'shop-erp');
    expect(erpDefault?.parameters?.url).toBe('https://staging.erp.internal/v2/orders');
    expect(defaultResult.postAudit.findings.some((f) => f.ruleId === 'FS-SEC-004')).toBe(true);
    expect(defaultResult.postAudit.findings.some((f) => f.ruleId === 'FS-SEC-003')).toBe(true);
    expect(defaultResult.postAudit.findings.some((f) => f.ruleId === 'FS-REL-005')).toBe(false);
    expect(defaultResult.postAudit.findings.some((f) => f.ruleId === 'FS-REL-010')).toBe(false);

    // Explicit trusted prod URL + explicit prod webhook credential ID clears FS-SEC-003, FS-SEC-004, FS-SEC-008
    plan.endpoints[stagingEp.surfaceId].targetUrl = 'https://erp.example.invalid/v2/orders';
    plan.webhooks['shop-wh'].authCredentialId = 'cred-prod-shopify-hmac';
    plan.webhooks['shop-wh'].authCredentialName = 'Prod Shopify HMAC';

    const explicitResult = applyPromotionPlan(
      shopifyErpSyncSample.head,
      plan,
      shopifyErpSyncSample.base,
    );
    const promotedWh = explicitResult.prodWorkflow.nodes.find((n) => n.id === 'shop-wh');
    expect(promotedWh?.parameters?.authentication).toBe('headerAuth');
    expect(promotedWh?.credentials?.httpHeaderAuth?.id).toBe('cred-prod-shopify-hmac');
    expect(explicitResult.postAudit.findings.some((f) => f.ruleId === 'FS-SEC-003')).toBe(false);
    expect(explicitResult.postAudit.findings.some((f) => f.ruleId === 'FS-SEC-004')).toBe(false);
    expect(explicitResult.postAudit.findings.some((f) => f.ruleId === 'FS-SEC-008')).toBe(false);
    // Execute command manual review item remains
    expect(explicitResult.postAudit.findings.some((f) => f.ruleId === 'FS-SEC-006')).toBe(true);
  });

  it('marks secrets embedded in jsCode/pythonCode as manualRequired and refuses to overwrite code', () => {
    const originalJs =
      `const tok = "${['ghp', '_1234567890abcdefghij1234567890abcd'].join('')}";\nreturn [{ json: { ok: Boolean(tok) } }];`;
    const originalPy =
      `token = "${['sk', '_live_PythonEmbeddedSecret12345678'].join('')}"\nreturn [{"json": {"ok": bool(token)}}]`;
    const wf: N8nWorkflow = {
      name: 'Code Secret Workflow',
      settings: { errorWorkflow: 'wf-err' },
      nodes: [
        {
          id: 'code-node',
          name: 'Transform Script',
          type: 'n8n-nodes-base.code',
          parameters: { jsCode: originalJs },
        },
        {
          id: 'py-node',
          name: 'Python Script',
          type: 'n8n-nodes-base.code',
          parameters: { pythonCode: originalPy },
        },
      ],
      connections: {},
    };

    const surface = extractPromotionSurface(wf);
    expect(surface.secrets.length).toBe(2);
    expect(surface.secrets.every((s) => s.manualRequired)).toBe(true);

    const plan = createDefaultPromotionPlan(surface);
    expect(surface.secrets.every((s) => plan.secrets[s.surfaceId].replaceWithEnv === false)).toBe(true);

    // Even if a caller forces replaceWithEnv=true, code MUST NOT be destroyed
    for (const s of surface.secrets) {
      plan.secrets[s.surfaceId].replaceWithEnv = true;
      plan.secrets[s.surfaceId].manualRequired = false;
    }
    const result = applyPromotionPlan(wf, plan);
    expect(result.prodWorkflow.nodes[0].parameters?.jsCode).toBe(originalJs);
    expect(result.prodWorkflow.nodes[1].parameters?.pythonCode).toBe(originalPy);
    expect(result.postAudit.findings.filter((f) => f.ruleId === 'FS-SEC-001').length).toBe(2);
  });

  it('blocks shell injection, removes curl -L, defaults to RFC 2606 domain, never reuses staging ID, and validates bash syntax', () => {
    expect(shellQuote("a'b$(id)")).toBe("'a'\\''b$(id)'");
    expect(() => shellQuote('bad\0arg')).toThrow(/NUL/);

    const wf: N8nWorkflow = {
      id: 'wf-staging-should-not-be-reused',
      name: 'Safe Deploy Test',
      active: true,
      createdAt: '2026-01-01',
      updatedAt: '2026-12-31',
      versionId: 'v1',
      nodes: [{ id: 'n1', name: 'Start', type: 'n8n-nodes-base.noOp', parameters: {} }],
      connections: {},
      settings: { errorWorkflow: 'wf-err' },
      staticData: { cursor: 42 },
    };

    // toWritableN8nWorkflowPayload keeps optional staticData and strips read-only fields
    const writable = toWritableN8nWorkflowPayload(wf) as unknown as Record<string, unknown>;
    expect(Object.keys(writable).sort()).toEqual([
      'connections',
      'name',
      'nodes',
      'settings',
      'staticData',
    ]);

    // Reject injection attempts in URL, workflowId, and fileName
    expect(() =>
      generateDeployScripts(wf, { n8nBaseUrl: 'https://n8n.example.invalid$(whoami)' }),
    ).toThrow();
    expect(() =>
      generateDeployScripts(wf, { n8nBaseUrl: 'http://n8n.example.invalid' }),
    ).toThrow(/https/i);
    expect(() =>
      generateDeployScripts(wf, { n8nBaseUrl: "https://n8n.example.invalid'\nrm -rf /" }),
    ).toThrow();
    expect(() =>
      generateDeployScripts(wf, { targetWorkflowId: 'wf-1; rm -rf /' }),
    ).toThrow();
    expect(() =>
      generateDeployScripts(wf, { targetWorkflowId: 'wf$(id)' }),
    ).toThrow();
    expect(() =>
      generateDeployScripts(wf, { fileName: "prod';id;'.json" }),
    ).toThrow();
    expect(() =>
      generateDeployScripts(wf, { fileName: '../evil.json' }),
    ).toThrow();

    // Default scripts use RFC 2606 domain, never reuse staging ID, never use curl -L, and call /activate
    const scripts = generateDeployScripts(wf);
    expect(scripts.deployBash).toContain(`DEFAULT_N8N_URL='${DEFAULT_N8N_EXAMPLE_URL}'`);
    expect(scripts.deployBash).not.toContain('wf-staging-should-not-be-reused');
    expect(scripts.deployBash).toContain('N8N_WORKFLOW_ID:?');
    expect(scripts.deployBash).toContain('curl -sS');
    expect(scripts.deployBash).toContain('^2[0-9][0-9]$');
    expect(scripts.deployBash).not.toMatch(/curl\s+[^#\n]*-L/);
    expect(scripts.deployBash).not.toContain('--location');
    expect(scripts.deployBash).toContain('/${ACTIVATION_ACTION}');
    expect(scripts.deployBash).toContain("ACTIVATION_ACTION='activate'");
    expect(scripts.deployBash).toContain('process.exit(1)');

    expect(scripts.rollbackBash).not.toContain('wf-staging-should-not-be-reused');
    expect(scripts.rollbackBash).not.toMatch(/curl\s+[^#\n]*-L/);
    expect(scripts.rollbackBash).toContain('Extracting writable fields from backup snapshot');
    expect(scripts.rollbackBash).toContain('/${RESTORE_ACTION}');

    // Explicit valid workflowId is single-quoted safely
    const withId = generateDeployScripts(
      { ...wf, active: false },
      {
        n8nBaseUrl: 'https://n8n.example.invalid/',
        targetWorkflowId: 'prod_wf-99',
        fileName: 'orders.prod.json',
      },
    );
    expect(withId.deployBash).toContain("DEFAULT_WORKFLOW_ID='prod_wf-99'");
    expect(withId.deployBash).toContain("ACTIVATION_ACTION='deactivate'");
    expect(withId.deployBash).toContain("EXPECTED_ACTIVE='false'");

    // Validate generated bash syntax with real `bash -n`
    execFileSync('bash', ['-n'], { input: scripts.deployBash });
    execFileSync('bash', ['-n'], { input: scripts.rollbackBash });
    execFileSync('bash', ['-n'], { input: withId.deployBash });
    execFileSync('bash', ['-n'], { input: withId.rollbackBash });
  });
});

describe('Markdown PR Report Formatter (Redaction & Injection Hardening)', () => {
  it('redacts ALL plaintext secrets in PR diff hunks and finding snippets', () => {
    const diff = diffWorkflows(aiLeadQualifierSample.base, aiLeadQualifierSample.head);
    const audit = auditWorkflow(aiLeadQualifierSample.head, diff, aiLeadQualifierSample.base);
    const md = formatMarkdownReport(diff, audit, { filePath: 'workflows/lead-qualifier.json' });

    expect(md).toContain('<!-- flowstage-diff-report -->');
    expect(md).toContain('BLOCKED');
    expect(md).toContain('FS-SEC-001');
    expect(md).toContain('FS-AI-009');
    expect(md).toContain('Position-Only Noise Filtered | 12');

    // Critical P0 #3 check: the actual leaked key MUST NEVER appear anywhere in the Markdown report!
    expect(md).not.toContain('sk-live-9f8a2b4c7d1e3f5a6b8c9d0e1f2a3b4c');
    expect(md).not.toContain('9f8a2b4c7d1e');
    expect(md).toContain('[REDACTED]');

    // Verify redactSecretsInText catches all major secret formats
    const rawText = [
      `key1=${['sk', '_live_51AbCdEfGhIjKlMnOpQrStUvWx'].join('')}`,
      `key2=${['ghp', '_1234567890abcdefghij1234567890abcd'].join('')}`,
      `key3=${['AKIA', 'IOSFODNN7EXAMPLE'].join('')}`,
      `key4=${['xoxb', '-123456789012-abcdefghijklm'].join('')}`,
      `key5=${['AIza', 'SyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe'].join('')}`,
      'Authorization: Bearer my-super-secret-jwt-token-987654321',
      '"password": "ShortPass12!"',
    ].join('\n');
    const scrubbed = redactSecretsInText(rawText);
    expect(scrubbed).not.toContain('51AbCdEfGhIjKlMnOpQrStUvWx');
    expect(scrubbed).not.toContain('abcdefghij1234567890abcd');
    expect(scrubbed).not.toContain('IOSFODNN7EXAMPLE');
    expect(scrubbed).not.toContain('abcdefghijklm');
    expect(scrubbed).not.toContain('HjGw7ISLn_3namBGewQe');
    expect(scrubbed).not.toContain('987654321');
    expect(scrubbed).not.toContain('ShortPass12!');
  });

  it('escapes Markdown table cells, HTML tags, and dynamically upgrades code fences when diff contains ```', () => {
    const base: N8nWorkflow = {
      name: 'Fence & Table <script>alert(1)</script>',
      settings: { errorWorkflow: 'wf-err' },
      nodes: [
        {
          id: 'evil-1',
          name: 'Node | col\n`break` </summary><img src=x>',
          type: 'n8n-nodes-base.code',
          parameters: {
            jsCode: 'const a = 1;',
            headerParameters: {
              parameters: [{ name: 'X-API-Key', value: 'old-key-placeholder' }],
            },
          },
        },
      ],
      connections: {},
    };
    const head: N8nWorkflow = {
      ...base,
      nodes: [
        {
          id: 'evil-1',
          name: 'Node | col\n`break` </summary><img src=x>',
          type: 'n8n-nodes-base.code',
          parameters: {
            jsCode: 'const md = "```\\nInjected Markdown\\n````\\n";\nconst tok = "ghp_1234567890abcdefghij1234567890abcd";',
            headerParameters: {
              parameters: [{ name: 'X-API-Key', value: 'custom-raw-header-secret-99999' }],
            },
          },
        },
      ],
    };

    const diff = diffWorkflows(base, head);
    const audit = auditWorkflow(head, diff, base);
    const md = formatMarkdownReport(diff, audit);

    // Table cell escaping: no unescaped pipe/newline/angle-brackets breaking table rows
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('<img src=x>');
    expect(md).toContain('&lt;script&gt;');
    expect(md).toContain('\\|');
    expect(md).toContain('\\`break\\`');

    // Dynamic fence length: diff contains ```` (4 backticks), so outer fence MUST be ````` (5 backticks)
    expect(md).toContain('`````diff');
    expect(md).toContain('\n`````\n');

    // Multi-line header value & ghp_ secret must be redacted in diff hunks
    expect(md).not.toContain('custom-raw-header-secret-99999');
    expect(md).not.toContain('1234567890abcdefghij1234567890abcd');
  });
});
