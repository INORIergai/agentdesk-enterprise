# @bluejay/brand — 侧栏品牌占位插件（已构建）

把 DSH 侧栏的通用回退替换为 Bluejay：注册 `sidebar.brand.mark`（内联 SVG 标）+ `sidebar.brand.name`（文字 Bluejay），并把浏览器标签标题强制为 Bluejay（MutationObserver，规避 DSH 后置覆盖）。

- 源：`src/client/index.tsx`、`src/client/Brand.tsx`
- 构建产物：`lib/client.js`（`window.__ModuleLoader__.load({id:'@bluejay/brand',...})` 封装，esbuild 输出 CJS 后套壳）
- node 席位：`lib/index.js`（空 apply，供 Loader 挂行）
- 构建：`node scripts/build-brand.mjs`（或 `pnpm build:brand`）

启动器 `bin/bluejay.mjs` 检测到 `brand-plugin/lib/client.js` 会自动装入 profile 的 node_modules 并插入 Loader 行 `ui-brand-bluejay`。

已验证（内嵌浏览器）：侧栏首行“Bluejay”、标签标题“Bluejay”、控制台无错误。空工作区引导文案仍是 DSH 原文（非品牌标识，后续可做文案本地化）。