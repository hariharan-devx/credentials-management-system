import { Box } from '@mui/material';
import { useId } from 'react';

interface StaticVaultBackdropProps {
  reducedMotion?: boolean;
}

function readReducedMotionFallback(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function StaticVaultBackdrop({ reducedMotion }: StaticVaultBackdropProps) {
  const gradientId = useId();
  const isReducedMotion = reducedMotion ?? readReducedMotionFallback();

  return (
    <Box
      data-testid="vault-3d-fallback"
      data-reduced-motion={isReducedMotion ? 'true' : 'false'}
      aria-hidden="true"
      sx={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
        background:
          'radial-gradient(circle at 20% 20%, rgba(59, 130, 246, 0.28), transparent 45%), radial-gradient(circle at 80% 78%, rgba(45, 212, 191, 0.22), transparent 48%), linear-gradient(135deg, #091124 0%, #172554 55%, #0F172A 100%)',
      }}
    >
      <Box
        component="svg"
        viewBox="0 0 800 800"
        preserveAspectRatio="xMidYMid slice"
        sx={{
          width: '100%',
          height: '100%',
          opacity: 0.45,
        }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.8" />
            <stop offset="100%" stopColor="#2DD4BF" stopOpacity="0.35" />
          </linearGradient>
        </defs>
        <g fill="none" stroke={`url(#${gradientId})`} strokeWidth="1.2">
          <circle cx="400" cy="400" r="190" strokeDasharray="8 10" />
          <circle cx="400" cy="400" r="275" strokeOpacity="0.55" />
          <ellipse cx="400" cy="400" rx="340" ry="150" transform="rotate(-24 400 400)" />
          <ellipse cx="400" cy="400" rx="340" ry="150" transform="rotate(28 400 400)" />
          <polygon points="400,220 556,310 556,490 400,580 244,490 244,310" />
        </g>
      </Box>
    </Box>
  );
}
