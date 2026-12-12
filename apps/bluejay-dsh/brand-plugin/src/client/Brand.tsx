import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'

/** Bluejay 图形标（内联 SVG，纯本地，无外链）。 */
export function BluejayMark({ size }: SidebarBrandMarkOwnerProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Bluejay">
      <circle cx="16" cy="16" r="15" fill="#1E5BD6" />
      <path d="M9 21c3-1 5-4 7-9 2 5 4 8 7 9-3 0-5-1-7-3-2 2-4 3-7 3z" fill="#fff" />
    </svg>
  )
}

/** Bluejay 文字字标。 */
export function BluejayName() {
  return <span style={{ fontWeight: 600, letterSpacing: '-0.01em' }}>Bluejay</span>
}
