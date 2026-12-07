import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  clampRollout,
  isSemverVersion,
  parseLatestYml,
  rolloutLabel,
  validateBlockmapName,
  validateLatestYmlName,
  validateReleaseForm,
  verifyInstallerSha,
  type DigestFn,
} from '../ota';

const shaDigest: DigestFn = async (bytes) => {
  const hash = createHash('sha512').update(Buffer.from(bytes)).digest();
  return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength) as ArrayBuffer;
};

describe('OTA 灰度与校验逻辑', () => {
  it('灰度比例边界钳制在 0–100', () => {
    expect(clampRollout(-20)).toBe(0);
    expect(clampRollout(0)).toBe(0);
    expect(clampRollout(15)).toBe(15);
    expect(clampRollout(99.6)).toBe(100);
    expect(clampRollout(1000)).toBe(100);
    expect(clampRollout('42')).toBe(42);
    expect(clampRollout('not-a-number')).toBe(0);
    expect(rolloutLabel(0)).toContain('暂停');
    expect(rolloutLabel(100)).toContain('全量');
  });

  it('semver 与文件扩展名校验', () => {
    expect(isSemverVersion('1.3.1')).toBe(true);
    expect(isSemverVersion('v1.3.0-rc.1')).toBe(true);
    expect(isSemverVersion('1.3')).toBe(false);
    expect(isSemverVersion('latest')).toBe(false);

    expect(validateLatestYmlName('latest.yml')).toBeNull();
    expect(validateLatestYmlName('release.yml')).toContain('latest.yml');
    expect(validateBlockmapName('a.exe.blockmap')).toBeNull();
    expect(validateBlockmapName('a.dmg')).toContain('.blockmap');
  });

  it('解析 electron-updater latest.yml 的版本与文件条目', () => {
    const yml = [
      'version: 1.3.1',
      'files:',
      '  - url: AgentDesk-Setup-1.3.1.exe',
      '    sha512: abc123==',
      '    size: 12345',
      '  - url: AgentDesk-Setup-1.3.1.msi',
      '    sha512: def456==',
      '    size: 22345',
      'path: AgentDesk-Setup-1.3.1.exe',
      'releaseDate: \'2026-12-08T00:00:00.000Z\'',
    ].join('\n');
    const parsed = parseLatestYml(yml);
    expect(parsed.version).toBe('1.3.1');
    expect(parsed.path).toBe('AgentDesk-Setup-1.3.1.exe');
    expect(parsed.files).toHaveLength(2);
    expect(parsed.files[0]).toEqual({
      url: 'AgentDesk-Setup-1.3.1.exe',
      sha512: 'abc123==',
      size: 12345,
    });
  });

  it('SHA512 一致/不一致/无法校验三种状态', async () => {
    const bytes = new TextEncoder().encode('agentdesk-installer').buffer;
    const expected = createHash('sha512').update(Buffer.from(bytes)).digest('base64');
    const matchYml = [
      'version: 1.3.1',
      'files:',
      '  - url: AgentDesk-Setup.exe',
      `    sha512: ${expected}`,
      `    size: ${bytes.byteLength}`,
    ].join('\n');

    const match = await verifyInstallerSha(
      { name: 'AgentDesk-Setup.exe', bytes },
      matchYml,
      shaDigest,
    );
    expect(match.status).toBe('match');
    expect(match.sizeMatches).toBe(true);

    const mismatch = await verifyInstallerSha(
      { name: 'AgentDesk-Setup.exe', bytes },
      matchYml.replace(expected, 'AAAA'),
      shaDigest,
    );
    expect(mismatch.status).toBe('mismatch');
    expect(mismatch.message).toContain('不一致');

    const missing = await verifyInstallerSha(
      { name: 'AgentDesk-Setup.exe', bytes },
      'version: 1.3.1\nfiles:\n  - url: AgentDesk-Setup.exe\n',
      shaDigest,
    );
    expect(missing.status).toBe('unverifiable');
    expect(missing.message).toContain('缺少 sha512');
  });

  it('发布表单校验：版本、日志、安装包、latest.yml', () => {
    const errors = validateReleaseForm({
      version: '1.3',
      channel: 'stable',
      releaseNotes: '',
      rolloutPercentage: 10,
      isForceUpdate: false,
      installerName: 'setup.dmg',
      latestYmlName: 'release.yml',
      blockmapName: 'a.zip',
    });
    expect(Object.keys(errors)).toEqual(
      expect.arrayContaining(['version', 'releaseNotes', 'installer', 'latestYml', 'blockmap']),
    );

    expect(
      validateReleaseForm({
        version: 'v1.3.1',
        channel: 'beta',
        releaseNotes: '修复问题',
        rolloutPercentage: 10,
        isForceUpdate: false,
        installerName: 'AgentDesk-Setup.exe',
        latestYmlName: 'latest.yml',
        blockmapName: '',
      }),
    ).toEqual({});
  });
});
