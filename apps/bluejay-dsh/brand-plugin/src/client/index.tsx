/**
 * Bluejay 客户端插件：侧栏品牌 + 浏览器标题 + 首屏自动开启工作区会话。
 *
 * 背景：DSH 的空白 hero 在未绑定工作区的会话上把输入框置为工作区选择触发器
 * （DraftEditor 收到 editor = null），用户必须手动点选工作区才能打字。
 *
 * 依赖（均为 DSH 公开的客户端服务）：
 *   ctx.workspaces.list.getSnapshot()  → { defaultWorkspaceId, items }
 *   ctx.uiWorkspace.startSession(id)   → 打开该工作区的空白会话（可输入）
 *
 * 幂等：只尝试一次；失败仅 console.warn，不改变 DSH 行为。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { BluejayMark, BluejayName } from './Brand.tsx'

export const inject = ['slots']

interface WorkspaceSource { getSnapshot(): WorkspaceSnapshotLike }
interface WorkspaceSnapshotLike {
  defaultWorkspaceId?: string
  items?: Array<{ id?: string; workspaceId?: string }>
}
interface WorkspacesLike { list?: WorkspaceSource }
interface UiWorkspaceLike { startSession?: (workspaceId?: string) => void }

function forceTitle(): void {
  if (typeof document === 'undefined') return
  const apply = () => { if (document.title !== 'Bluejay') document.title = 'Bluejay' }
  apply()
  try {
    new MutationObserver(apply).observe(document.documentElement, { subtree: true, childList: true, characterData: true })
  } catch {}
  setTimeout(apply, 300); setTimeout(apply, 1200); setTimeout(apply, 3000)
}

/** 取一个可用工作区 id：优先 defaultWorkspaceId，否则第一个条目。 */
function pickWorkspaceId(workspaces?: WorkspacesLike): string | undefined {
  try {
    const snap = workspaces?.list?.getSnapshot()
    if (!snap) return undefined
    if (typeof snap.defaultWorkspaceId === 'string' && snap.defaultWorkspaceId) return snap.defaultWorkspaceId
    const first = snap.items?.[0]
    const id = first?.id ?? first?.workspaceId
    return typeof id === 'string' && id ? id : undefined
  } catch {
    return undefined
  }
}

/** 首屏自动打开工作区的空白会话，使输入框可直接输入（只执行一次）。 */
function autoStartSession(ctx: ClientContext): void {
  let attempted = false
  ctx.inject(['uiWorkspace', 'workspaces'], (scope) => {
    const ui = (scope as unknown as { uiWorkspace?: UiWorkspaceLike }).uiWorkspace
    const ws = (scope as unknown as { workspaces?: WorkspacesLike }).workspaces
    if (!ui?.startSession) {
      console.warn('[bluejay] uiWorkspace.startSession 不可用，跳过自动开启会话')
      return
    }
    let tries = 0
    const attempt = (): boolean => {
      if (attempted) return true
      const id = pickWorkspaceId(ws)
      if (!id) return false
      attempted = true
      try {
        ui.startSession?.(id)
      } catch (e) {
        console.warn('[bluejay] 自动开启会话失败：' + String((e as Error)?.message ?? e))
      }
      return true
    }
    if (attempt()) return
    const timer = setInterval(() => {
      tries += 1
      if (attempt() || tries > 40) {
        clearInterval(timer)
        if (!attempted) console.warn('[bluejay] 未取到工作区 id，放弃自动开启会话')
      }
    }, 250)
    scope.effect(() => () => clearInterval(timer))
  })
}

/**
 * 自动关闭首屏「预览版说明」弹窗。
 * 该弹窗覆盖在输入框之上，导致用户首次进入无法点击/聚焦输入框。
 * 只点其中的主按钮（文案「继续」），不做其他交互。
 */
function dismissIntroDialog(): void {
  if (typeof document === 'undefined') return
  let closed = false
  const tryClose = () => {
    if (closed) return true
    const dlg = document.querySelector('[role="dialog"]') as HTMLElement | null
    if (!dlg) return false
    const buttons = Array.from(dlg.querySelectorAll('button')) as HTMLButtonElement[]
    const target = buttons.find((b) => /继续|继续使用|我知道了|开始|I understand|Continue/i.test((b.innerText || '').trim())) ?? buttons[0]
    if (!target) return false
    target.click()
    closed = true
    console.log('[bluejay] 已关闭首屏说明弹窗')
    return true
  }
  if (tryClose()) return
  let tries = 0
  const timer = setInterval(() => {
    tries += 1
    if (tryClose() || tries > 40) clearInterval(timer)
  }, 300)
}

export function apply(ctx: ClientContext): void {
  forceTitle()
  dismissIntroDialog()
  autoStartSession(ctx)
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.inject('sidebar.brand.name', function* () {
      yield ctx.slots.register({ name: 'sidebar.brand.mark' }, BluejayMark)
      yield ctx.slots.register({ name: 'sidebar.brand.name' }, BluejayName)
    }))
}
