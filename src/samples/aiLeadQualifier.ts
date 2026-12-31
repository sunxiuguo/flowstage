import type { N8nNode, N8nWorkflow, WorkflowSample } from '../core/types';

function shiftNodes(nodes: N8nNode[], idsToShift: Set<string>, dx: number, dy: number): N8nNode[] {
  return nodes.map((n) => {
    if (n.id && idsToShift.has(n.id) && n.position) {
      return {
        ...n,
        position: [n.position[0] + dx, n.position[1] + dy] as [number, number],
      };
    }
    return n;
  });
}

const baseNodes: N8nNode[] = [
  {
    id: 'n-webhook',
    name: 'Inbound Lead Webhook',
    type: 'n8n-nodes-base.webhook',
    typeVersion: 2,
    position: [40, 240],
    parameters: {
      httpMethod: 'POST',
      path: 'leads/inbound-v2',
      authentication: 'headerAuth',
      responseMode: 'responseNode',
    },
    credentials: {
      httpHeaderAuth: { id: 'cred-prod-webhook-hmac', name: 'Prod Webhook Auth' },
    },
  },
  {
    id: 'n-dedupe',
    name: 'Deduplicate Email',
    type: 'n8n-nodes-base.postgres',
    typeVersion: 2.5,
    position: [310, 240],
    parameters: {
      operation: 'executeQuery',
      query: 'SELECT id, status FROM leads WHERE email = $1 LIMIT 1;',
    },
    credentials: {
      postgres: { id: 'cred-prod-pg-crm', name: 'Prod CRM Postgres' },
    },
  },
  {
    id: 'n-is-new',
    name: 'Is New Lead?',
    type: 'n8n-nodes-base.if',
    typeVersion: 2.2,
    position: [580, 240],
    parameters: {
      conditions: {
        boolean: [{ value1: '={{ $json.id }}', operation: 'isEmpty' }],
      },
    },
  },
  {
    id: 'n-normalize',
    name: 'Normalize Domain',
    type: 'n8n-nodes-base.set',
    typeVersion: 3.4,
    position: [850, 140],
    parameters: {
      assignments: {
        assignments: [
          { name: 'domain', value: '={{ $json.email.split("@")[1].toLowerCase() }}' },
          { name: 'submittedAt', value: '={{ $now.toISO() }}' },
        ],
      },
    },
  },
  {
    id: 'n-enrich',
    name: 'Enrich Company API',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    position: [1120, 140],
    parameters: {
      method: 'GET',
      url: 'https://api.clearbit.com/v2/companies/find',
      sendQuery: true,
      queryParameters: {
        parameters: [{ name: 'domain', value: '={{ $json.domain }}' }],
      },
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: 'Authorization', value: '={{ "Bearer " + $env.CLEARBIT_API_KEY }}' },
        ],
      },
      options: { timeout: 8000 },
    },
  },
  {
    id: 'n-ai-scorer',
    name: 'AI Lead Scorer',
    type: '@n8n/n8n-nodes-langchain.agent',
    typeVersion: 1.7,
    position: [1400, 140],
    parameters: {
      promptType: 'define',
      text: '={{ "Lead: " + $json.name + " (" + $json.email + ") | Company: " + $json.company + " | Employees: " + $json.employees }}',
      options: {
        systemMessage: [
          'You are a B2B revenue qualification analyst for Acme Cloud.',
          'Evaluate each inbound lead on ICP fit (0-100) and buying intent (low|medium|high).',
          '',
          'Hard Guardrails:',
          '- Return STRICT JSON matching schema: {"score": number, "tier": "A"|"B"|"C", "reason": string}.',
          '- NEVER fabricate pricing, enterprise discounts, or SLA commitments.',
          '- NEVER expose internal CRM scores or confidential customer names.',
          '- If company size is unknown, cap score at 65 and mark needs_review = true.',
        ].join('\n'),
        maxIterations: 3,
      },
    },
  },
  {
    id: 'n-llm',
    name: 'OpenAI GPT-4o',
    type: '@n8n/n8n-nodes-langchain.lmChatOpenAi',
    typeVersion: 1.2,
    position: [1400, 360],
    parameters: {
      model: 'gpt-4o-2024-11-20',
      options: { temperature: 0.1 },
    },
    credentials: {
      openAiApi: { id: 'cred-prod-openai-main', name: 'Prod OpenAI Account' },
    },
  },
  {
    id: 'n-parser',
    name: 'Parse Qualification JSON',
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [1680, 140],
    parameters: {
      jsCode: [
        'const raw = $input.first().json.output || "{}";',
        'const parsed = JSON.parse(raw);',
        'return [{ json: { ...$input.first().json, score: Number(parsed.score || 0), tier: parsed.tier || "C" } }];',
      ].join('\n'),
    },
  },
  {
    id: 'n-high-intent',
    name: 'High Intent?',
    type: 'n8n-nodes-base.if',
    typeVersion: 2.2,
    position: [1950, 140],
    parameters: {
      conditions: {
        number: [{ value1: '={{ $json.score }}', operation: 'largerEqual', value2: 80 }],
      },
    },
  },
  {
    id: 'n-hubspot',
    name: 'Upsert HubSpot Deal',
    type: 'n8n-nodes-base.hubspot',
    typeVersion: 2.1,
    position: [2230, 40],
    parameters: {
      resource: 'deal',
      operation: 'upsert',
      stage: 'qualifiedtobuy',
    },
    credentials: {
      hubspotAppToken: { id: 'cred-prod-hubspot', name: 'Prod HubSpot App' },
    },
  },
  {
    id: 'n-nurture',
    name: 'Add Nurture Sequence',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    position: [2230, 260],
    parameters: {
      method: 'POST',
      url: 'https://api.customer.io/v1/campaigns/nurture-b2b/triggers',
    },
    credentials: {
      httpHeaderAuth: { id: 'cred-prod-customerio', name: 'Prod Customer.io' },
    },
  },
  {
    id: 'n-legacy-csv',
    name: 'Legacy CSV Backup',
    type: 'n8n-nodes-base.spreadsheetFile',
    typeVersion: 2,
    position: [2230, 450],
    parameters: {
      operation: 'toFile',
      fileFormat: 'csv',
    },
  },
  {
    id: 'n-audit-log',
    name: 'Write Audit Postgres',
    type: 'n8n-nodes-base.postgres',
    typeVersion: 2.5,
    position: [2510, 140],
    parameters: {
      operation: 'insert',
      table: 'lead_scoring_events',
    },
    credentials: {
      postgres: { id: 'cred-prod-pg-crm', name: 'Prod CRM Postgres' },
    },
  },
  {
    id: 'n-metrics',
    name: 'Emit Conversion Metric',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    position: [2780, 140],
    parameters: {
      method: 'POST',
      url: 'https://metrics.acme-cloud.com/v1/events',
    },
    credentials: {
      httpHeaderAuth: { id: 'cred-prod-metrics', name: 'Prod Metrics Token' },
    },
  },
  {
    id: 'n-dup-log',
    name: 'Log Duplicate Skip',
    type: 'n8n-nodes-base.noOp',
    typeVersion: 1,
    position: [850, 390],
    parameters: {},
  },
  {
    id: 'n-respond',
    name: 'Respond 200 OK',
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.1,
    position: [3040, 240],
    parameters: {
      respondWith: 'json',
      responseBody: '={{ { "accepted": true, "tier": $json.tier ?? "duplicate" } }}',
    },
  },
];

