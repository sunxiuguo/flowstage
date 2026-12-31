import { aiLeadQualifierSample } from './aiLeadQualifier';
import { shopifyErpSyncSample } from './shopifyErpSync';
import { slackRagSupportSample } from './slackRagSupport';
import type { WorkflowSample } from '../core/types';

export const WORKFLOW_SAMPLES: WorkflowSample[] = [
  aiLeadQualifierSample,
  shopifyErpSyncSample,
  slackRagSupportSample,
];

export { aiLeadQualifierSample, shopifyErpSyncSample, slackRagSupportSample };
