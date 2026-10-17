import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { useTheme } from "../../context/ThemeContext";
import { elevation, radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";
import { useExchangeRate } from "../../hooks/useExchangeRate";
import { formatDual } from "../../utils/currency";

interface ContributionHistoryItem {
  id: string;
  amount: string;
  currency: string;
  status: string;
  paidAt: string | null;
  transactionRef: string | null;
  paymentMethod: string | null;
  latenessRatio: number | null;
  round: {
    id: string;
    roundNumber: number;
    group: { id: string; name: string; currency: string };
  };
}

interface DashboardData {
  contributionHistory: ContributionHistoryItem[];
  nextDueDate: string | null;
}

async function fetchDashboard(): Promise<DashboardData> {
  const res = await api.get<{ data: DashboardData }>("/dashboard/member");
  return res.data.data;
}

type FilterTab = "all" | "confirmed" | "pending" | "missed";

function groupByDate(items: ContributionHistoryItem[]) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);

  const map = new Map<string, ContributionHistoryItem[]>();
  for (const item of items) {
    const d = item.paidAt ? new Date(item.paidAt) : null;
    let key: string;
    if (!d) {
      key = "Upcoming";
    } else {
      const day = new Date(d); day.setHours(0, 0, 0, 0);
      if (day.getTime() === today.getTime()) key = "Today";
      else if (day.getTime() === yesterday.getTime()) key = "Yesterday";
      else key = d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
    }
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(item);
  }

  return [...map.entries()].map(([label, items]) => ({ label, items }));
}

