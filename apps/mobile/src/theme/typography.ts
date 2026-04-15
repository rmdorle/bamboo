import { TextStyle } from "react-native";
import { colors } from "./tokens";

export const text = {
  heading: {
    fontSize: 22,
    fontWeight: "700",
    color: colors.textPrimary,
    letterSpacing: -0.5,
  },
  subheading: {
    fontSize: 17,
    fontWeight: "600",
    color: colors.textPrimary,
    letterSpacing: -0.3,
  },
  body: { fontSize: 14, color: colors.textSecondary },
  caption: { fontSize: 11, color: colors.textMuted },
  label: {
    fontSize: 10,
    color: colors.textMuted,
    letterSpacing: 0.08,
    textTransform: "uppercase",
  },
  amount: {
    fontSize: 32,
    fontWeight: "700",
    color: colors.textPrimary,
    letterSpacing: -1,
  },
  amountSmall: {
    fontSize: 18,
    fontWeight: "600",
    color: colors.textPrimary,
  },
} satisfies Record<string, TextStyle>;
