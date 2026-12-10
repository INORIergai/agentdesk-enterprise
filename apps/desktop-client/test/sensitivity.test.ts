import { describe, expect, it } from 'vitest';
import { inspectUpload, isValidIdCard, looksTextual } from '../src/shared/sensitivity';

const VALID_ID = '11010519491231002X';
const INVALID_ID = '110105194912310023';

describe('isValidIdCard', () => {
  it('accepts a checksum-valid 18-digit number and rejects a mutated one', () => {
    expect(isValidIdCard(VALID_ID)).toBe(true);
    expect(isValidIdCard(INVALID_ID)).toBe(false);
    expect(isValidIdCard('123')).toBe(false);
  });
});

describe('looksTextual', () => {
  it('trusts text extensions and rejects binary payloads', () => {
    expect(looksTextual('notes.md', 'hello')).toBe(true);
    expect(looksTextual('a.docx', '\u0000\u0000PK')).toBe(false);
    expect(looksTextual('a.docx', '')).toBe(false);
  });
});

describe('inspectUpload', () => {
  it('passes ordinary text through', () => {
    const r = inspectUpload({ name: '周会纪要.md', text: '本周完成排产看板联调，下周做验收。' });
    expect(r).toMatchObject({ allowed: true, level: 'ok' });
    expect(r.hits).toEqual([]);
  });

  it('blocks classification markers in the body and never echoes the value', () => {
    const r = inspectUpload({ name: '申报书.md', text: '密级：机密\n本课题预算 200 万。' });
    expect(r.allowed).toBe(false);
    expect(r.level).toBe('block');
    expect(r.reason).toContain('密级');
    expect(r.hits.join()).not.toContain('200');
  });

  it('blocks classification markers in the file name even without text', () => {
    const r = inspectUpload({ name: '绝密-路线图.pdf' });
    expect(r).toMatchObject({ allowed: false, level: 'block' });
  });

  it('blocks a checksum-valid ID number and reports only type and count', () => {
    const r = inspectUpload({ name: '名单.csv', text: `张三,${VALID_ID},制造部` });
    expect(r.allowed).toBe(false);
    expect(r.hits).toContain('身份证号×1');
    expect(r.hits.join()).not.toContain(VALID_ID);
    expect(r.reason).not.toContain(VALID_ID);
  });

  it('warns (but allows) on phone numbers and non-ID long numbers', () => {
    const phone = inspectUpload({ name: '联系表.txt', text: '对接人 13800138000' });
    expect(phone).toMatchObject({ allowed: true, level: 'warn' });
    expect(phone.hits.join()).toContain('手机号×1');
    const batch = inspectUpload({ name: '批次.txt', text: `批次 ${INVALID_ID}` });
    expect(batch.allowed).toBe(true);
    expect(batch.hits.join()).toMatch(/银行卡号|身份证号/);
  });

  it('treats a bare 秘密 as a warning and CONFIDENTIAL as a block', () => {
    expect(inspectUpload({ name: '随笔.md', text: '这是个小秘密。' })).toMatchObject({ level: 'warn' });
    expect(inspectUpload({ name: 'deck.md', text: 'CONFIDENTIAL draft' })).toMatchObject({ level: 'block' });
  });

  it('ignores binary bodies but still checks the name', () => {
    expect(inspectUpload({ name: 'report.docx', text: '\u0000PK\u0003\u0004' })).toMatchObject({ level: 'ok' });
    expect(inspectUpload({ name: '机密合同.docx', text: '\u0000PK' })).toMatchObject({ level: 'block' });
  });

  it('keeps ids and bank cards from double counting', () => {
    const r = inspectUpload({ name: 'a.txt', text: `${VALID_ID} 与 6222020200112233445` });
    expect(r.hits).toContain('身份证号×1');
    expect(r.hits).toContain('银行卡号×1');
  });
});