export function PaymentsScreen() {
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const [filter, setFilter] = useState<FilterTab>("all");

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["dashboard"],
    queryFn: fetchDashboard,
  });

  const all = data?.contributionHistory ?? [];
  const filtered = filter === "all" ? all : all.filter((c) => c.status === filter);
  const groups = groupByDate(filtered);

  type ListItem =
    | { type: "section"; label: string }
    | { type: "item"; item: ContributionHistoryItem; isLast: boolean; groupLabel: string }
    | { type: "empty" };

  const flatList: ListItem[] = [];
  for (const group of groups) {
    flatList.push({ type: "section", label: group.label });
    group.items.forEach((item, i) => {
      flatList.push({ type: "item", item, isLast: i === group.items.length - 1, groupLabel: group.label });
    });
  }
  if (filtered.length === 0 && !isLoading) flatList.push({ type: "empty" });

  if (isLoading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}><ActivityIndicator color={colors.green} size="large" /></View>
      </SafeAreaView>
    );
  }

  if (isError) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}>
          <Text style={[text.body, { marginBottom: spacing.md }]}>Failed to load</Text>
          <TouchableOpacity
            style={{ backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm + 2 }}
            onPress={() => refetch()}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 14, fontFamily: FONT_SEMIBOLD }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm }}>
        <Text style={{ fontSize: 24, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.5 }}>
          Transactions
        </Text>
      </View>

      {/* Filter pills */}
      <View style={{ flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.md }}>
        {(["all", "confirmed", "pending", "missed"] as FilterTab[]).map((f) => (
          <TouchableOpacity
            key={f}
            style={[
              { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
              filter === f
                ? { backgroundColor: colors.green, borderColor: colors.green }
                : { backgroundColor: colors.bgSurface, borderColor: colors.border },
            ]}
            onPress={() => setFilter(f)}
            activeOpacity={0.8}
          >
            <Text style={{ fontSize: 13, fontFamily: FONT_SEMIBOLD, color: filter === f ? "#000" : colors.textMuted }}>
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <FlatList
        data={flatList}
        keyExtractor={(item, index) => {
          if (item.type === "section") return `s-${item.label}`;
          if (item.type === "empty") return "empty";
          if (item.type === "item") return item.item.id ?? String(index);
          return String(index);
        }}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={isFetching && !isLoading}
            onRefresh={refetch}
            tintColor={colors.green}
          />
        }
        renderItem={({ item, index }) => {
          if (item.type === "section") {
            return (
              <Text style={{ fontSize: 11, fontFamily: FONT_BOLD, color: colors.textMuted, letterSpacing: 0.6, textTransform: "uppercase", marginTop: spacing.lg, marginBottom: spacing.xs }}>
                {item.label}
              </Text>
            );
          }
          if (item.type === "empty") {
            return (
              <View style={{ alignItems: "center", paddingVertical: spacing.xl * 2, paddingHorizontal: spacing.xl }}>
                <Text style={text.subheading}>No transactions</Text>
                <Text style={[text.body, { marginTop: spacing.sm, textAlign: "center" }]}>
                  {filter === "all"
                    ? "Your contribution history will appear here."
                    : `No ${filter} transactions.`}
                </Text>
              </View>
            );
          }
          const flatArr = flatList;
          const prevIsItem = index > 0 && flatArr[index - 1]?.type === "item";
          const nextIsItem = index < flatArr.length - 1 && flatArr[index + 1]?.type === "item";
          const isFirst = !prevIsItem;
          const isLastInGroup = !nextIsItem;

          return (
            <View
              style={[
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: spacing.md,
                  paddingHorizontal: spacing.md,
                  paddingVertical: 18,
                  backgroundColor: colors.bgSurface,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  borderTopWidth: 0,
                  borderBottomWidth: 0,
                },
                isFirst && { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radii.md, borderTopRightRadius: radii.md },
                isLastInGroup && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: radii.md, borderBottomRightRadius: radii.md },
                !isLastInGroup && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
                elevation.card,
              ]}
            >
              <PaymentRowContent item={item.item} isLast={item.isLast} />
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
}

function PaymentRowContent({ item }: { item: ContributionHistoryItem; isLast: boolean }) {
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const rate = useExchangeRate();
  const isMissed = item.status === "missed";
  const isConfirmed = item.status === "confirmed" || item.status === "paid_out";

  const iconBg = isConfirmed ? colors.bgAccentMuted : isMissed ? "rgba(226,75,74,0.12)" : colors.bgAction;
  const iconFg = isConfirmed ? colors.green : isMissed ? colors.red : colors.amber;
  const amountColor = isConfirmed ? colors.green : isMissed ? colors.red : colors.amber;

  return (
    <>
      <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: iconBg }}>
        <Icon name="transfer" color={iconFg} size={16} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontFamily: FONT_SEMIBOLD, color: colors.textPrimary, letterSpacing: -0.1 }}>
          {item.round.group.name}
        </Text>
        <Text style={[text.caption, { marginTop: 3 }]}>
          Round {item.round.roundNumber}
          {item.transactionRef ? `  ·  ${item.transactionRef.slice(0, 12)}…` : ""}
        </Text>
        {item.latenessRatio !== null && item.latenessRatio !== undefined && item.latenessRatio > 0 && (
          <Text style={{ color: colors.amber, fontSize: 11, marginTop: 2 }}>
            {Math.round(item.latenessRatio * 100)}% late
          </Text>
        )}
        {item.status === "pending" && (
          <TouchableOpacity
            style={{ marginTop: spacing.xs, backgroundColor: colors.green, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radii.sm, alignSelf: "flex-start" }}
            activeOpacity={0.8}
            onPress={() => Alert.alert("Coming soon", "Mobile payments available shortly.")}
          >
            <Text style={{ color: "#000", fontFamily: FONT_BOLD, fontSize: 11 }}>Pay now  →</Text>
          </TouchableOpacity>
        )}
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={{ fontSize: 14, fontFamily: FONT_BOLD, letterSpacing: -0.2, color: amountColor }}>
          {formatDual(item.amount, item.currency, rate)}
        </Text>
        <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, marginTop: 4, backgroundColor: amountColor + "20" }}>
          <Text style={{ fontSize: 9, fontFamily: FONT_BOLD, letterSpacing: 0.3, color: amountColor }}>
            {item.status.toUpperCase()}
          </Text>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
