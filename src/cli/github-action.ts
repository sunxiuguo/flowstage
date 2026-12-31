import { neutralizeWorkflowCommands, runGithubAction } from './github-action-lib';

runGithubAction()
  .then((result) => {
    if (result.shouldBlock) {
      process.exitCode = 1;
    }
  })
  .catch((err) => {
    const msg = neutralizeWorkflowCommands(err instanceof Error ? err.message : String(err));
    process.stderr.write(`flowstage-action error: ${msg}\n`);
    process.exitCode = 1;
  });
