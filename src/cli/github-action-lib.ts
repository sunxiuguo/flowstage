import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  auditWorkflow,
  diffWorkflows,
  formatMarkdownReport,
  isWorkflowObject,
  severityMeetsThreshold,
} from '../core';
import type { AuditSeverity, N8nWorkflow } from '../core';

export const FLOWSTAGE_COMMENT_MARKER = '<!-- flowstage-diff-report -->';
export const WORKING_TREE_SENTINEL = 'WORKING_TREE';

export interface GitHubEventPayload {
  pull_request?: {
    number?: number;
    base?: {
      sha?: string;
      ref?: string;
    };
  };
}

export function getInput(
  name: string,
  fallback = '',
  env: NodeJS.ProcessEnv = process.env,
): string {
  const altKey = `INPUT_${name.toUpperCase()}`;
  const key = `INPUT_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  const raw = env[altKey] ?? env[key];
  if (raw !== undefined && raw.trim().length > 0) {
    return raw.trim();
  }
  return fallback.trim();
}

export function neutralizeWorkflowCommands(text: string): string {
  return text.replace(/(^|\r?\n)([ \t]*)::/g, '$1$2[escaped-cmd]::');
}

export function setOutput(
  name: string,
  value: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const outFile = env.GITHUB_OUTPUT;
  if (!outFile) return;
  if (value.includes('\n')) {
    const delim = `FLOWSTAGE_EOF_${Date.now()}`;
    appendFileSync(outFile, `${name}<<${delim}\n${value}\n${delim}\n`);
  } else {
    appendFileSync(outFile, `${name}=${value}\n`);
  }
}

function runGitRaw(args: string[], cwd?: string): string {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
  });
}

export function verifyGitCommitRef(ref: string, cwd?: string): boolean {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('-') || /[\0\r\n]/.test(trimmed)) {
    return false;
  }
  try {
    runGitRaw(['rev-parse', '--verify', '--quiet', `${trimmed}^{commit}`], cwd);
    return true;
  } catch {
    return false;
  }
}

export function readEventPayload(eventPath?: string): GitHubEventPayload | null {
  if (!eventPath || !existsSync(eventPath)) return null;
  try {
    return JSON.parse(readFileSync(eventPath, 'utf8')) as GitHubEventPayload;
  } catch {
    return null;
  }
}

/**
 * Resolves a guaranteed non-empty, valid git base ref.
 * Precedence when `base-ref` input is empty:
 *   1. `pull_request.base.sha` from `GITHUB_EVENT_PATH`
 *   2. `origin/$GITHUB_BASE_REF`
 *   3. `HEAD~1`
 * Throws an Error if no usable base ref can be verified (never returns empty string or `...HEAD`).
 */
export function resolveBaseRef(options: {
  explicitBaseRef?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  eventPayload?: GitHubEventPayload | null;
}): string {
  const env = options.env ?? process.env;
  const cwd = options.cwd;
  const explicit = (options.explicitBaseRef ?? '').trim();

  if (explicit.length > 0) {
    if (!verifyGitCommitRef(explicit, cwd)) {
      throw new Error(
        `Configured base-ref "${explicit}" is invalid or unavailable in git history. Ensure actions/checkout uses fetch-depth: 0.`,
      );
    }
    return explicit;
  }

  const eventPayload =
    options.eventPayload !== undefined
      ? options.eventPayload
      : readEventPayload(env.GITHUB_EVENT_PATH);

  const candidates: string[] = [];
  const prBaseSha = eventPayload?.pull_request?.base?.sha?.trim();
  if (prBaseSha) candidates.push(prBaseSha);

  const ghBaseRef = env.GITHUB_BASE_REF?.trim();
  if (ghBaseRef) candidates.push(`origin/${ghBaseRef}`);

  candidates.push('HEAD~1');

  const uniqueCandidates = Array.from(new Set(candidates));
  for (const candidate of uniqueCandidates) {
    if (verifyGitCommitRef(candidate, cwd)) {
      return candidate;
    }
  }

  throw new Error(
    `Unable to resolve a valid base-ref for FlowStage diff (tried: ${uniqueCandidates.join(', ')}). Ensure actions/checkout uses fetch-depth: 0 or pass base-ref explicitly.`,
  );
}

export function resolveHeadRef(rawHeadRef: string, cwd?: string): string {
  const trimmed = rawHeadRef.trim() || 'HEAD';
  if (trimmed === WORKING_TREE_SENTINEL) {
    return WORKING_TREE_SENTINEL;
  }
  if (!verifyGitCommitRef(trimmed, cwd)) {
    throw new Error(
      `Configured head-ref "${trimmed}" is invalid or unavailable in git history.`,
    );
  }
  return trimmed;
}

export function parseNullSeparatedJsonPaths(rawOutput: string): string[] {
  return rawOutput
    .split('\0')
    .filter((entry) => entry.length > 0 && entry.endsWith('.json'));
}

/**
 * Lists changed `.json` workflow files using NUL-delimited `-z` output
 * so UTF-8/Chinese paths and filenames containing spaces are preserved verbatim.
 */
export function listChangedJsonFiles(
  baseRef: string,
  headRef: string,
  workflowDir = '',
  cwd?: string,
): string[] {
  if (!baseRef || baseRef.startsWith('-')) {
    throw new Error(`Invalid baseRef "${baseRef}".`);
  }
  const cleanDir = workflowDir.trim();
  if (cleanDir.startsWith('-')) {
    throw new Error(`Invalid workflow-dir "${cleanDir}".`);
  }

  if (headRef === WORKING_TREE_SENTINEL) {
    const args = ['diff', '--name-only', '-z', '--diff-filter=ACMRT', baseRef];
    if (cleanDir) args.push('--', cleanDir);
    return parseNullSeparatedJsonPaths(runGitRaw(args, cwd));
  }

  const threeDotArgs = [
    'diff',
    '--name-only',
    '-z',
    '--diff-filter=ACMRT',
    `${baseRef}...${headRef}`,
  ];
  if (cleanDir) threeDotArgs.push('--', cleanDir);

  try {
    return parseNullSeparatedJsonPaths(runGitRaw(threeDotArgs, cwd));
  } catch {
    const twoDotArgs = [
      'diff',
      '--name-only',
      '-z',
      '--diff-filter=ACMRT',
      `${baseRef}..${headRef}`,
    ];
    if (cleanDir) twoDotArgs.push('--', cleanDir);
    return parseNullSeparatedJsonPaths(runGitRaw(twoDotArgs, cwd));
  }
}

export function tryReadGitFile(
  ref: string,
  filePath: string,
  cwd?: string,
): N8nWorkflow | null {
  try {
    const raw = runGitRaw(['show', `${ref}:${filePath}`], cwd);
    const parsed: unknown = JSON.parse(raw);
    return isWorkflowObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function tryReadLocalFile(filePath: string, cwd?: string): N8nWorkflow | null {
  try {
    const fullPath = cwd ? resolve(cwd, filePath) : filePath;
    if (!existsSync(fullPath)) return null;
    const raw = readFileSync(fullPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return isWorkflowObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export interface UpsertPrCommentOptions {
  fetchImpl?: typeof fetch;
  allowedAuthors?: string[];
  maxPages?: number;
}

/**
 * Paginates all PR issue comments (`per_page=100`) and updates ONLY an existing
 * comment authored by `github-actions[bot]` or the authenticated token owner
 * that contains the FlowStage marker. Never overwrites another user's comment.
 */
export async function upsertPrComment(
  token: string,
  repo: string,
  prNumber: number,
  body: string,
  options?: UpsertPrCommentOptions,
): Promise<{ action: 'updated' | 'created'; commentId?: number }> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const maxPages = options?.maxPages ?? 50;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    'User-Agent': 'flowstage-action',
  };

  const allowedAuthors = new Set<string>(
    (options?.allowedAuthors ?? ['github-actions[bot]']).map((a) => a.toLowerCase()),
  );

  // Discover token owner login when token is a user PAT / app with /user access
  if (!options?.allowedAuthors) {
    try {
      const userRes = await fetchFn('https://api.github.com/user', { headers });
      if (userRes.ok) {
        const userJson = (await userRes.json()) as { login?: string };
        if (typeof userJson.login === 'string' && userJson.login.trim().length > 0) {
          allowedAuthors.add(userJson.login.trim().toLowerCase());
        }
      }
    } catch {
      // Expected for installation GITHUB_TOKEN (403) or network restriction; keep github-actions[bot]
    }
  }

  let existingId: number | undefined;
  for (let page = 1; page <= maxPages; page += 1) {
    const listUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`;
    const listRes = await fetchFn(listUrl, { headers });
    if (!listRes.ok) {
      throw new Error(`Failed to list PR comments (page ${page}, status ${listRes.status})`);
    }
    const comments = (await listRes.json()) as Array<{
      id: number;
      body?: string;
      user?: { login?: string };
    }>;

    const match = comments.find((c) => {
      const login = c.user?.login?.toLowerCase();
      return (
        typeof c.body === 'string' &&
        c.body.includes(FLOWSTAGE_COMMENT_MARKER) &&
        typeof login === 'string' &&
        allowedAuthors.has(login)
      );
    });

    if (match) {
      existingId = match.id;
      break;
    }

    if (comments.length < 100) {
      break;
    }
  }

  if (existingId !== undefined) {
    const patchUrl = `https://api.github.com/repos/${repo}/issues/comments/${existingId}`;
    const patchRes = await fetchFn(patchUrl, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ body }),
    });
    if (!patchRes.ok) {
      throw new Error(`Failed to update PR comment (${patchRes.status})`);
    }
    return { action: 'updated', commentId: existingId };
  }

  const createUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/comments`;
  const createRes = await fetchFn(createUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ body }),
  });
  if (!createRes.ok) {
    throw new Error(`Failed to create PR comment (${createRes.status})`);
  }
  const created = (await createRes.json().catch(() => ({}))) as { id?: number };
  return { action: 'created', commentId: created.id };
}

export interface ActionRunResult {
  baseRef: string;
  headRef: string;
  changedFiles: string[];
  processedCount: number;
  totalCritical: number;
  totalHigh: number;
  totalFindings: number;
  shouldBlock: boolean;
  finalMarkdown: string;
}

export async function runGithubAction(options?: {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  fetchImpl?: typeof fetch;
  writeStdout?: (text: string) => void;
  writeStderr?: (text: string) => void;
}): Promise<ActionRunResult> {
  const env = options?.env ?? process.env;
  const cwd = options?.cwd;
  const writeStdout = options?.writeStdout ?? ((t: string) => process.stdout.write(t));
  const writeStderr = options?.writeStderr ?? ((t: string) => process.stderr.write(t));

  const eventPayload = readEventPayload(env.GITHUB_EVENT_PATH);
  const explicitBaseRef = getInput('base-ref', '', env);
  const baseRef = resolveBaseRef({ explicitBaseRef, env, cwd, eventPayload });
  const headRef = resolveHeadRef(getInput('head-ref', 'HEAD', env), cwd);
  const workflowDir = getInput('workflow-dir', '', env);
  const failOnRaw = getInput('fail-on-severity', 'critical', env).toLowerCase();
  const failOn: AuditSeverity | 'none' =
    failOnRaw === 'critical' ||
    failOnRaw === 'high' ||
    failOnRaw === 'medium' ||
    failOnRaw === 'low' ||
    failOnRaw === 'none'
      ? failOnRaw
      : 'critical';
  const commentPr = getInput('comment-pr', 'true', env).toLowerCase() === 'true';
  const githubToken = getInput('github-token', env.GITHUB_TOKEN ?? '', env);

  const changedFiles = listChangedJsonFiles(baseRef, headRef, workflowDir, cwd);

  const reports: string[] = [];
  let totalCritical = 0;
  let totalHigh = 0;
  let totalFindings = 0;
  let shouldBlock = false;
  let processedCount = 0;

  const emptyWf: N8nWorkflow = { name: 'New Workflow', nodes: [], connections: {} };

  for (const file of changedFiles) {
    const baseWf = tryReadGitFile(baseRef, file, cwd);
    // Strictly read headRef commit unless explicitly targeting WORKING_TREE
    const headWf =
      headRef === WORKING_TREE_SENTINEL
        ? tryReadLocalFile(file, cwd)
        : tryReadGitFile(headRef, file, cwd);

    if (!baseWf && !headWf) continue;

    processedCount += 1;
    const diff = diffWorkflows(baseWf ?? emptyWf, headWf ?? emptyWf);
    const audit = auditWorkflow(headWf ?? emptyWf, diff, baseWf ?? undefined);

    totalCritical += audit.summary.critical;
    totalHigh += audit.summary.high;
    totalFindings += audit.summary.total;
    if (audit.findings.some((f) => severityMeetsThreshold(f.severity, failOn))) {
      shouldBlock = true;
    }

    reports.push(
      formatMarkdownReport(diff, audit, {
        filePath: file,
        includeMarker: false,
      }),
    );
  }

  const finalMarkdown =
    processedCount === 0
      ? `${FLOWSTAGE_COMMENT_MARKER}\n## FlowStage: No n8n workflow JSON changes detected.`
      : `${FLOWSTAGE_COMMENT_MARKER}\n${reports.join('\n\n')}`;

  setOutput('workflows_checked', String(processedCount), env);
  setOutput('critical_count', String(totalCritical), env);
  setOutput('high_count', String(totalHigh), env);
  setOutput('total_findings', String(totalFindings), env);
  setOutput('blocked', String(shouldBlock), env);

  // Write full Markdown report ONLY to GITHUB_STEP_SUMMARY (never raw Markdown to stdout!)
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, `${finalMarkdown}\n`);
  }

  // Emit only structured numeric statistics to stdout to eliminate GitHub workflow command injection
  writeStdout(
    `FlowStage completed: workflows_checked=${processedCount} critical=${totalCritical} high=${totalHigh} total_findings=${totalFindings} blocked=${shouldBlock}\n`,
  );

  // Upsert PR comment if running inside pull_request event
  if (commentPr && githubToken && eventPayload?.pull_request?.number && env.GITHUB_REPOSITORY) {
    try {
      await upsertPrComment(
        githubToken,
        env.GITHUB_REPOSITORY,
        eventPayload.pull_request.number,
        finalMarkdown,
        { fetchImpl: options?.fetchImpl },
      );
    } catch (err) {
      const msg = neutralizeWorkflowCommands(err instanceof Error ? err.message : String(err));
      writeStderr(`flowstage-action warning: PR comment skipped (${msg})\n`);
    }
  }

  if (shouldBlock) {
    writeStderr(
      `FlowStage Security Gate blocked merge: findings met or exceeded "${failOn}" severity threshold.\n`,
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
    finalMarkdown,
  };
}
