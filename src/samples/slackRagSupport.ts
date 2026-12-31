import type { N8nNode, N8nWorkflow, WorkflowSample } from '../core/types';

const baseNodes: N8nNode[] = [
  {
    id: 'rag-trigger',
    name: 'Slack Mention Trigger',
    type: 'n8n-nodes-base.slackTrigger',
    typeVersion: 1,
    position: [40, 200],
    parameters: {
      trigger: ['app_mention'],
      channelId: 'C08SUPPORT',
    },
    credentials: {
      slackApi: { id: 'cred-prod-slack-support', name: 'Prod Support Slack Bot' },
    },
  },
  {
    id: 'rag-filter',
    name: 'Ignore Bot Messages',
    type: 'n8n-nodes-base.if',
    typeVersion: 2.2,
    position: [320, 200],
    parameters: {
      conditions: {
        string: [{ value1: '={{ $json.bot_id }}', operation: 'isEmpty' }],
      },
    },
  },
  {
    id: 'rag-embed',
    name: 'Embed User Question',
    type: '@n8n/n8n-nodes-langchain.embeddingsOpenAi',
    typeVersion: 1.2,
    position: [600, 200],
    parameters: {
      model: 'text-embedding-3-large',
    },
    credentials: {
      openAiApi: { id: 'cred-prod-openai-rag', name: 'Prod OpenAI RAG' },
    },
  },
  {
    id: 'rag-pinecone',
    name: 'Pinecone Vector Search',
    type: '@n8n/n8n-nodes-langchain.vectorStorePinecone',
    typeVersion: 1,
    position: [890, 200],
    parameters: {
      mode: 'load',
      pineconeIndex: 'helpcenter-prod-v3',
      topK: 8,
    },
    credentials: {
      pineconeApi: { id: 'cred-prod-pinecone-us', name: 'Prod Pinecone US-East' },
    },
  },
  {
    id: 'rag-agent',
    name: 'RAG Answer Agent',
    type: '@n8n/n8n-nodes-langchain.agent',
    typeVersion: 1.7,
    position: [1480, 200],
    parameters: {
      promptType: 'define',
      text: '={{ $json.text }}',
      options: {
        systemMessage: [
          'You are Acme Support Assistant answering customer questions inside Slack threads.',
          'Use only the retrieved knowledge base excerpts provided in context.',
          'NEVER guess undocumented billing policies or private account states.',
          'Keep answers concise (under 140 words) and link the matching docs article.',
        ].join('\n'),
      },
    },
  },
  {
    id: 'rag-llm',
    name: 'Claude 3.7 Sonnet',
    type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
    typeVersion: 1.3,
    position: [1480, 410],
    parameters: {
      model: 'claude-3-7-sonnet-20250219',
      options: { temperature: 0.2, maxTokensToSample: 1024 },
    },
    credentials: {
      anthropicApi: { id: 'cred-prod-anthropic', name: 'Prod Anthropic Key' },
    },
  },
  {
    id: 'rag-memory',
    name: 'Thread Window Memory',
    type: '@n8n/n8n-nodes-langchain.memoryPostgresChat',
    typeVersion: 1.3,
    position: [1200, 410],
    parameters: {
      sessionKey: '={{ $json.thread_ts || $json.ts }}',
      contextWindowLength: 6,
    },
    credentials: {
      postgres: { id: 'cred-prod-pg-memory', name: 'Prod Chat Memory DB' },
    },
  },
  {
    id: 'rag-slack-reply',
    name: 'Slack Thread Reply',
    type: 'n8n-nodes-base.slack',
    typeVersion: 2.3,
    position: [1790, 200],
    parameters: {
      channel: '={{ $json.channel }}',
      threadTs: '={{ $json.thread_ts || $json.ts }}',
      text: '={{ $json.output }}',
    },
    credentials: {
      slackApi: { id: 'cred-prod-slack-support', name: 'Prod Support Slack Bot' },
    },
  },
  {
    id: 'rag-telemetry',
    name: 'Log Citation Telemetry',
    type: 'n8n-nodes-base.postgres',
    typeVersion: 2.5,
    position: [2080, 200],
    parameters: {
      operation: 'insert',
      table: 'rag_answer_telemetry',
    },
    credentials: {
      postgres: { id: 'cred-prod-pg-memory', name: 'Prod Chat Memory DB' },
    },
  },
  {
    id: 'rag-ignore',
    name: 'Drop Bot Echo',
    type: 'n8n-nodes-base.noOp',
    typeVersion: 1,
    position: [600, 410],
    parameters: {},
  },
];

