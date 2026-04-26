import { View } from "react-native";
import { useTheme } from "../context/ThemeContext";

type IconName = "home" | "clock" | "list" | "person" | "leaf" | "store" | "star" | "chart" | "transfer" | "groups" | "plus" | "share" | "arrow-up-right" | "arrow-down-left";

export function Icon({
  name,
  color,
  size = 20,
}: {
  name: IconName;
  color?: string;
  size?: number;
}) {
  const { colors } = useTheme();
  const c = color ?? colors.textMuted;
  const s = size;
  const stroke = 1.75;

  switch (name) {
    case "home":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "flex-end" }}>
          <View style={{ width: s * 0.8, height: s * 0.55, borderWidth: stroke, borderColor: c, borderTopWidth: 0, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
          <View style={{ position: "absolute", top: s * 0.05, width: 0, height: 0, borderLeftWidth: s * 0.45, borderRightWidth: s * 0.45, borderBottomWidth: s * 0.4, borderLeftColor: "transparent", borderRightColor: "transparent", borderBottomColor: c }} />
        </View>
      );

    case "chart":
      return (
        <View style={{ width: s, height: s, flexDirection: "row", alignItems: "flex-end", justifyContent: "center", gap: s * 0.1, paddingBottom: s * 0.05 }}>
          <View style={{ width: s * 0.22, height: s * 0.45, backgroundColor: c, borderRadius: 2 }} />
          <View style={{ width: s * 0.22, height: s * 0.65, backgroundColor: c, borderRadius: 2 }} />
          <View style={{ width: s * 0.22, height: s * 0.85, backgroundColor: c, borderRadius: 2 }} />
          <View style={{ width: s * 0.22, height: s * 0.55, backgroundColor: c, borderRadius: 2 }} />
        </View>
      );

    case "store":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "flex-end" }}>
          <View style={{ width: s * 0.85, height: s * 0.5, borderWidth: stroke, borderColor: c, borderRadius: 2 }} />
          <View style={{ position: "absolute", top: s * 0.1, left: s * 0.1, right: s * 0.1, height: s * 0.3, borderWidth: stroke, borderColor: c, borderBottomWidth: 0, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
        </View>
      );

    case "person":
      return (
        <View style={{ width: s, height: s, alignItems: "center" }}>
          <View style={{ width: s * 0.5, height: s * 0.5, borderRadius: s * 0.25, borderWidth: stroke, borderColor: c, marginTop: s * 0.05 }} />
          <View style={{ width: s * 0.9, height: s * 0.45, borderTopLeftRadius: s * 0.45, borderTopRightRadius: s * 0.45, borderWidth: stroke, borderColor: c, borderBottomWidth: 0, marginTop: 2 }} />
        </View>
      );

    case "transfer":
      return (
        <View style={{ width: s, height: s, justifyContent: "center", gap: s * 0.15 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, height: stroke, backgroundColor: c }} />
            <View style={{ width: 0, height: 0, borderTopWidth: s * 0.15, borderBottomWidth: s * 0.15, borderLeftWidth: s * 0.2, borderTopColor: "transparent", borderBottomColor: "transparent", borderLeftColor: c }} />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 0, height: 0, borderTopWidth: s * 0.15, borderBottomWidth: s * 0.15, borderRightWidth: s * 0.2, borderTopColor: "transparent", borderBottomColor: "transparent", borderRightColor: c }} />
            <View style={{ flex: 1, height: stroke, backgroundColor: c }} />
          </View>
        </View>
      );

    case "groups":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}>
          <View style={{ flexDirection: "row", gap: -s * 0.1 }}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ width: s * 0.38, height: s * 0.38, borderRadius: s * 0.19, borderWidth: stroke, borderColor: c, backgroundColor: colors.bgBase, marginLeft: i > 0 ? -s * 0.12 : 0 }} />
            ))}
          </View>
        </View>
      );

    case "list":
      return (
        <View style={{ width: s, height: s, justifyContent: "space-between", paddingVertical: s * 0.15 }}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={{ height: stroke, backgroundColor: c, borderRadius: 1 }} />
          ))}
        </View>
      );

    case "clock":
      return (
        <View style={{ width: s, height: s, borderWidth: stroke, borderColor: c, borderRadius: s / 2, alignItems: "center", justifyContent: "center" }}>
          <View style={{ position: "absolute", top: s * 0.25, width: stroke, height: s * 0.28, backgroundColor: c }} />
          <View style={{ position: "absolute", top: s * 0.44, left: s * 0.44, width: s * 0.28, height: stroke, backgroundColor: c }} />
        </View>
      );

    case "star":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: s * 0.5, height: s * 0.5, borderWidth: stroke, borderColor: c, transform: [{ rotate: "45deg" }], borderRadius: 2 }} />
        </View>
      );

    case "leaf":
      return (
        <View style={{ width: s, height: s, borderWidth: stroke, borderColor: c, borderTopLeftRadius: s, borderBottomRightRadius: s, transform: [{ rotate: "-15deg" }] }} />
      );

    case "plus":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}>
          <View style={{ position: "absolute", width: s * 0.62, height: stroke, backgroundColor: c }} />
          <View style={{ position: "absolute", width: stroke, height: s * 0.62, backgroundColor: c }} />
        </View>
      );

    case "share":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 0, height: 0, borderLeftWidth: s * 0.26, borderRightWidth: s * 0.26, borderBottomWidth: s * 0.3, borderLeftColor: "transparent", borderRightColor: "transparent", borderBottomColor: c, position: "absolute", top: s * 0.1 }} />
          <View style={{ width: stroke, height: s * 0.38, backgroundColor: c, position: "absolute", top: s * 0.34 }} />
          <View style={{ width: s * 0.62, height: s * 0.42, borderLeftWidth: stroke, borderRightWidth: stroke, borderBottomWidth: stroke, borderColor: c, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, position: "absolute", bottom: s * 0.1 }} />
        </View>
      );

    case "arrow-up-right":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: s * 0.54, height: stroke, backgroundColor: c, transform: [{ rotate: "-45deg" }] }} />
          <View style={{ position: "absolute", top: s * 0.12, right: s * 0.12, width: s * 0.32, height: s * 0.32, borderTopWidth: stroke * 1.5, borderRightWidth: stroke * 1.5, borderColor: c }} />
        </View>
      );

    case "arrow-down-left":
      return (
        <View style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: s * 0.54, height: stroke, backgroundColor: c, transform: [{ rotate: "-45deg" }] }} />
          <View style={{ position: "absolute", bottom: s * 0.12, left: s * 0.12, width: s * 0.32, height: s * 0.32, borderBottomWidth: stroke * 1.5, borderLeftWidth: stroke * 1.5, borderColor: c }} />
        </View>
      );
  }
}