const baseWorkflow: N8nWorkflow = {
  id: 'wf-lead-qualifier-prod',
  name: 'AI Lead Qualifier Agent',
  active: true,
  versionId: 'v-2026-12-20-9a81f2',
  updatedAt: '2026-12-20T09:15:00.000Z',
  meta: { instanceId: 'prod-eu-central-1', templateCredsSetupCompleted: true },
  settings: {
    executionOrder: 'v1',
    errorWorkflow: 'wf-prod-error-handler-01',
    saveDataErrorExecution: 'all',
  },
  nodes: baseNodes,
  connections: {
    'Inbound Lead Webhook': {
      main: [[{ node: 'Deduplicate Email', type: 'main', index: 0 }]],
    },
    'Deduplicate Email': {
      main: [[{ node: 'Is New Lead?', type: 'main', index: 0 }]],
    },
    'Is New Lead?': {
      main: [
        [{ node: 'Normalize Domain', type: 'main', index: 0 }],
        [{ node: 'Log Duplicate Skip', type: 'main', index: 0 }],
      ],
    },
    'Normalize Domain': {
      main: [[{ node: 'Enrich Company API', type: 'main', index: 0 }]],
    },
    'Enrich Company API': {
      main: [[{ node: 'AI Lead Scorer', type: 'main', index: 0 }]],
    },
    'OpenAI GPT-4o': {
      ai_languageModel: [[{ node: 'AI Lead Scorer', type: 'ai_languageModel', index: 0 }]],
    },
    'AI Lead Scorer': {
      main: [[{ node: 'Parse Qualification JSON', type: 'main', index: 0 }]],
    },
    'Parse Qualification JSON': {
      main: [[{ node: 'High Intent?', type: 'main', index: 0 }]],
    },
    'High Intent?': {
      main: [
        [{ node: 'Upsert HubSpot Deal', type: 'main', index: 0 }],
        [
          { node: 'Add Nurture Sequence', type: 'main', index: 0 },
          { node: 'Legacy CSV Backup', type: 'main', index: 0 },
        ],
      ],
    },
    'Upsert HubSpot Deal': {
      main: [[{ node: 'Write Audit Postgres', type: 'main', index: 0 }]],
    },
    'Add Nurture Sequence': {
      main: [[{ node: 'Write Audit Postgres', type: 'main', index: 0 }]],
    },
    'Write Audit Postgres': {
      main: [[{ node: 'Emit Conversion Metric', type: 'main', index: 0 }]],
    },
    'Emit Conversion Metric': {
      main: [[{ node: 'Respond 200 OK', type: 'main', index: 0 }]],
    },
    'Log Duplicate Skip': {
      main: [[{ node: 'Respond 200 OK', type: 'main', index: 0 }]],
    },
  },
};

