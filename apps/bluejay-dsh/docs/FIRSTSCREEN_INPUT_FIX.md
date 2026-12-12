# 已知问题与修复：首屏输入不可用

## 现象
首次打开 Bluejay（DSH Web UI，全新 DSH_HOME）时，输入框看似存在但**无法点击、无法打字**。

## 根因（实测证据）
`elementFromPoint` 在输入框中心命中的不是编辑器，而是一层弹窗：
```
P → DIV.copy → DIV.body → DIV.content → DIV._dialog_… → DIV._root
```
即首次启动的 **「预览版说明」对话框**（`role="dialog"`，唯一按钮文案「继续」）覆盖在输入区之上，
所有点击都被它接住，焦点落到弹窗标题（`activeElement` 变成 `H2`）。

### 曾被误判的线索（均不成立）
| 误判 | 实情 |
| --- | --- |
| `workspaceTrigger` 导致编辑器为 null | 实测 `workspaceTrigger=false`、`editable=true`、`editorDisabled=false` |
| `childNodes: 0` 表示未挂载 | Lexical 空编辑器在占位符状态本就没有子节点；聚焦后输入正常产生 `<p><span>` |
| 需要先选工作区 | `workspace.json` 已有 defaultWorkspaceId 与会话；localStorage 指针也正确 |

## 修复
`brand-plugin` 新增 `dismissIntroDialog()`：首屏检测 `[role="dialog"]`，点击其中「继续」类主按钮（最多轮询 12 秒）。幂等，只关一次。

## 验证：一条命令，全自动无人值守
```bash
INTRANET_LLM_API_KEY=<密钥> node scripts/verify-firstscreen.mjs
```
实现方式：**零第三方依赖**，用 CDP（DevTools 协议）直连本机 Edge/Chrome 无头实例（`--remote-debugging-port` + `PUT /json/new` + 页面级 WebSocket）。

自动断言 6 项：

| # | 断言 | 判定方式 |
| --- | --- | --- |
| 1 | `editorReady` | 编辑器存在且高度 > 10px |
| 2 | `introDialogClosed` | `document.querySelector('[role=dialog]')` 为 null |
| 3 | `centerHitEditor` | `elementFromPoint(中心)` 命中编辑器或其子节点 |
| 4 | `keyboardWrites` | `Input.insertText` 后编辑器 `innerText` 含输入文本 |
| 5 | `modelReplied` | 回车后出现「已完成」且正文非空 |
| 6 | `noConsoleErrors` | `Runtime.consoleAPICalled(error)` / `exceptionThrown` 为空 |

实测：连续两次运行均 `ok: true`，6/6 通过，模型回复「OK」，控制台无错误。

脚本退出码：全绿 `0`，任一断言失败 `1`，可直接接入 CI。