const baseWorkflow: N8nWorkflow = {
  id: 'wf-slack-rag-prod',
  name: 'Slack RAG Support Bot',
  active: true,
  versionId: 'v-rag-2026-12-22',
  updatedAt: '2026-12-22T17:10:00.000Z',
  settings: {
    executionOrder: 'v1',
    errorWorkflow: 'wf-prod-error-handler-01',
  },
  nodes: baseNodes,
  connections: {
    'Slack Mention Trigger': {
      main: [[{ node: 'Ignore Bot Messages', type: 'main', index: 0 }]],
    },
    'Ignore Bot Messages': {
      main: [
        [{ node: 'Embed User Question', type: 'main', index: 0 }],
        [{ node: 'Drop Bot Echo', type: 'main', index: 0 }],
      ],
    },
    'Embed User Question': {
      main: [[{ node: 'Pinecone Vector Search', type: 'main', index: 0 }]],
    },
    'Pinecone Vector Search': {
      main: [[{ node: 'RAG Answer Agent', type: 'main', index: 0 }]],
    },
    'Claude 3.7 Sonnet': {
      ai_languageModel: [[{ node: 'RAG Answer Agent', type: 'ai_languageModel', index: 0 }]],
    },
    'Thread Window Memory': {
      ai_memory: [[{ node: 'RAG Answer Agent', type: 'ai_memory', index: 0 }]],
    },
    'RAG Answer Agent': {
      main: [[{ node: 'Slack Thread Reply', type: 'main', index: 0 }]],
    },
    'Slack Thread Reply': {
      main: [[{ node: 'Log Citation Telemetry', type: 'main', index: 0 }]],
    },
  },
};

const movedIds = new Set(['rag-trigger', 'rag-filter', 'rag-embed', 'rag-llm', 'rag-memory']);

const headNodes: N8nNode[] = baseNodes.map((n) => {
  if (movedIds.has(n.id!)) {
    return {
      ...n,
      position: [n.position![0] + 24, n.position![1] + 16] as [number, number],
    };
  }
  if (n.id === 'rag-pinecone') {
    return {
      ...n,
      parameters: {
        ...n.parameters,
        pineconeIndex: 'helpcenter-staging-v4',
        topK: 20,
      },
      credentials: {
        pineconeApi: { id: 'cred-staging-pinecone-us', name: 'Staging Pinecone Sandbox' },
      },
    };
  }
  if (n.id === 'rag-agent') {
    return {
      ...n,
      parameters: {
        ...n.parameters,
        options: {
          systemMessage: [
            'You are Acme Support Assistant answering customer questions inside Slack threads.',
            'Use only the top-3 reranked knowledge base excerpts provided in context.',
            'NEVER guess undocumented billing policies or private account states.',
            'Cite each chunk inline using [doc_id] and include confidence_score (0.0-1.0).',
            'If top reranker relevance < 0.72, reply with an escalation tag for @support-oncall.',
            'Keep answers concise (under 140 words) and link the matching docs article.',
          ].join('\n'),
        },
      },
    };
  }
  if (n.id === 'rag-slack-reply') {
    return {
      ...n,
      credentials: {
        slackApi: { id: 'cred-dev-slack-support', name: 'Dev Support Slack Bot' },
      },
    };
  }
  return n;
});

headNodes.push({
  id: 'rag-reranker',
  name: 'Cohere Reranker',
  type: 'n8n-nodes-base.httpRequest',
  typeVersion: 4.2,
  position: [1185, 200],
  parameters: {
    method: 'POST',
    url: 'https://api.cohere.com/v2/rerank',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ model: "rerank-v3.5", top_n: 3, query: $json.question, documents: $json.matches }) }}',
    options: { timeout: 6000 },
  },
  credentials: {
    httpHeaderAuth: { id: 'cred-staging-cohere', name: 'Staging Cohere API' },
  },
});

const headWorkflow: N8nWorkflow = {
  ...baseWorkflow,
  versionId: 'v-rag-2026-12-31-rerank',
  updatedAt: '2026-12-31T10:55:00.000Z',
  nodes: headNodes,
  connections: {
    ...baseWorkflow.connections,
    'Pinecone Vector Search': {
      main: [[{ node: 'Cohere Reranker', type: 'main', index: 0 }]],
    },
    'Cohere Reranker': {
      main: [[{ node: 'RAG Answer Agent', type: 'main', index: 0 }]],
    },
  },
};

export const slackRagSupportSample: WorkflowSample = {
  id: 'slack-rag-support',
  title: 'Slack RAG Support Bot',
  subtitle: 'Inserted Cohere Reranker + edge rewiring + cross-environment Credential ID mismatch',
  badge: 'Reranker + Creds',
  base: baseWorkflow,
  head: headWorkflow,
  defaultProdPlanHints: {
    errorWorkflow: 'wf-prod-error-handler-01',
    credentialTargets: {
      'cred-staging-pinecone-us': {
        targetId: 'cred-prod-pinecone-us',
        targetName: 'Prod Pinecone US-East',
      },
      'cred-dev-slack-support': {
        targetId: 'cred-prod-slack-support',
        targetName: 'Prod Support Slack Bot',
      },
      'cred-staging-cohere': {
        targetId: 'cred-prod-cohere-api',
        targetName: 'Prod Cohere Rerank Key',
      },
    },
  },
};
