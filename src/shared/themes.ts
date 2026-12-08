export type ThemeId =
  | 'dark'
  | 'light'
  | 'sakura'
  | 'lukewarm-ocean'
  | 'deep-ocean'
  | 'kaiju-8'
  | 'matcha'
  | 'nord'
  | 'amber-noir';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  description: string;
  shellBg: string;
  surfaceBg: string;
  accent: string;
  isLight?: boolean;
}

export const THEMES: ThemeDefinition[] = [
  {
    id: 'dark',
    name: 'Sober Dark',
    description: 'Neutral matte graphite with indigo accent',
    shellBg: '#111113',
    surfaceBg: '#18181b',
    accent: '#6366f1',
  },
  {
    id: 'light',
    name: 'Sober Light',
    description: 'Crisp studio paper with soft contrast',
    shellBg: '#f2f2f5',
    surfaceBg: '#ffffff',
    accent: '#4f46e5',
    isLight: true,
  },
  {
    id: 'sakura',
    name: 'Sakura',
    description: 'Deep plum obsidian with muted blossom pink',
    shellBg: '#171216',
    surfaceBg: '#211920',
    accent: '#f4a4b8',
  },
  {
    id: 'lukewarm-ocean',
    name: 'Lukewarm Ocean',
    description: 'Calm teal slate with soft seafoam cyan',
    shellBg: '#101b22',
    surfaceBg: '#16252e',
    accent: '#4fd1c5',
  },
  {
    id: 'deep-ocean',
    name: 'Deep Ocean',
    description: 'Abyssal midnight navy with clear sky blue',
    shellBg: '#080d17',
    surfaceBg: '#0f172a',
    accent: '#38bdf8',
  },
  {
    id: 'kaiju-8',
    name: 'Kaiju No. 8',
    description: 'Defense Force tactical carbon with neon cyan',
    shellBg: '#0c0f14',
    surfaceBg: '#141922',
    accent: '#00e5ff',
  },
  {
    id: 'matcha',
    name: 'Matcha Zen',
    description: 'Quiet moss charcoal with herbal sage',
    shellBg: '#111613',
    surfaceBg: '#18201b',
    accent: '#84cc96',
  },
  {
    id: 'nord',
    name: 'Nordic Frost',
    description: 'Arctic slate blue with glacier frost',
    shellBg: '#1e2430',
    surfaceBg: '#262e3d',
    accent: '#88c0d0',
  },
  {
    id: 'amber-noir',
    name: 'Amber Noir',
    description: 'Warm espresso black with brushed gold',
    shellBg: '#141210',
    surfaceBg: '#1d1916',
    accent: '#e5a95c',
  },
];

export function getThemeDefinition(id: string): ThemeDefinition {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