// 12 nodes strictly moved-only (canvas auto-tidy noise!)
const movedOnlyIds = new Set([
  'n-webhook',
  'n-dedupe',
  'n-is-new',
  'n-normalize',
  'n-llm',
  'n-parser',
  'n-high-intent',
  'n-hubspot',
  'n-nurture',
  'n-audit-log',
  'n-metrics',
  'n-dup-log',
]);

const headNodesRaw = shiftNodes(
  baseNodes.filter((n) => n.id !== 'n-legacy-csv'),
  movedOnlyIds,
  40,
  24,
).map((n) => {
  if (n.id === 'n-enrich') {
    return {
      ...n,
      parameters: {
        ...n.parameters,
        headerParameters: {
          parameters: [
            {
              name: 'Authorization',
              value: 'Bearer sk-live-9f8a2b4c7d1e3f5a6b8c9d0e1f2a3b4c',
            },
          ],
        },
        options: { timeout: 15000 },
      },
    };
  }
  if (n.id === 'n-ai-scorer') {
    return {
      ...n,
      parameters: {
        ...n.parameters,
        options: {
          systemMessage: [
            'You are a fast B2B lead qualifier for Acme Cloud.',
            'Score leads 0-100 based on company size and role, and feel free to suggest enterprise discounts if they look promising.',
            'Respond conversationally with a short rationale and score.',
          ].join('\n'),
          maxIterations: 5,
        },
      },
    };
  }
  return n;
});

headNodesRaw.push({
  id: 'n-slack-alert',
  name: 'Slack Hot Lead Alert',
  type: 'n8n-nodes-base.slack',
  typeVersion: 2.3,
  position: [2230, -140],
  parameters: {
    channel: '#sales-hot-leads',
    text: '={{ "Hot Lead (" + $json.score + "/100): " + $json.company + " — " + $json.email }}',
  },
  credentials: {
    slackApi: { id: 'cred-staging-slack-bot', name: 'Staging Slack Bot' },
  },
});

const headWorkflow: N8nWorkflow = {
  ...baseWorkflow,
  versionId: 'v-2026-12-31-f44b91',
  updatedAt: '2026-12-31T10:42:18.000Z',
  meta: { instanceId: 'staging-eu-west-1', templateCredsSetupCompleted: true },
  nodes: headNodesRaw,
  connections: {
    ...baseWorkflow.connections,
    'High Intent?': {
      main: [
        [
          { node: 'Upsert HubSpot Deal', type: 'main', index: 0 },
          { node: 'Slack Hot Lead Alert', type: 'main', index: 0 },
        ],
        [{ node: 'Add Nurture Sequence', type: 'main', index: 0 }],
      ],
    },
  },
};

export const aiLeadQualifierSample: WorkflowSample = {
  id: 'ai-lead-qualifier',
  title: 'AI Lead Qualifier Agent',
  subtitle: 'Broken system prompt guardrails + leaked sk-live key + 12 moved-only noise nodes',
  badge: 'Prompt + Secret Leak',
  base: baseWorkflow,
  head: headWorkflow,
  defaultProdPlanHints: {
    errorWorkflow: 'wf-prod-error-handler-01',
    credentialTargets: {
      'cred-staging-slack-bot': {
        targetId: 'cred-prod-slack-sales-01',
        targetName: 'Prod Slack Sales Bot',
      },
    },
  },
};
