import type { N8nNode, N8nWorkflow, WorkflowSample } from '../core/types';

const baseNodes: N8nNode[] = [
  {
    id: 'shop-wh',
    name: 'Order Intake Webhook',
    type: 'n8n-nodes-base.webhook',
    typeVersion: 2,
    position: [40, 220],
    parameters: {
      httpMethod: 'POST',
      path: 'shopify/orders-paid',
      authentication: 'headerAuth',
    },
    credentials: {
      httpHeaderAuth: { id: 'cred-prod-shopify-hmac', name: 'Prod Shopify HMAC' },
    },
  },
  {
    id: 'shop-validate',
    name: 'Verify Order Payload',
    type: 'n8n-nodes-base.if',
    typeVersion: 2.2,
    position: [320, 220],
    parameters: {
      conditions: {
        string: [{ value1: '={{ $json.financial_status }}', operation: 'equals', value2: 'paid' }],
      },
    },
  },
  {
    id: 'shop-transform',
    name: 'Transform Line Items',
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [610, 140],
    parameters: {
      jsCode: [
        'const order = $input.first().json;',
        'const items = (order.line_items || []).map((item) => ({',
        '  sku: item.sku,',
        '  qty: Number(item.quantity),',
        '  unitCents: Math.round(Number(item.price) * 100),',
        '}));',
        'const subtotalCents = items.reduce((s, i) => s + i.qty * i.unitCents, 0);',
        'return [{',
        '  json: {',
        '    orderId: String(order.id),',
        '    currency: order.currency || "USD",',
        '    subtotalCents,',
        '    taxRate: 0.0825,',
        '    items,',
        '  },',
        '}];',
      ].join('\n'),
    },
  },
  {
    id: 'shop-inventory',
    name: 'Reserve Warehouse Stock',
    type: 'n8n-nodes-base.postgres',
    typeVersion: 2.5,
    position: [900, 140],
    parameters: {
      operation: 'executeQuery',
      query: 'UPDATE inventory SET reserved = reserved + $1 WHERE sku = $2;',
    },
    credentials: {
      postgres: { id: 'cred-prod-erp-db', name: 'Prod ERP Postgres' },
    },
  },
  {
    id: 'shop-erp',
    name: 'Push to ERP API',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    position: [1190, 140],
    parameters: {
      method: 'POST',
      url: 'https://erp.acme-prod.com/v2/orders',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify($json) }}',
      options: {
        timeout: 10000,
        allowUnauthorizedCerts: false,
      },
    },
    credentials: {
      httpHeaderAuth: { id: 'cred-prod-erp-api', name: 'Prod ERP API Key' },
    },
  },
  {
    id: 'shop-fulfill',
    name: 'Notify 3PL Fulfillment',
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    position: [1480, 140],
    parameters: {
      method: 'POST',
      url: 'https://api.shipbob.com/1.0/order',
    },
    credentials: {
      httpHeaderAuth: { id: 'cred-prod-shipbob', name: 'Prod ShipBob Token' },
    },
  },
  {
    id: 'shop-slack',
    name: 'Post Ops Receipt',
    type: 'n8n-nodes-base.slack',
    typeVersion: 2.3,
    position: [1760, 140],
    parameters: {
      channel: '#ops-fulfillment',
      text: '={{ "Synced Shopify #" + $json.orderId + " to ERP" }}',
    },
    credentials: {
      slackApi: { id: 'cred-prod-slack-ops', name: 'Prod Ops Slack' },
    },
  },
  {
    id: 'shop-ignore',
    name: 'Skip Unpaid Order',
    type: 'n8n-nodes-base.noOp',
    typeVersion: 1,
    position: [610, 340],
    parameters: {},
  },
  {
    id: 'shop-reply',
    name: 'Return Sync ACK',
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.1,
    position: [2040, 220],
    parameters: {
      respondWith: 'json',
      responseBody: '{"ok": true}',
    },
  },
];

