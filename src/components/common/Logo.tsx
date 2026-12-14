import React from 'react';

interface LogoProps {
  className?: string;
  showWordmark?: boolean;
  theme?: 'light' | 'dark' | 'auto';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  tagline?: string;
}

export const AuthFlowLogo: React.FC<LogoProps> = ({
  className = '',
  showWordmark = true,
  theme = 'light',
  size = 'md',
  tagline
}) => {
  const sizeMap = {
    sm: { icon: 28, text: 'text-lg', tag: 'text-[9px]' },
    md: { icon: 38, text: 'text-2xl', tag: 'text-[11px]' },
    lg: { icon: 48, text: 'text-3xl', tag: 'text-xs' },
    xl: { icon: 64, text: 'text-4xl', tag: 'text-sm' }
  };

  const currentSize = sizeMap[size];
  const isDark = theme === 'dark';

  return (
    <div className={`flex items-center gap-3 select-none ${className}`}>
      {/* Precision Vector SVG Logo: Stylized 'A' + Cross + Ascending Flow Arrow */}
      <svg
        width={currentSize.icon}
        height={currentSize.icon}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 transition-transform duration-200 hover:scale-105"
      >
        <defs>
          <linearGradient id="af-grad-left" x1="15" y1="90" x2="50" y2="15" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#06B6D4" />
          </linearGradient>
          <linearGradient id="af-grad-right" x1="50" y1="15" x2="85" y2="90" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#06B6D4" />
            <stop offset="100%" stopColor="#0D9488" />
          </linearGradient>
          <linearGradient id="af-grad-arrow" x1="20" y1="65" x2="85" y2="40" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="50%" stopColor="#06B6D4" />
            <stop offset="100%" stopColor="#10B981" />
          </linearGradient>
          <filter id="af-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#0D9488" floodOpacity="0.25" />
          </filter>
        </defs>

        {/* Outer stylized 'A' arch */}
        <path
          d="M 28 84 L 46 22 C 48 16 52 16 54 22 L 72 84 C 74 90 68 93 63 87 L 57 73 C 55 69 45 69 43 73 L 37 87 C 32 93 26 90 28 84 Z"
          fill="url(#af-grad-left)"
        />

        {/* Right leg blending with teal gradient */}
        <path
          d="M 50 18 L 73 83 C 76 90 69 92 64 86 L 52 58 C 50 54 48 54 46 58 L 42 68 C 47 50 53 30 50 18 Z"
          fill="url(#af-grad-right)"
        />

        {/* Inner negative space contour */}
        <path
          d="M 50 36 L 44 54 C 47 53 53 53 56 54 Z"
          fill={isDark ? '#0F172A' : '#FFFFFF'}
        />

        {/* Embedded Medical Cross inside left lower section */}
        <g transform="translate(23, 47) scale(0.65)">
          {/* Vertical Bar of Cross */}
          <rect x="14" y="6" width="8" height="24" rx="2.5" fill="#FFFFFF" />
          {/* Horizontal Bar of Cross */}
          <rect x="6" y="14" width="24" height="8" rx="2.5" fill="#FFFFFF" />
        </g>

        {/* Dynamic Flow Arrow weaving through cross ascending up to the right */}
        <path
          d="M 27 61 Q 38 60 48 68 T 72 48"
          stroke="url(#af-grad-arrow)"
          strokeWidth="6"
          strokeLinecap="round"
          fill="none"
          filter="url(#af-glow)"
        />
        {/* Arrowhead */}
        <path
          d="M 66 40 L 76 45 L 70 56 Z"
          fill="#10B981"
        />
      </svg>

      {showWordmark && (
        <div className="flex flex-col">
          <div className="flex items-center tracking-tight leading-none">
            <span className={`font-bold font-sans ${currentSize.text} ${isDark ? 'text-white' : 'text-slate-900'}`}>
              AuthFlow
            </span>
            <span className={`font-bold font-sans ${currentSize.text} ml-1.5 text-teal-600`}>
              AI
            </span>
          </div>
          {tagline && (
            <span className={`${currentSize.tag} font-medium tracking-wide text-teal-600 dark:text-teal-400 mt-0.5`}>
              {tagline}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
