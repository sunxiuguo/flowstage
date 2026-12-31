import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FLOWSTAGE_COMMENT_MARKER,
  WORKING_TREE_SENTINEL,
  getInput,
  listChangedJsonFiles,
  resolveBaseRef,
  runGithubAction,
  upsertPrComment,
} from '../github-action-lib';
import type { N8nWorkflow } from '../../core/types';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function initTempGitRepo(): string {
  const dir = createTempDir('flowstage-git-');
  git(dir, ['init']);
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  git(dir, ['config', 'user.email', 'test@example.invalid']);
  git(dir, ['config', 'user.name', 'FlowStage Test']);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('GitHub Action base-ref resolution, Chinese paths, head-ref fidelity & command-injection protection', () => {
  it('treats empty INPUT_BASE-REF="" as unset and resolves pull_request.base.sha -> origin/$GITHUB_BASE_REF -> HEAD~1, failing cleanly when unavailable', () => {
    expect(getInput('base-ref', 'HEAD~1', { 'INPUT_BASE-REF': '' })).toBe('HEAD~1');
    expect(getInput('base-ref', 'HEAD~1', { INPUT_BASE_REF: '   ' })).toBe('HEAD~1');
    expect(getInput('base-ref', 'HEAD~1', { 'INPUT_BASE-REF': 'abc123' })).toBe('abc123');

    const repo = initTempGitRepo();
    writeFileSync(join(repo, 'a.txt'), 'v1\n');
    git(repo, ['add', 'a.txt']);
    git(repo, ['commit', '-m', 'c1']);
    const sha1 = git(repo, ['rev-parse', 'HEAD']);

    // Single-commit repo with no event SHA and no origin/main MUST throw (never silently exit 0 or produce ...HEAD)
    expect(() => resolveBaseRef({ explicitBaseRef: '', env: {}, cwd: repo })).toThrow(
      /Unable to resolve a valid base-ref/,
    );

    // Explicit invalid ref MUST throw
    expect(() =>
      resolveBaseRef({ explicitBaseRef: 'nonexistent-ref', env: {}, cwd: repo }),
    ).toThrow(/invalid or unavailable/i);

    // Add second commit
    writeFileSync(join(repo, 'a.txt'), 'v2\n');
    git(repo, ['add', 'a.txt']);
    git(repo, ['commit', '-m', 'c2']);
    const sha2 = git(repo, ['rev-parse', 'HEAD']);

    // Add third commit so sha1 != HEAD~1
    writeFileSync(join(repo, 'a.txt'), 'v3\n');
    git(repo, ['add', 'a.txt']);
    git(repo, ['commit', '-m', 'c3']);

    // Priority 1: pull_request.base.sha from GITHUB_EVENT_PATH
    const eventPath = join(repo, 'event.json');
    writeFileSync(eventPath, JSON.stringify({ pull_request: { base: { sha: sha1 } } }));
    expect(
      resolveBaseRef({
        explicitBaseRef: '',
        env: { GITHUB_EVENT_PATH: eventPath },
        cwd: repo,
      }),
    ).toBe(sha1);

    // Priority 2: origin/$GITHUB_BASE_REF when event SHA is absent
    git(repo, ['update-ref', 'refs/remotes/origin/main', sha2]);
    expect(
      resolveBaseRef({
        explicitBaseRef: '',
        env: { GITHUB_BASE_REF: 'main' },
        cwd: repo,
      }),
    ).toBe('origin/main');

    // Priority 3: HEAD~1 fallback when neither event SHA nor origin/$GITHUB_BASE_REF is set
    expect(resolveBaseRef({ explicitBaseRef: '', env: {}, cwd: repo })).toBe('HEAD~1');
  });

  it('handles Chinese + space workflow paths via -z, strictly reads head-ref commit, and keeps raw Markdown off stdout', async () => {
    const repo = initTempGitRepo();
    mkdirSync(join(repo, 'workflows'), { recursive: true });
    const relPath = 'workflows/销售线索 审批流.json';

    const baseWf: N8nWorkflow = {
      name: '::set-env name=EVIL::1\n::add-mask::secret',
      settings: { errorWorkflow: 'wf-prod-err' },
      nodes: [
        {
          id: 'n1',
          name: 'Start',
          type: 'n8n-nodes-base.noOp',
          parameters: {},
        },
      ],
      connections: {},
    };
    writeFileSync(join(repo, relPath), JSON.stringify(baseWf, null, 2));
    git(repo, ['add', relPath]);
    git(repo, ['commit', '-m', 'base workflow']);
    const baseSha = git(repo, ['rev-parse', 'HEAD']);

    // Commit a clean HEAD change (adds a safe node)
    const headWf: N8nWorkflow = {
      ...baseWf,
      nodes: [
        ...baseWf.nodes,
        {
          id: 'n2',
          name: '::error::InjectedNode',
          type: 'n8n-nodes-base.set',
          parameters: { status: 'ok' },
        },
      ],
    };
    writeFileSync(join(repo, relPath), JSON.stringify(headWf, null, 2));
    git(repo, ['add', relPath]);
    git(repo, ['commit', '-m', 'head workflow']);

    // Now write a dirty WORKING_TREE change containing a leaked key
    const dirtyWf: N8nWorkflow = {
      ...headWf,
      nodes: [
        ...headWf.nodes,
        {
          id: 'n3',
          name: 'Dirty Working Tree Leak',
          type: 'n8n-nodes-base.httpRequest',
          parameters: {
            headerParameters: {
              parameters: [
                { name: 'Authorization', value: ['Bearer ', 'sk', '_live_DirtyWorkingTreeKey12345678'].join('') },
              ],
            },
          },
        },
      ],
    };
    writeFileSync(join(repo, relPath), JSON.stringify(dirtyWf, null, 2));

    // Confirm NUL-delimited path listing finds the Chinese + space filename
    const files = listChangedJsonFiles(baseSha, 'HEAD', 'workflows', repo);
    expect(files).toEqual([relPath]);

    const eventPath = join(repo, 'event.json');
    const summaryPath = join(repo, 'step-summary.md');
    writeFileSync(eventPath, JSON.stringify({ pull_request: { base: { sha: baseSha } } }));

    // Run against HEAD (default): MUST ignore dirty working tree leak and MUST NOT print workflow commands to stdout
    let stdoutBuf = '';
    const headRun = await runGithubAction({
      cwd: repo,
      env: {
        'INPUT_BASE-REF': '',
        'INPUT_HEAD-REF': 'HEAD',
        'INPUT_WORKFLOW-DIR': 'workflows',
        'INPUT_FAIL-ON-SEVERITY': 'critical',
        'INPUT_COMMENT-PR': 'false',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_STEP_SUMMARY: summaryPath,
      },
      writeStdout: (chunk) => {
        stdoutBuf += chunk;
      },
      writeStderr: () => {},
    });

    expect(headRun.baseRef).toBe(baseSha);
    expect(headRun.processedCount).toBe(1);
    expect(headRun.totalCritical).toBe(0);
    expect(headRun.shouldBlock).toBe(false);
    expect(stdoutBuf).toContain('workflows_checked=1');
    expect(stdoutBuf).not.toContain('::set-env');
    expect(stdoutBuf).not.toContain('::add-mask');
    expect(stdoutBuf).not.toContain('::error::');
    expect(readFileSync(summaryPath, 'utf8')).toContain(relPath);

    // Run explicitly against WORKING_TREE: MUST pick up the uncommitted dirty leak!
    const wtRun = await runGithubAction({
      cwd: repo,
      env: {
        'INPUT_BASE-REF': baseSha,
        'INPUT_HEAD-REF': WORKING_TREE_SENTINEL,
        'INPUT_WORKFLOW-DIR': 'workflows',
        'INPUT_FAIL-ON-SEVERITY': 'critical',
        'INPUT_COMMENT-PR': 'false',
      },
      writeStdout: () => {},
      writeStderr: () => {},
    });
    expect(wtRun.processedCount).toBe(1);
    expect(wtRun.totalCritical).toBe(1);
    expect(wtRun.shouldBlock).toBe(true);
    // And even in the generated Markdown report, the leaked key must be redacted
    expect(wtRun.finalMarkdown).not.toContain('DirtyWorkingTreeKey12345678');
  });

  it('paginates PR comments and never overwrites a third-party comment carrying the sticky marker', async () => {
    const calls: Array<{ url: string; method: string }> = [];

    // Scenario A: Page 1 (100 comments) contains an attacker's spoofed marker; Page 2 has github-actions[bot]
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      body: i === 5 ? `${FLOWSTAGE_COMMENT_MARKER}\nspoofed by attacker` : `comment ${i}`,
      user: { login: i === 5 ? 'random-contributor' : 'someone' },
    }));
    const page2 = [
      {
        id: 205,
        body: `${FLOWSTAGE_COMMENT_MARKER}\nold bot report`,
        user: { login: 'github-actions[bot]' },
      },
    ];

    const mockFetchA = (async (urlInput: string | URL | Request, init?: RequestInit) => {
      const url = String(urlInput);
      const parsedUrl = new URL(url);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (parsedUrl.pathname.endsWith('/user')) {
        return new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 });
      }
      if (method === 'GET' && parsedUrl.searchParams.get('page') === '1') {
        return new Response(JSON.stringify(page1), { status: 200 });
      }
      if (method === 'GET' && parsedUrl.searchParams.get('page') === '2') {
        return new Response(JSON.stringify(page2), { status: 200 });
      }
      if (method === 'PATCH' && parsedUrl.pathname.endsWith('/issues/comments/205')) {
        return new Response(JSON.stringify({ id: 205 }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    }) as unknown as typeof fetch;

    const resA = await upsertPrComment('tok', 'sunxiuguo/flowstage', 42, `${FLOWSTAGE_COMMENT_MARKER}\nnew`, {
      fetchImpl: mockFetchA,
    });
    expect(resA).toEqual({ action: 'updated', commentId: 205 });
    expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/comments/6'))).toBe(false);

    // Scenario B: Only an external user posted the marker -> MUST create a new comment, never hijack theirs
    const callsB: Array<{ url: string; method: string }> = [];
    const mockFetchB = (async (urlInput: string | URL | Request, init?: RequestInit) => {
      const url = String(urlInput);
      const parsedUrl = new URL(url);
      const method = init?.method ?? 'GET';
      callsB.push({ url, method });
      if (parsedUrl.pathname.endsWith('/user')) {
        return new Response(JSON.stringify({ login: 'my-ci-bot' }), { status: 200 });
      }
      if (method === 'GET' && parsedUrl.searchParams.get('page') === '1') {
        return new Response(
          JSON.stringify([
            {
              id: 77,
              body: `${FLOWSTAGE_COMMENT_MARKER}\nhijack attempt`,
              user: { login: 'external-attacker' },
            },
          ]),
          { status: 200 },
        );
      }
      if (method === 'POST' && parsedUrl.pathname.endsWith('/issues/42/comments')) {
        return new Response(JSON.stringify({ id: 999 }), { status: 201 });
      }
      return new Response('unexpected', { status: 500 });
    }) as unknown as typeof fetch;

    const resB = await upsertPrComment('tok', 'sunxiuguo/flowstage', 42, `${FLOWSTAGE_COMMENT_MARKER}\nnew`, {
      fetchImpl: mockFetchB,
    });
    expect(resB).toEqual({ action: 'created', commentId: 999 });
    expect(callsB.some((c) => c.method === 'PATCH')).toBe(false);
  });
});

