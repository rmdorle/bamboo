export const darkColors = {
  bgBase: "#1C1C1A",
  bgSurface: "#252523",
  bgSurface2: "#18181A",
  bgCard: "#2A2A28",
  bgAction: "#323230",
  bgAccentMuted: "#2B1508",
  heroGradientTop: "#2A3875",
  heroGradientMid: "#0F1733",
  heroGradientBot: "#1A2347",
  green: "#D4622A",
  greenDark: "#A84A18",
  amber: "#EF9F27",
  red: "#E24B4A",
  border: "#2C2C2A",
  borderAction: "#2e2e34",
  borderSubtle: "#222220",
  textPrimary: "#FFFFFF",
  textSecondary: "#A0A0A8",
  textMuted: "#555552",
  shadow: "#000000",
  avatarGreenBg: "#4A1B08",
  avatarGreenText: "#F0997B",
  divider: "#2A2A28",
} as const;

export const lightColors = {
  bgBase: "#FAFAF8",
  bgSurface: "#FFFFFF",
  bgSurface2: "#F2F2EF",
  bgCard: "#FFFFFF",
  bgAction: "#EFEFEC",
  bgAccentMuted: "#FBE8DF",
  heroGradientTop: "#E8EBF5",
  heroGradientMid: "#F0F3FB",
  heroGradientBot: "#E5E8F3",
  green: "#C85B24",
  greenDark: "#A04518",
  amber: "#D4850A",
  red: "#D63939",
  border: "#E0E0DC",
  borderAction: "#DCDCE0",
  borderSubtle: "#EBEBEA",
  textPrimary: "#111110",
  textSecondary: "#5A5A62",
  textMuted: "#9A9A94",
  shadow: "#000000",
  avatarGreenBg: "#FBE8DF",
  avatarGreenText: "#C85B24",
  divider: "#E8E8E4",
} as const;

export type ColorPalette = { [K in keyof typeof darkColors]: string };

// Backward-compat alias used by files not yet on useTheme()
export const colors = darkColors;

export const radii = { sm: 10, md: 14, lg: 18, xl: 22 } as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const elevation = {
  card: {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
    elevation: 5,
  },
  hero: {
    shadowColor: "#1C2B4A",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.6,
    shadowRadius: 20,
    elevation: 10,
  },
} as const;
