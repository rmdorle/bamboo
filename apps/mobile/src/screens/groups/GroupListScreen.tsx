import { useQuery } from "@tanstack/react-query";
import { CompositeNavigationProp, useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../lib/api";
import { useTheme } from "../../context/ThemeContext";
import { type ColorPalette, radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";
import { AppTabParamList, GroupsStackParamList } from "../../navigation/types";
import { useExchangeRate } from "../../hooks/useExchangeRate";
import { formatDual } from "../../utils/currency";

interface Group {
  id: string;
  name: string;
  contributionAmount: string;
  currency: string;
  frequency: string;
  maxMembers: number;
  status: string;
  payoutPosition: number;
  currentRound: {
    roundNumber: number;
    totalExpected: string;
    totalCollected: string;
    status: string;
  } | null;
}

interface DashboardData { allGroups: Group[] }

type Nav = CompositeNavigationProp<
  NativeStackNavigationProp<GroupsStackParamList, "GroupList">,
  BottomTabNavigationProp<AppTabParamList>
>;

async function fetchDashboard(): Promise<DashboardData> {
  const res = await api.get<{ data: DashboardData }>("/dashboard/member");
  return res.data.data;
}

export function GroupListScreen() {
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const navigation = useNavigation<Nav>();
  const rate = useExchangeRate();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["dashboard"],
    queryFn: fetchDashboard,
  });

  const groups = data?.allGroups ?? [];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <View style={styles.header}>
        <Text style={text.heading}>My circles</Text>
        <TouchableOpacity
          style={[styles.addBtn, { backgroundColor: colors.green }]}
          onPress={() => navigation.navigate("CreateGroup")}
          activeOpacity={0.8}
        >
          <Text style={styles.addBtnText}>+ New</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.green} />
        </View>
      ) : isError ? (
        <View style={styles.center}>
          <Text style={[text.label, { marginBottom: spacing.md }]}>Failed to load</Text>
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}
            onPress={() => refetch()}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 14 }}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : groups.length === 0 ? (
        <View style={styles.center}>
          <Text style={text.subheading}>No circles yet</Text>
          <Text style={[text.body, { marginTop: spacing.sm, textAlign: "center" }]}>
            Create or join a savings circle to get started.
          </Text>
          <TouchableOpacity
            style={[styles.btn, { marginTop: spacing.lg, borderColor: colors.green, backgroundColor: colors.bgSurface }]}
            onPress={() => navigation.navigate("CreateGroup")}
          >
            <Text style={{ color: colors.green, fontSize: 14, fontFamily: FONT_SEMIBOLD }}>Create a circle</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={groups}
          keyExtractor={(g) => g.id}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 100 }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
          renderItem={({ item }) => (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => navigation.navigate("GroupDetail", { groupId: item.id })}
            >
              <GroupRow group={item} rate={rate} colors={colors} text={text} />
            </TouchableOpacity>
          )}
        />
      )}
    </SafeAreaView>
  );
}

function GroupRow({
  group,
  rate,
  colors,
  text,
}: {
  group: Group;
  rate: number;
  colors: ColorPalette;
  text: ReturnType<typeof getTextStyles>;
}) {
  const round = group.currentRound;
  const collected = round ? Number(round.totalCollected) : 0;
  const expected = round ? Number(round.totalExpected) : 0;
  const progress = expected > 0 ? collected / expected : 0;

  const statusColor =
    group.status === "active" ? colors.green :
    group.status === "pending" ? colors.amber : colors.textMuted;

  return (
    <View style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
      <View style={styles.cardHead}>
        <View style={{ flex: 1 }}>
          <Text style={text.subheading} numberOfLines={1}>{group.name}</Text>
          <Text style={[text.caption, { marginTop: 2 }]}>
            {formatDual(group.contributionAmount, group.currency, rate)} ·{" "}
            {group.frequency.charAt(0).toUpperCase() + group.frequency.slice(1)} · {group.maxMembers} members
          </Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: statusColor + "22" }]}>
          <Text style={{ color: statusColor, fontSize: 10, fontFamily: FONT_BOLD }}>
            {group.status.toUpperCase()}
          </Text>
        </View>
      </View>
      {round && (
        <View style={{ marginTop: spacing.sm }}>
          <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
            <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: colors.green }]} />
          </View>
          <Text style={[text.caption, { marginTop: 4 }]}>
            Round {round.roundNumber} · {Math.round(progress * 100)}% collected
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
  addBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs + 2, borderRadius: radii.sm },
  addBtnText: { color: "#000", fontFamily: FONT_BOLD, fontSize: 13 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl },
  btn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.md },
  cardHead: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  statusBadge: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radii.sm },
  progressTrack: { height: 3, borderRadius: 2, overflow: "hidden" },
  progressFill: { height: "100%" },
});
