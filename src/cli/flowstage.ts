import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  auditWorkflow,
  diffWorkflows,
  formatMarkdownReport,
  parseWorkflowJson,
  severityMeetsThreshold,
} from '../core';
import type { AuditSeverity } from '../core';

function printHelp(): void {
  const msg = `FlowStage CLI — Semantic Diff & Security Audit for Self-Hosted n8n Workflows

Usage:
  flowstage diff <base.json> <head.json> [options]
  flowstage audit <workflow.json> [options]

Options:
  --format <markdown|json>              Output format (default: markdown)
  --fail-on <critical|high|medium|none> Exit code 1 if findings >= severity (default: none)
  --no-marker                           Omit <!-- flowstage-diff-report --> HTML marker
  -h, --help                            Show this help message
`;
  process.stdout.write(msg);
}

interface ParsedArgs {
  command?: string;
  positionals: string[];
  format: 'markdown' | 'json';
  failOn: AuditSeverity | 'none';
  includeMarker: boolean;
  help: boolean;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    positionals: [],
    format: 'markdown',
    failOn: 'none',
    includeMarker: true,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      parsed.help = true;
    } else if (arg === '--format' && argv[i + 1]) {
      const val = argv[++i];
      if (val === 'json' || val === 'markdown') parsed.format = val;
      else throw new Error(`Invalid --format value: ${val}. Expected "markdown" or "json".`);
    } else if (arg.startsWith('--format=')) {
      const val = arg.slice('--format='.length);
      if (val === 'json' || val === 'markdown') parsed.format = val;
      else throw new Error(`Invalid --format value: ${val}. Expected "markdown" or "json".`);
    } else if (arg === '--fail-on' && argv[i + 1]) {
      const val = argv[++i];
      if (
        val === 'critical' ||
        val === 'high' ||
        val === 'medium' ||
        val === 'low' ||
        val === 'none'
      ) {
        parsed.failOn = val;
      } else {
        throw new Error(`Invalid --fail-on value: ${val}`);
      }
    } else if (arg.startsWith('--fail-on=')) {
      const val = arg.slice('--fail-on='.length);
      if (
        val === 'critical' ||
        val === 'high' ||
        val === 'medium' ||
        val === 'low' ||
        val === 'none'
      ) {
        parsed.failOn = val;
      } else {
        throw new Error(`Invalid --fail-on value: ${val}`);
      }
    } else if (arg === '--no-marker') {
      parsed.includeMarker = false;
    } else if (!parsed.command) {
      parsed.command = arg;
    } else {
      parsed.positionals.push(arg);
    }
  }
  return parsed;
}

function main(): void {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help || !args.command) {
      printHelp();
      process.exitCode = 0;
      return;
    }

    if (args.command === 'diff') {
      if (args.positionals.length < 2) {
        throw new Error('Usage: flowstage diff <base.json> <head.json> [--format markdown|json]');
      }
      const basePath = resolve(process.cwd(), args.positionals[0]);
      const headPath = resolve(process.cwd(), args.positionals[1]);
      const baseWf = parseWorkflowJson(readFileSync(basePath, 'utf8'), args.positionals[0]);
      const headWf = parseWorkflowJson(readFileSync(headPath, 'utf8'), args.positionals[1]);

      const diff = diffWorkflows(baseWf, headWf);
      const audit = auditWorkflow(headWf, diff, baseWf);

      if (args.format === 'json') {
        process.stdout.write(`${JSON.stringify({ diff, audit }, null, 2)}\n`);
      } else {
        const md = formatMarkdownReport(diff, audit, {
          filePath: args.positionals[1],
          includeMarker: args.includeMarker,
        });
        process.stdout.write(`${md}\n`);
      }

      const shouldFail = audit.findings.some((f) =>
        severityMeetsThreshold(f.severity, args.failOn),
      );
      process.exitCode = shouldFail ? 1 : 0;
      return;
    }

    if (args.command === 'audit') {
      if (args.positionals.length < 1) {
        throw new Error('Usage: flowstage audit <workflow.json> [--format markdown|json]');
      }
      const wfPath = resolve(process.cwd(), args.positionals[0]);
      const wf = parseWorkflowJson(readFileSync(wfPath, 'utf8'), args.positionals[0]);
      const audit = auditWorkflow(wf);

      if (args.format === 'json') {
        process.stdout.write(`${JSON.stringify(audit, null, 2)}\n`);
      } else {
        const diff = diffWorkflows(wf, wf);
        const md = formatMarkdownReport(diff, audit, {
          filePath: args.positionals[0],
          includeMarker: args.includeMarker,
        });
        process.stdout.write(`${md}\n`);
      }

      const shouldFail = audit.findings.some((f) =>
        severityMeetsThreshold(f.severity, args.failOn),
      );
      process.exitCode = shouldFail ? 1 : 0;
      return;
    }

    throw new Error(`Unknown command "${args.command}". Run "flowstage --help".`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`flowstage error: ${message}\n`);
    process.exitCode = 2;
  }
}

main();