describe('CLI Large JSON Pipe Output (No Truncation)', () => {
  it('flushes 250KB+ JSON output completely over stdout pipe without truncation', async () => {
    const dir = createTempDir('flowstage-cli-');
    const bigPayload = 'X'.repeat(1600);

    const makeLargeWorkflow = (suffix: string): N8nWorkflow => ({
      name: 'Large Pipe Benchmark Workflow',
      settings: { errorWorkflow: 'wf-prod-err' },
      nodes: Array.from({ length: 180 }, (_, idx) => ({
        id: `node-${idx}`,
        name: `Step ${idx}`,
        type: 'n8n-nodes-base.set',
        position: [idx * 10, 100] as [number, number],
        parameters: {
          blob: `${bigPayload}-${idx}-${idx === 0 ? suffix : 'same'}`,
        },
      })),
      connections: {},
    });

    const baseFile = join(dir, 'large-base.json');
    const headFile = join(dir, 'large-head.json');
    writeFileSync(baseFile, JSON.stringify(makeLargeWorkflow('base-v1')));
    writeFileSync(headFile, JSON.stringify(makeLargeWorkflow('head-v2')));

    const cliEntry = resolve(process.cwd(), 'cli/flowstage.mjs');

    const { code, stdout, stderr } = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolvePromise, rejectPromise) => {
      const child = spawn(
        process.execPath,
        [cliEntry, 'diff', baseFile, headFile, '--format', 'json'],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
      child.on('error', rejectPromise);
      child.on('close', (exitCode) => {
        resolvePromise({
          code: exitCode,
          stdout: Buffer.concat(outChunks).toString('utf8'),
          stderr: Buffer.concat(errChunks).toString('utf8'),
        });
      });
    });

    expect(stderr).toBe('');
    expect(code).toBe(0);
    expect(Buffer.byteLength(stdout, 'utf8')).toBeGreaterThan(250_000);
    const parsed = JSON.parse(stdout) as {
      diff: { summary: { totalNodes: number; modifiedNodes: number } };
      audit: { summary: { verdict: string } };
    };
    expect(parsed.diff.summary.totalNodes).toBe(180);
    expect(parsed.diff.summary.modifiedNodes).toBe(1);
    expect(parsed.audit.summary.verdict).toBe('passed');
  });
});
