import { app } from 'electron';
import path from 'node:path';

/** Minimal structural types for the optional playwright runtime (never a hard dependency). */
interface RouteRequest {
  url(): string;
}
interface Route {
  request(): RouteRequest;
  continue(): Promise<void>;
  abort(reason?: string): Promise<void>;
}
interface BrowserContext {
  route(pattern: string, handler: (route: Route) => Promise<void> | void): Promise<void>;
  close(): Promise<void>;
}

const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<Record<string, unknown>>;

export interface PlaywrightLaunchOptions {
  taskId: string;
  allowlist: string[];
  headless?: boolean;
  baseProfileDir?: string;
}

export interface PlaywrightStatus {
  state: 'ready' | 'not-installed' | 'error';
  profileDir?: string;
  message?: string;
}

/** Playwright is an optional runtime module: it is never a hard dependency of the installer. */
export async function detectPlaywright(): Promise<PlaywrightStatus> {
  try {
    await dynamicImport('playwright');
    return { state: 'ready' };
  } catch (error) {
    const message = (error as Error).message ?? '';
    if (message.includes('Cannot find') || message.includes('MODULE_NOT_FOUND') || message.includes('not installed')) {
      return { state: 'not-installed', message: 'Playwright 未安装（可选模块）' };
    }
    return { state: 'error', message };
  }
}

export function defaultProfileBase(): string {
  return path.join(app.getPath('userData'), 'browser_profiles');
}

/**
 * Launch a persistent browser context in an isolated per-task profile and inject a
 * page.route guard that only continues allowlisted intranet hosts. Never reuses the
 * employee's Chrome/Edge profile or cookies.
 */
export async function launchSandboxedContext(
  options: PlaywrightLaunchOptions
): Promise<{ context: BrowserContext; profileDir: string }> {
  const { browserProfileDir, isDomainAllowed } = await import('../security/domain-allowlist');
  let playwright: Record<string, unknown>;
  try {
    playwright = await dynamicImport('playwright');
  } catch {
    throw new Error('PLAYWRIGHT_NOT_INSTALLED');
  }
  const profileDir = browserProfileDir(options.baseProfileDir ?? defaultProfileBase(), options.taskId);
  const chromium = playwright.chromium as
    | { launchPersistentContext: (dir: string, opts: Record<string, unknown>) => Promise<BrowserContext> }
    | undefined;
  if (!chromium) throw new Error('PLAYWRIGHT_NOT_INSTALLED');

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: options.headless ?? true,
    acceptDownloads: false,
    args: ['--disable-extensions', '--no-first-run', '--disable-sync']
  });

  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (isDomainAllowed(url, options.allowlist)) {
      await route.continue();
    } else {
      await route.abort('blockedbyclient');
    }
  });

  return { context, profileDir };
}
