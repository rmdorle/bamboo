import { TextStyle } from "react-native";
import type { ColorPalette } from "./tokens";

export const FONT_REGULAR  = "PlusJakartaSans_400Regular";
export const FONT_MEDIUM   = "PlusJakartaSans_500Medium";
export const FONT_SEMIBOLD = "PlusJakartaSans_600SemiBold";
export const FONT_BOLD     = "PlusJakartaSans_700Bold";

export function getTextStyles(c: ColorPalette): Record<string, TextStyle> {
  return {
    heading:     { fontFamily: FONT_BOLD,     fontSize: 20, color: c.textPrimary, letterSpacing: -0.4 },
    subheading:  { fontFamily: FONT_SEMIBOLD,  fontSize: 16, color: c.textPrimary, letterSpacing: -0.2 },
    body:        { fontFamily: FONT_REGULAR,   fontSize: 15, color: c.textSecondary, lineHeight: 22 },
    caption:     { fontFamily: FONT_REGULAR,   fontSize: 12, color: c.textMuted, lineHeight: 17 },
    label:       { fontFamily: FONT_SEMIBOLD,  fontSize: 11, color: c.textMuted, letterSpacing: 0.5, textTransform: "uppercase" },
    amount:      { fontFamily: FONT_BOLD,      fontSize: 32, color: c.textPrimary, letterSpacing: -1 },
    amountSmall: { fontFamily: FONT_SEMIBOLD,  fontSize: 18, color: c.textPrimary, letterSpacing: -0.3 },
  };
}

// Backward-compat: static text styles using the dark palette (for screens not yet migrated)
import { darkColors } from "./tokens";
export const text = getTextStyles(darkColors);