const baseWorkflow: N8nWorkflow = {
  id: 'wf-shopify-erp-prod',
  name: 'Shopify Order → ERP Sync',
  active: true,
  versionId: 'v-erp-2026-12-18',
  updatedAt: '2026-12-18T14:22:00.000Z',
  settings: {
    executionOrder: 'v1',
    errorWorkflow: 'wf-prod-pagerduty-alerts',
  },
  nodes: baseNodes,
  connections: {
    'Order Intake Webhook': {
      main: [[{ node: 'Verify Order Payload', type: 'main', index: 0 }]],
    },
    'Verify Order Payload': {
      main: [
        [{ node: 'Transform Line Items', type: 'main', index: 0 }],
        [{ node: 'Skip Unpaid Order', type: 'main', index: 0 }],
      ],
    },
    'Transform Line Items': {
      main: [[{ node: 'Reserve Warehouse Stock', type: 'main', index: 0 }]],
    },
    'Reserve Warehouse Stock': {
      main: [[{ node: 'Push to ERP API', type: 'main', index: 0 }]],
    },
    'Push to ERP API': {
      main: [[{ node: 'Notify 3PL Fulfillment', type: 'main', index: 0 }]],
    },
    'Notify 3PL Fulfillment': {
      main: [[{ node: 'Post Ops Receipt', type: 'main', index: 0 }]],
    },
    'Post Ops Receipt': {
      main: [[{ node: 'Return Sync ACK', type: 'main', index: 0 }]],
    },
    'Skip Unpaid Order': {
      main: [[{ node: 'Return Sync ACK', type: 'main', index: 0 }]],
    },
  },
};

const headNodes: N8nNode[] = baseNodes.map((n) => {
  if (n.id === 'shop-wh') {
    return {
      ...n,
      parameters: {
        ...n.parameters,
        authentication: 'none',
      },
      credentials: undefined,
    };
  }
  if (n.id === 'shop-transform') {
    return {
      ...n,
      parameters: {
        jsCode: [
          'const order = $input.first().json;',
          'const fxRate = order.currency === "EUR" ? 1.09 : 1.0;',
          'const items = (order.line_items || []).map((item) => ({',
          '  sku: item.sku?.trim().toUpperCase(),',
          '  qty: Number(item.quantity),',
          '  unitCents: Math.round(Number(item.price) * fxRate * 100),',
          '}));',
          'const subtotalCents = items.reduce((s, i) => s + i.qty * i.unitCents, 0);',
          'const taxCents = Math.round(subtotalCents * (order.tax_exempt ? 0 : 0.0825));',
          'return [{',
          '  json: {',
          '    orderId: String(order.id),',
          '    currency: "USD",',
          '    subtotalCents,',
          '    taxCents,',
          '    totalCents: subtotalCents + taxCents,',
          '    invoiceUrl: order.order_status_url,',
          '    items,',
          '  },',
          '}];',
        ].join('\n'),
      },
    };
  }
  if (n.id === 'shop-erp') {
    return {
      ...n,
      parameters: {
        ...n.parameters,
        url: 'https://staging.erp.internal/v2/orders',
        options: {
          timeout: 10000,
          allowUnauthorizedCerts: true,
        },
      },
    };
  }
  if (n.id === 'shop-validate' || n.id === 'shop-inventory' || n.id === 'shop-fulfill') {
    return {
      ...n,
      position: [n.position![0] + 20, n.position![1] - 12] as [number, number],
    };
  }
  return n;
});

headNodes.push({
  id: 'shop-pdf-cmd',
  name: 'Render PDF Invoice',
  type: 'n8n-nodes-base.executeCommand',
  typeVersion: 1,
  position: [1480, 340],
  parameters: {
    command: 'wkhtmltopdf {{ $json.invoiceUrl }} /tmp/invoice-{{ $json.orderId }}.pdf',
  },
});

const headWorkflow: N8nWorkflow = {
  ...baseWorkflow,
  versionId: 'v-erp-2026-12-31-dev',
  updatedAt: '2026-12-31T11:05:12.000Z',
  settings: {
    executionOrder: 'v1',
    errorWorkflow: '',
  },
  pinData: {
    'Order Intake Webhook': [{ json: { id: 900142, email: 'test-buyer@example.com', financial_status: 'paid' } }],
  },
  nodes: headNodes,
  connections: {
    ...baseWorkflow.connections,
    'Push to ERP API': {
      main: [
        [
          { node: 'Notify 3PL Fulfillment', type: 'main', index: 0 },
          { node: 'Render PDF Invoice', type: 'main', index: 0 },
        ],
      ],
    },
  },
};

export const shopifyErpSyncSample: WorkflowSample = {
  id: 'shopify-erp-sync',
  title: 'Shopify Order → ERP Sync',
  subtitle: 'Webhook auth cleared + staging.erp.internal leak + shell injection + missing Error Workflow',
  badge: 'Auth + Staging URL',
  base: baseWorkflow,
  head: headWorkflow,
  defaultProdPlanHints: {
    errorWorkflow: 'wf-prod-pagerduty-alerts',
    credentialTargets: {},
  },
};
