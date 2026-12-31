export interface N8nCredentialRef {
  id?: string;
  name: string;
}

export interface N8nNode {
  id?: string;
  name: string;
  type: string;
  typeVersion?: number;
  position?: [number, number];
  parameters?: Record<string, unknown>;
  credentials?: Record<string, N8nCredentialRef>;
  disabled?: boolean;
  notes?: string;
  notesInFlow?: boolean;
  webhookId?: string;
  retryOnFail?: boolean;
  maxTries?: number;
  continueOnFail?: boolean;
  onError?: string;
  [key: string]: unknown;
}

export interface N8nConnectionEndpoint {
  node: string;
  type: string;
  index: number;
}

export type N8nConnections = Record<
  string,
  Record<string, Array<Array<N8nConnectionEndpoint> | null>>
>;

export interface N8nWorkflowSettings {
  executionOrder?: string;
  errorWorkflow?: string;
  saveDataErrorExecution?: string;
  saveDataSuccessExecution?: string;
  saveManualExecutions?: boolean;
  timezone?: string;
  callerPolicy?: string;
  [key: string]: unknown;
}

export interface N8nWorkflow {
  id?: string;
  name?: string;
  active?: boolean;
  nodes: N8nNode[];
  connections: N8nConnections;
  settings?: N8nWorkflowSettings;
  pinData?: Record<string, unknown>;
  staticData?: Record<string, unknown> | null;
  meta?: Record<string, unknown>;
  versionId?: string;
  updatedAt?: string;
  createdAt?: string;
  tags?: Array<string | { id?: string; name: string }>;
  triggerCount?: number;
  [key: string]: unknown;
}

export type NodeDiffStatus =
  | 'added'
  | 'removed'
  | 'modified'
  | 'moved_only'
  | 'unchanged';

export type ChangeCategory =
  | 'prompt'
  | 'code'
  | 'params'
  | 'credentials'
  | 'config'
  | 'renamed';

export interface LineDiffEntry {
  type: 'context' | 'add' | 'remove';
  oldLine?: number;
  newLine?: number;
  content: string;
}

export interface TextBlockDiff {
  id: string;
  label: string;
  fieldPath: string;
  kind: 'prompt' | 'code' | 'json';
  language: 'markdown' | 'javascript' | 'python' | 'json' | 'text';
  addedLines: number;
  removedLines: number;
  lines: LineDiffEntry[];
}

export interface CredentialChange {
  credType: string;
  status: 'added' | 'removed' | 'modified';
  before?: N8nCredentialRef;
  after?: N8nCredentialRef;
}

export interface NodeDiff {
  key: string;
  id: string;
  name: string;
  previousName?: string;
  type: string;
  status: NodeDiffStatus;
  categories: ChangeCategory[];
  baseNode?: N8nNode;
  headNode?: N8nNode;
  position: [number, number];
  positionDelta?: { dx: number; dy: number };
  textDiffs: TextBlockDiff[];
  credentialChanges: CredentialChange[];
  summary: string;
}

export interface EdgeDiff {
  id: string;
  sourceKey: string;
  sourceName: string;
  targetKey: string;
  targetName: string;
  connectionType: string;
  sourceIndex: number;
  targetIndex: number;
  status: 'added' | 'removed' | 'unchanged';
}

export interface WorkflowSettingDiff {
  field: string;
  before: unknown;
  after: unknown;
}

export interface WorkflowDiffSummary {
  totalNodes: number;
  addedNodes: number;
  removedNodes: number;
  modifiedNodes: number;
  movedOnlyNodes: number;
  unchangedNodes: number;
  addedEdges: number;
  removedEdges: number;
  settingChanges: number;
  rawJsonChangedLines: number;
  semanticChangedLines: number;
  noiseReductionPercent: number;
}

export interface WorkflowDiffResult {
  workflowName: string;
  baseName: string;
  headName: string;
  nodes: NodeDiff[];
  edges: EdgeDiff[];
  settingDiffs: WorkflowSettingDiff[];
  summary: WorkflowDiffSummary;
}

