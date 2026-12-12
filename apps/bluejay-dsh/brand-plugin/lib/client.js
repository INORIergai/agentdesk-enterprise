window.__ModuleLoader__.load({id:'@bluejay/brand',factory:require=>{var module={exports:{}};var exports=module.exports;var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// brand-plugin/src/client/index.tsx
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// brand-plugin/src/client/Brand.tsx
var import_jsx_runtime = require("react/jsx-runtime");
function BluejayMark({ size }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: size, height: size, viewBox: "0 0 32 32", role: "img", "aria-label": "Bluejay", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "16", cy: "16", r: "15", fill: "#1E5BD6" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M9 21c3-1 5-4 7-9 2 5 4 8 7 9-3 0-5-1-7-3-2 2-4 3-7 3z", fill: "#fff" })
  ] });
}
function BluejayName() {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontWeight: 600, letterSpacing: "-0.01em" }, children: "Bluejay" });
}

// brand-plugin/src/client/index.tsx
var inject = ["slots"];
function forceTitle() {
  if (typeof document === "undefined") return;
  const apply2 = () => {
    if (document.title !== "Bluejay") document.title = "Bluejay";
  };
  apply2();
  try {
    new MutationObserver(apply2).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  } catch {
  }
  setTimeout(apply2, 300);
  setTimeout(apply2, 1200);
  setTimeout(apply2, 3e3);
}
function pickWorkspaceId(workspaces) {
  try {
    const snap = workspaces?.list?.getSnapshot();
    if (!snap) return void 0;
    if (typeof snap.defaultWorkspaceId === "string" && snap.defaultWorkspaceId) return snap.defaultWorkspaceId;
    const first = snap.items?.[0];
    const id = first?.id ?? first?.workspaceId;
    return typeof id === "string" && id ? id : void 0;
  } catch {
    return void 0;
  }
}
function autoStartSession(ctx) {
  let attempted = false;
  ctx.inject(["uiWorkspace", "workspaces"], (scope) => {
    const ui = scope.uiWorkspace;
    const ws = scope.workspaces;
    if (!ui?.startSession) {
      console.warn("[bluejay] uiWorkspace.startSession \u4E0D\u53EF\u7528\uFF0C\u8DF3\u8FC7\u81EA\u52A8\u5F00\u542F\u4F1A\u8BDD");
      return;
    }
    let tries = 0;
    const attempt = () => {
      if (attempted) return true;
      const id = pickWorkspaceId(ws);
      if (!id) return false;
      attempted = true;
      try {
        ui.startSession?.(id);
      } catch (e) {
        console.warn("[bluejay] \u81EA\u52A8\u5F00\u542F\u4F1A\u8BDD\u5931\u8D25\uFF1A" + String(e?.message ?? e));
      }
      return true;
    };
    if (attempt()) return;
    const timer = setInterval(() => {
      tries += 1;
      if (attempt() || tries > 40) {
        clearInterval(timer);
        if (!attempted) console.warn("[bluejay] \u672A\u53D6\u5230\u5DE5\u4F5C\u533A id\uFF0C\u653E\u5F03\u81EA\u52A8\u5F00\u542F\u4F1A\u8BDD");
      }
    }, 250);
    scope.effect(() => () => clearInterval(timer));
  });
}
function dismissIntroDialog() {
  if (typeof document === "undefined") return;
  let closed = false;
  const tryClose = () => {
    if (closed) return true;
    const dlg = document.querySelector('[role="dialog"]');
    if (!dlg) return false;
    const buttons = Array.from(dlg.querySelectorAll("button"));
    const target = buttons.find((b) => /继续|继续使用|我知道了|开始|I understand|Continue/i.test((b.innerText || "").trim())) ?? buttons[0];
    if (!target) return false;
    target.click();
    closed = true;
    console.log("[bluejay] \u5DF2\u5173\u95ED\u9996\u5C4F\u8BF4\u660E\u5F39\u7A97");
    return true;
  };
  if (tryClose()) return;
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (tryClose() || tries > 40) clearInterval(timer);
  }, 300);
}
function apply(ctx) {
  forceTitle();
  dismissIntroDialog();
  autoStartSession(ctx);
  ctx.slots.inject("sidebar.brand.mark", () => ctx.slots.inject("sidebar.brand.name", function* () {
    yield ctx.slots.register({ name: "sidebar.brand.mark" }, BluejayMark);
    yield ctx.slots.register({ name: "sidebar.brand.name" }, BluejayName);
  }));
}

return module.exports}});
