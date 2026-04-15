import { View } from "react-native";
import { colors } from "../theme/tokens";

type IconName = "home" | "clock" | "list" | "person" | "leaf";

/**
 * Minimal icon set built with plain Views (no svg dependency).
 * Each icon is rendered in a 20x20 box.
 */
export function Icon({
  name,
  color = colors.textMuted,
  size = 20,
}: {
  name: IconName;
  color?: string;
  size?: number;
}) {
  const s = size;
  const stroke = 1.75;

  switch (name) {
    case "home":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "flex-end" }}>
          <View
            style={{
              width: s * 0.8,
              height: s * 0.55,
              borderWidth: stroke,
              borderColor: color,
              borderTopWidth: 0,
              borderTopLeftRadius: 2,
              borderTopRightRadius: 2,
            }}
          />
          <View
            style={{
              position: "absolute",
              top: s * 0.05,
              width: 0,
              height: 0,
              borderLeftWidth: s * 0.45,
              borderRightWidth: s * 0.45,
              borderBottomWidth: s * 0.4,
              borderLeftColor: "transparent",
              borderRightColor: "transparent",
              borderBottomColor: color,
            }}
          />
        </View>
      );
    case "clock":
      return (
        <View
          style={{
            width: s,
            height: s,
            borderWidth: stroke,
            borderColor: color,
            borderRadius: s / 2,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View
            style={{
              position: "absolute",
              top: s * 0.25,
              width: stroke,
              height: s * 0.28,
              backgroundColor: color,
            }}
          />
          <View
            style={{
              position: "absolute",
              top: s * 0.44,
              left: s * 0.44,
              width: s * 0.28,
              height: stroke,
              backgroundColor: color,
            }}
          />
        </View>
      );
    case "list":
      return (
        <View style={{ width: s, height: s, justifyContent: "space-between", paddingVertical: s * 0.15 }}>
          {[0, 1, 2].map((i) => (
            <View
              key={i}
              style={{ height: stroke, backgroundColor: color, borderRadius: 1 }}
            />
          ))}
        </View>
      );
    case "person":
      return (
        <View style={{ width: s, height: s, alignItems: "center" }}>
          <View
            style={{
              width: s * 0.5,
              height: s * 0.5,
              borderRadius: s * 0.25,
              borderWidth: stroke,
              borderColor: color,
              marginTop: s * 0.05,
            }}
          />
          <View
            style={{
              width: s * 0.9,
              height: s * 0.45,
              borderTopLeftRadius: s * 0.45,
              borderTopRightRadius: s * 0.45,
              borderWidth: stroke,
              borderColor: color,
              borderBottomWidth: 0,
              marginTop: 2,
            }}
          />
        </View>
      );
    case "leaf":
      return (
        <View
          style={{
            width: s,
            height: s,
            borderWidth: stroke,
            borderColor: color,
            borderTopLeftRadius: s,
            borderBottomRightRadius: s,
            transform: [{ rotate: "-15deg" }],
          }}
        />
      );
  }
}