export type AuditSeverity = 'critical' | 'high' | 'medium' | 'low';

export type AuditRuleId =
  | 'FS-SEC-001'
  | 'FS-SEC-002'
  | 'FS-SEC-003'
  | 'FS-SEC-004'
  | 'FS-REL-005'
  | 'FS-SEC-006'
  | 'FS-OPS-007'
  | 'FS-SEC-008'
  | 'FS-AI-009'
  | 'FS-REL-010';

export interface SecurityFinding {
  id: string;
  ruleId: AuditRuleId;
  severity: AuditSeverity;
  title: string;
  description: string;
  remediation: string;
  nodeKey?: string;
  nodeName?: string;
  fieldPath?: string;
  matchedSnippet?: string;
  introducedInDiff: boolean;
}

export interface AuditSummary {
  total: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  introducedCount: number;
  verdict: 'blocked' | 'warning' | 'passed';
}

export interface AuditResult {
  findings: SecurityFinding[];
  summary: AuditSummary;
}

export interface CredentialSurfaceItem {
  surfaceId: string;
  credType: string;
  currentId: string;
  currentName: string;
  usedByNodes: string[];
  looksNonProd: boolean;
}

export interface WebhookSurfaceItem {
  nodeKey: string;
  nodeName: string;
  path: string;
  httpMethod: string;
  authentication: string;
  webhookId?: string;
  isUnauthenticated: boolean;
  missingAuthCredential: boolean;
  authCredentialId?: string;
  authCredentialName?: string;
}

export interface EndpointSurfaceItem {
  surfaceId: string;
  nodeKey: string;
  nodeName: string;
  fieldPath: string;
  url: string;
  isNonProd: boolean;
  suggestedProdUrl: string;
}

export interface SecretSurfaceItem {
  surfaceId: string;
  nodeKey: string;
  nodeName: string;
  fieldPath: string;
  redactedPreview: string;
  suggestedEnvVar: string;
  manualRequired: boolean;
  manualReason?: string;
}

export interface PromotionSurface {
  workflowName: string;
  active: boolean;
  errorWorkflow: string;
  hasPinData: boolean;
  credentials: CredentialSurfaceItem[];
  webhooks: WebhookSurfaceItem[];
  endpoints: EndpointSurfaceItem[];
  secrets: SecretSurfaceItem[];
}

export interface PromotionPlan {
  workflowName: string;
  active: boolean;
  errorWorkflow: string;
  stripPinData: boolean;
  credentials: Record<string, { targetId: string; targetName: string }>;
  webhooks: Record<
    string,
    {
      targetPath: string;
      enforceAuth: boolean;
      authCredentialId?: string;
      authCredentialName?: string;
    }
  >;
  endpoints: Record<string, { targetUrl: string }>;
  secrets: Record<
    string,
    {
      replaceWithEnv: boolean;
      envVarName: string;
      manualRequired?: boolean;
    }
  >;
}

export interface N8nWritableWorkflowPayload {
  name: string;
  nodes: N8nNode[];
  connections: N8nConnections;
  settings: N8nWorkflowSettings;
  staticData?: Record<string, unknown> | null;
}

export interface PromotionResult {
  prodWorkflow: N8nWorkflow;
  prodApiPayload: N8nWritableWorkflowPayload;
  changesApplied: number;
  diffFromStaging: WorkflowDiffResult;
  diffFromBase?: WorkflowDiffResult;
  postAudit: AuditResult;
}

export interface DeployScripts {
  deployBash: string;
  rollbackBash: string;
}

export interface WorkflowSample {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  base: N8nWorkflow;
  head: N8nWorkflow;
  defaultProdPlanHints?: {
    errorWorkflow: string;
    credentialTargets: Record<string, { targetId: string; targetName: string }>;
    webhookCredentials?: Record<string, { targetId: string; targetName: string }>;
  };
}
