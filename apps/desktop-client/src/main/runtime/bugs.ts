import { app } from 'electron';
import crypto from 'node:crypto';
import os from 'node:os';
import type { BugReportInput } from '@agentdesk/shared-types';
import { getControlPlaneUrl, getDeviceId, IS_MOCK } from '../config';
import { redactObject } from '../security/redact';
import { log } from './logger';

export interface Breadcrumb {
  ts: string;
  type: string;
  message: string;
}

const MAX_BREADCRUMBS = 60;

export class BugReporter {
  private breadcrumbs: Breadcrumb[] = [];
  private recentFingerprints = new Map<string, number>();
  private autoReport: boolean;
  lastReport: BugReportInput | null = null;

  constructor(autoReport = true) {
    this.autoReport = autoReport;
  }

  setAutoReport(enabled: boolean): void {
    this.autoReport = enabled;
  }

  addBreadcrumb(type: string, message: string): void {
    this.breadcrumbs.push({ ts: new Date().toISOString(), type, message });
    if (this.breadcrumbs.length > MAX_BREADCRUMBS) this.breadcrumbs.shift();
  }

  private fingerprint(source: string, message: string): string {
    const firstLine = message.split('\n')[0].slice(0, 300);
    return crypto.createHash('sha256').update(`${source}:${firstLine}`).digest('hex').slice(0, 32);
  }

  /** Redact before building the payload so nothing sensitive ever leaves the machine. */
  buildReport(error: unknown, source: BugReportInput['sourceProcess'], extra?: Partial<BugReportInput>): BugReportInput {
    const err = error instanceof Error ? error : new Error(String(error));
    const raw: BugReportInput = {
      errorCode: (err.name || 'Error').toUpperCase().slice(0, 80),
      errorMessage: err.message || '未知错误',
      stackTrace: err.stack,
      sourceProcess: source,
      severity: source === 'main' ? 'P1' : 'P2',
      appVersion: app.getVersion(),
      osVersion: `${os.type()} ${os.release()} (${os.arch()})`,
      breadcrumbs: [...this.breadcrumbs],
      ...extra
    };
    const { value } = redactObject(raw);
    return value;
  }

  async capture(error: unknown, source: BugReportInput['sourceProcess'], extra?: Partial<BugReportInput>): Promise<BugReportInput> {
    const report = this.buildReport(error, source, extra);
    this.lastReport = report;
    const fingerprint = this.fingerprint(source, report.errorMessage);
    const last = this.recentFingerprints.get(fingerprint) ?? 0;
    if (Date.now() - last < 5 * 60_000) return report;
    this.recentFingerprints.set(fingerprint, Date.now());
    log.error(`[bug:${source}]`, report.errorMessage);

    if (!this.autoReport || IS_MOCK) return report;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      await fetch(`${getControlPlaneUrl()}/api/client/bugs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Id': getDeviceId()
        },
        body: JSON.stringify(report),
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
    } catch (postError) {
      log.warn('Bug report POST failed (suppressed):', (postError as Error).message);
    }
    return report;
  }

  installGlobalHandlers(): void {
    process.on('uncaughtException', (error) => {
      void this.capture(error, 'main');
    });
    process.on('unhandledRejection', (reason) => {
      void this.capture(reason, 'main');
    });
    app.on('child-process-gone', (_event, details) => {
      this.addBreadcrumb('child-process', `${details.type} exited (${details.reason})`);
      if (details.reason === 'crashed') {
        void this.capture(new Error(`Child process crashed: ${details.type}`), 'main');
      }
    });
  }
}
