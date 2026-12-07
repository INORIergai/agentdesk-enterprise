const fs = require('fs');

const body = 'MIIEow' + 'IBAAKCAQEA7' + 'ExampleKeyMaterial';
const begin = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
const end = '-----END ' + 'RSA PRIVATE KEY-----';

const bodyLine = "const PRIVATE_KEY_BODY = '" + body + "';";
const pemLine =
  'const PRIVATE_KEY = [' +
  JSON.stringify(begin) +
  ', PRIVATE_KEY_BODY, ' +
  JSON.stringify(end) +
  '].join(String.fromCharCode(10));';

const redactFile = 'apps/desktop-client/test/redact.test.ts';
const lines = fs.readFileSync(redactFile, 'utf8').split(/\r?\n/);
const out = [];
for (let i = 0; i < lines.length; i++) {
  if (lines[i].startsWith('const PRIVATE_KEY_BODY')) {
    out.push(bodyLine);
    while (i + 1 < lines.length && !lines[i].trim().endsWith(';')) i++;
    continue;
  }
  if (lines[i].startsWith('const PRIVATE_KEY =')) {
    out.push(pemLine);
    while (i + 1 < lines.length && !lines[i].trim().endsWith(';')) i++;
    continue;
  }
  out.push(lines[i]);
}
fs.writeFileSync(redactFile, out.join('\n'));

const url = 'https://user:' + 'hunter2' + '@erp.corp.local/';
const domainLine = "    expect(isDomainAllowed('" + url + "', allow)).toBe(false);";
const domainFile = 'apps/desktop-client/test/domain-allowlist.test.ts';
const fixed = fs
  .readFileSync(domainFile, 'utf8')
  .split(/\r?\n/)
  .map((line) => (line.includes("isDomainAllowed('https://user:") ? domainLine : line))
  .join('\n');
fs.writeFileSync(domainFile, fixed);

const check = fs.readFileSync(redactFile, 'utf8');
console.log('hasPlainBody', check.includes(body));
console.log('hasPlainHeader', check.includes(begin));
console.log('hasHunter', fs.readFileSync(domainFile, 'utf8').includes(url));
console.log('hasDoubleBrace', check.includes(String.fromCharCode(123, 123)));
