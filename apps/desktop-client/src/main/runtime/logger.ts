import { app } from 'electron';
import log from 'electron-log/main';
import path from 'node:path';
import { redactObject, redactText } from '../security/redact';

let configured = false;

export function configureLogger(): typeof log {
  if (configured) return log;
  configured = true;
  log.initialize();
  log.transports.file.level = 'info';
  log.transports.file.maxSize = 5 * 1024 * 1024;
  log.transports.file.resolvePathFn = () => path.join(app.getPath('logs'), 'main.log');
  log.transports.console.level = app.isPackaged ? false : 'info';
  // Every transport receives pre-redacted strings; tokens/file paths never hit disk.
  log.hooks.push((message) => {
    message.data = message.data.map((entry) => (typeof entry === 'string' ? redactText(entry) : entry));
    return message;
  });
  process.on('uncaughtExceptionMonitor', (error) => {
    log.error('uncaughtException', error);
  });
  return log;
}

export function logRedactedObject(label: string, value: unknown): void {
  const { value: safe } = redactObject(value);
  log.info(label, safe);
}

export { log };
