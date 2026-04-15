import { View, TouchableOpacity, StyleSheet } from "react-native";
import { colors } from "../theme/tokens";
import { Icon } from "../components/Icon";

export type TabKey = "overview" | "groups" | "payments" | "account";

const TABS: { key: TabKey; icon: "home" | "clock" | "list" | "person" }[] = [
  { key: "overview", icon: "home" },
  { key: "groups", icon: "clock" },
  { key: "payments", icon: "list" },
  { key: "account", icon: "person" },
];

export function BottomNav({
  active,
  onChange,
}: {
  active: TabKey;
  onChange: (key: TabKey) => void;
}) {
  return (
    <View style={styles.bar}>
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        const tint = isActive ? colors.green : colors.textMuted;
        return (
          <TouchableOpacity
            key={tab.key}
            onPress={() => onChange(tab.key)}
            activeOpacity={0.7}
            style={styles.tab}
            accessibilityRole="button"
            accessibilityLabel={tab.key}
          >
            <Icon name={tab.icon} color={tint} size={22} />
            <View style={[styles.dot, { backgroundColor: isActive ? colors.green : "transparent" }]} />
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    backgroundColor: colors.bgSurface2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    paddingVertical: 10,
    paddingBottom: 22,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    marginTop: 4,
  },
});
