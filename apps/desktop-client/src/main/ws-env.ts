/**
 * 必须在任何 `ws` 使用之前执行：强制关闭 ws 的可选原生加速模块，
 * 让其走纯 JS 回退，避免打包后 `bufferutil` 被替换为空对象导致
 * `bufferUtil.mask is not a function`。
 */
process.env.WS_NO_BUFFER_UTIL ??= '1';
process.env.WS_NO_UTF_8_VALIDATE ??= '1';
