import { describe, expect, it } from 'vitest';
import { DEFAULT_CLI_ALLOWLIST, runCli, validateCliCommand } from '../src/main/security/cli-sandbox';

const policy = { allowlist: DEFAULT_CLI_ALLOWLIST };

describe('CLI allowlist', () => {
  it('accepts an allowlisted executable with plain args', () => {
    expect(validateCliCommand('git', ['status', '--short'], policy).ok).toBe(true);
    expect(validateCliCommand('node', ['--version'], policy).ok).toBe(true);
  });

  it('normalizes .exe and case', () => {
    expect(validateCliCommand('GIT.EXE', ['--version'], policy).ok).toBe(true);
  });

  it('denies powershell even if an admin adds it to the allowlist', () => {
    const decision = validateCliCommand('powershell.exe', ['-Command', 'Get-ChildItem'], {
      allowlist: [...DEFAULT_CLI_ALLOWLIST, 'powershell']
    });
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('SHELL_FORBIDDEN');
  });

  it('denies cmd.exe and bash', () => {
    expect(validateCliCommand('cmd.exe', ['/c', 'dir'], policy).code).toBe('SHELL_FORBIDDEN');
    expect(validateCliCommand('bash', ['-lc', 'id'], policy).code).toBe('SHELL_FORBIDDEN');
  });

  it('denies non-allowlisted commands', () => {
    const decision = validateCliCommand('curl', ['http://evil.internal'], policy);
    expect(decision.ok).toBe(false);
    expect(decision.code).toBe('NOT_ALLOWLISTED');
  });

  it('denies absolute paths and path separators', () => {
    expect(validateCliCommand('C:\\Tools\\python.exe', [], policy).code).toBe('PATH_IN_COMMAND');
    expect(validateCliCommand('.\\python.exe', [], policy).code).toBe('PATH_IN_COMMAND');
  });

  it('denies shell metacharacters in args', () => {
    expect(validateCliCommand('git', ['status;rm -rf /'], policy).code).toBe('INVALID_ARGS');
    expect(validateCliCommand('node', ['-e', 'process.exit(1) & calc'], policy).code).toBe('INVALID_ARGS');
    expect(validateCliCommand('node', ['-e', '`whoami`'], policy).code).toBe('INVALID_ARGS');
  });

  it('denies empty commands and non-string args', () => {
    expect(validateCliCommand('', [], policy).code).toBe('EMPTY_COMMAND');
    expect(validateCliCommand('node', [42 as unknown as string], policy).code).toBe('INVALID_ARGS');
  });

  it('spawns with shell:false and returns real output', async () => {
    const result = await runCli('node', ['--version'], policy, { timeoutMs: 15_000 });
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toMatch(/^v\d+\./);
    expect(result.timedOut).toBe(false);
  });

  it('rejects execution of a non-allowlisted command', async () => {
    await expect(runCli('whoami', [], policy)).rejects.toThrow(/白名单/);
  });
});
