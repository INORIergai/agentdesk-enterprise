/** 构建 Bluejay 品牌客户端插件 → brand-plugin/lib/client.js（DSH __ModuleLoader__ 封装格式）。 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
function loadEsbuild() {
  const cands = ['esbuild', 'D:/ai program/easywork/node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild'];
  for (const c of cands) { try { return require(c); } catch {} }
  throw new Error('未找到 esbuild；请 npm i -D esbuild 或设置候选路径');
}
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const esbuild = loadEsbuild();
const res = esbuild.buildSync({ entryPoints: [resolve(ROOT, 'brand-plugin/src/client/index.tsx')], bundle: true, format: 'cjs', write: false, jsx: 'automatic', target: 'es2020', platform: 'browser', external: ['react','react/jsx-runtime','react-dom','react-dom/client','@deepseek-ai/*'], logLevel: 'silent' });
const cjs = res.outputFiles[0].text;
const wrapped = "window.__ModuleLoader__.load({id:'@bluejay/brand',factory:require=>{var module={exports:{}};var exports=module.exports;" + cjs + "\nreturn module.exports}});\n";
writeFileSync(resolve(ROOT, 'brand-plugin/lib/client.js'), wrapped);
console.log('built brand-plugin/lib/client.js bytes=' + wrapped.length);