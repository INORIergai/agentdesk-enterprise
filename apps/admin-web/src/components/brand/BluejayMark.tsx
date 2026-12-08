import { useId } from 'react';

export type BluejayState = 'idle' | 'running' | 'guard' | 'approved';

/**
 * Bluejay（蓝松鸦）几何折面品牌标记。
 * 源自品牌设计稿 `bluejay_agent_svg.html`（viewBox 256×256，6 语义图层）。
 * 纯内联 SVG：无外部资源、可任意缩放，适用于管理端标题栏 / 登录页 / 空态。
 */
export function BluejayMark({
  size = 28,
  withBadge = true,
  state,
  className,
  title = 'Bluejay 蓝松鸦',
}: {
  size?: number;
  withBadge?: boolean;
  state?: BluejayState;
  className?: string;
  title?: string;
}) {
  const raw = useId();
  const uid = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  const bg = `bj-bg-${uid}`;
  const cobalt = `bj-cobalt-${uid}`;
  const sky = `bj-sky-${uid}`;
  const chest = `bj-chest-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
      className={className}
      data-state={state}
    >
      <defs>
        <linearGradient id={bg} x1="24" y1="20" x2="232" y2="236" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1E293B" />
          <stop offset="52%" stopColor="#0F172A" />
          <stop offset="100%" stopColor="#0B1222" />
        </linearGradient>
        <linearGradient id={cobalt} x1="80" y1="60" x2="188" y2="184" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id={sky} x1="90" y1="68" x2="168" y2="152" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
        <linearGradient id={chest} x1="116" y1="112" x2="158" y2="178" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="100%" stopColor="#CBD5E1" />
        </linearGradient>
      </defs>

      {withBadge ? (
        <g>
          <rect x="16" y="16" width="224" height="224" rx="52" fill={`url(#${bg})`} />
          <rect
            x="17.5"
            y="17.5"
            width="221"
            height="221"
            rx="50.5"
            stroke="#38BDF8"
            strokeOpacity="0.24"
            strokeWidth="1.5"
          />
        </g>
      ) : null}

      <g>
        {/* tail */}
        <polygon points="104,148 48,194 68,202 114,162" fill="#0F172A" />
        <polygon points="104,148 56,184 74,186 112,158" fill="#2563EB" />
        <polygon points="82,166 56,184 68,186 92,168" fill="#38BDF8" />
        {/* body + chest */}
        <polygon points="154,112 164,140 144,174 114,178 96,158 122,124" fill={`url(#${chest})`} />
        <polygon points="144,174 114,178 96,158 124,158" fill="#E2E8F0" />
        <polygon points="142,108 106,122 86,154 128,148" fill={`url(#${cobalt})`} />
        <polygon points="134,118 96,136 86,154 120,148" fill={`url(#${sky})`} />
        <polygon points="128,148 86,154 74,174 116,166" fill="#0F172A" />
        <polygon points="118,144 92,152 84,162 112,156" fill="#F8FAFC" opacity="0.92" />
        {/* crest */}
        <polygon points="142,74 102,46 122,78" fill="#1D4ED8" />
        <polygon points="148,72 118,40 132,76" fill="#2563EB" />
        <polygon points="154,74 134,46 144,78" fill="#38BDF8" />
        {/* head */}
        <polygon points="126,82 152,70 176,84 172,108 148,118 122,108" fill="#2563EB" />
        <polygon points="152,70 176,84 156,88 138,78" fill="#38BDF8" />
        <polygon points="172,94 156,92 142,104 152,116 170,108" fill="#F8FAFC" />
        <polygon points="142,104 132,108 146,124 162,118 152,114" fill="#0F172A" />
        {/* beak */}
        <polygon points="174,85 208,97 173,99" fill="#0F172A" />
        <polygon points="173,99 200,99 172,106" fill="#334155" />
        {/* eye */}
        <circle cx="158" cy="92" r="4.6" fill="#0F172A" />
        <circle cx="159.6" cy="90.4" r="1.6" fill="#F8FAFC" />
      </g>

      {state === 'approved' ? (
        <g>
          <circle cx="198" cy="58" r="20" fill="#10B981" stroke="#F8FAFC" strokeWidth="3" />
          <path
            d="M189 58.5L195.5 65L207.5 52"
            stroke="#F8FAFC"
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ) : null}
    </svg>
  );
}
