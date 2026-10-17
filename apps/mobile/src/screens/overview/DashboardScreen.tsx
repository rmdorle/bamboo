import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import { CompositeNavigationProp } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { api } from "../../lib/api";
import { Icon } from "../../components/Icon";
import { radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_REGULAR, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";
import { AppTabParamList, HomeStackParamList } from "../../navigation/types";
import { useExchangeRate } from "../../hooks/useExchangeRate";
import { formatDual } from "../../utils/currency";

// ---------- Types ----------
interface CurrentRound {
  id: string;
  roundNumber: number;
  dueDate: string;
  totalExpected: string;
  totalCollected: string;
  status: string;
  recipient: { id: string; displayName: string | null } | null;
}

interface Group {
  id: string;
  name: string;
  adminId: string;
  contributionAmount: string;
  currency: string;
  frequency: string;
  maxMembers: number;
  status: string;
  payoutPosition: number;
  currentRound: CurrentRound | null;
}

interface ContributionHistoryItem {
  id: string;
  amount: string;
  currency: string;
  status: string;
  paidAt: string | null;
  round: {
    id: string;
    roundNumber: number;
    group: { id: string; name: string; currency: string };
  };
  transactionRef: string | null;
}

interface DashboardData {
  circleScore: { score: number; tier: string; onTimeRate: number; cyclesCompleted: number; trendDirection: number };
  allGroups: Group[];
  nextDueDate: string | null;
  contributionHistory: ContributionHistoryItem[];
}

async function fetchDashboard(): Promise<DashboardData> {
  const res = await api.get<{ data: DashboardData }>("/dashboard/member");
  return res.data.data;
}

// ---------- Helpers ----------
function getGreeting(): string {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return "Good morning";
  if (h >= 12 && h < 18) return "Good afternoon";
  if (h >= 18 && h < 22) return "Good evening";
  return "Hello";
}

const AVATAR_PALETTE: Array<{ bg: string; fg: string }> = [
  { bg: "#4A1B08", fg: "#F0997B" },
  { bg: "#4A1B0C", fg: "#F0997B" },
  { bg: "#3C3489", fg: "#CECBF6" },
  { bg: "#0C447C", fg: "#85B7EB" },
  { bg: "#633806", fg: "#FAC775" },
];

function getAvatarColor(name: string): { bg: string; fg: string } {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

const FREQ_DISPLAY: Record<string, string> = {
  weekly: "Weekly",
  biweekly: "Bi-weekly",
  monthly: "Monthly",
};

// ---------- Screen ----------
type TabNav = CompositeNavigationProp<
  NativeStackNavigationProp<HomeStackParamList, "Dashboard">,
  BottomTabNavigationProp<AppTabParamList>
>;

export function DashboardScreen() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const navigation = useNavigation<TabNav>();
  const rate = useExchangeRate();
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["dashboard"],
    queryFn: fetchDashboard,
  });

  const text = getTextStyles(colors);
  const greeting = getGreeting();
  const firstName = user?.displayName?.split(" ")[0] ?? "there";
  const initials = (user?.displayName ?? "?").slice(0, 2).toUpperCase();

  const walletBalance = 0;
  const lastTopUpAt: string | null = null;
  const walletSubtitle = lastTopUpAt
    ? `Last topped up ${new Date(lastTopUpAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
    : "Top up to get started";

  if (isLoading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}>
          <ActivityIndicator color={colors.green} size="large" />
        </View>
      </SafeAreaView>
    );
  }

  if (isError || !data) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}>
          <Text style={[text.body, { marginBottom: spacing.md, textAlign: "center" }]}>
            Failed to load dashboard
          </Text>
          <TouchableOpacity
            style={{ backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm + 2 }}
            onPress={() => refetch()}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 14, fontFamily: FONT_SEMIBOLD }}>Try again</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const activeGroups = data.allGroups.filter((g) => g.status === "active").slice(0, 3);
  const recentTxns = data.contributionHistory.slice(0, 5);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isFetching && !isLoading}
            onRefresh={refetch}
            tintColor={colors.green}
          />
        }
      >
        {/* ── Wordmark ── */}
        <View style={styles.brandRow}>
          <Text style={{ fontSize: 30, fontFamily: "BitcountGridDouble-Regular", color: colors.green, letterSpacing: 1 }}>
            Bamboo
          </Text>
        </View>

        {/* ── 1. Header ── */}
        <View style={styles.header}>
          <View>
            <Text style={{ fontSize: 13, color: colors.textSecondary, fontFamily: FONT_REGULAR }}>{greeting}</Text>
            <Text style={{ fontSize: 18, fontFamily: FONT_MEDIUM, color: colors.textPrimary, marginTop: 2 }}>{firstName}</Text>
          </View>
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.avatarGreenBg, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: colors.avatarGreenText, fontSize: 14, fontFamily: FONT_MEDIUM }}>{initials}</Text>
          </View>
        </View>

        {/* ── 2. Wallet Hero Card ── */}
        <View style={[styles.heroCard, { backgroundColor: colors.green }]}>
          <View style={styles.heroContent}>
            <Text style={{ fontSize: 12, color: "rgba(0,0,0,0.55)", letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 8 }}>
              AVAILABLE BALANCE
            </Text>
            <Text style={{ fontSize: 32, fontFamily: FONT_SEMIBOLD, color: "#000", letterSpacing: -0.5 }}>
              {formatDual(walletBalance, "LRD", rate)}
            </Text>
            <Text style={{ fontSize: 12, color: "rgba(0,0,0,0.5)", marginTop: 4 }}>{walletSubtitle}</Text>
          </View>
        </View>

        {/* ── 3. Quick Actions ── */}
        <View style={styles.actionsRow}>
          <QuickAction label="Pay now"    icon="transfer" onPress={() => navigation.navigate("Send")} />
          <QuickAction label="Join circle" icon="groups"  onPress={() => navigation.navigate("Marketplace", { screen: "MarketplaceList" })} />
          <QuickAction label="Create"     icon="plus"     onPress={() => navigation.navigate("CreateGroup")} />
          <QuickAction label="Invite"     icon="share"    onPress={() => {}} />
        </View>

        {/* ── 4. My Circles ── */}
        <SectionHeader
          title="My circles"
          linkLabel={activeGroups.length > 0 ? "View all" : undefined}
          onPress={activeGroups.length > 0 ? () => navigation.navigate("Account", { screen: "AccountMain" }) : undefined}
        />

        {activeGroups.length > 0 ? (
          <View style={[styles.listCard, { backgroundColor: colors.bgSurface }]}>
            {activeGroups.map((g, i) => (
              <CircleRow key={g.id} group={g} rate={rate} isLast={i === activeGroups.length - 1} />
            ))}
          </View>
        ) : (
          <View style={[styles.emptyCard, { backgroundColor: colors.bgSurface }]}>
            <Text style={{ fontSize: 16, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>No active circles</Text>
            <Text style={{ fontSize: 13, color: colors.textSecondary, textAlign: "center", marginTop: 6, marginBottom: 4 }}>
              Join or create a savings circle to get started
            </Text>
            <View style={styles.emptyBtnRow}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: colors.green, paddingVertical: 12, borderRadius: 999, alignItems: "center" }}
                onPress={() => navigation.navigate("Marketplace", { screen: "MarketplaceList" })}
                activeOpacity={0.8}
              >
                <Text style={{ color: "#000", fontSize: 13, fontFamily: FONT_SEMIBOLD }}>Browse marketplace</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, borderWidth: 0.5, borderColor: colors.divider, paddingVertical: 12, borderRadius: 999, alignItems: "center" }}
                activeOpacity={0.8}
                onPress={() => navigation.navigate("CreateGroup")}
              >
                <Text style={{ color: colors.textPrimary, fontSize: 13, fontFamily: FONT_MEDIUM }}>Create circle</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ── 5. Recent Transactions ── */}
        <SectionHeader
          title="Recent transactions"
          linkLabel={recentTxns.length > 0 ? "View all" : undefined}
          onPress={recentTxns.length > 0 ? () => navigation.navigate("Account", { screen: "Payments" } as never) : undefined}
        />

        <View style={[styles.listCard, { backgroundColor: colors.bgSurface }]}>
          {recentTxns.length > 0 ? (
            recentTxns.map((txn, i) => (
              <TxnRow key={txn.id} item={txn} rate={rate} isLast={i === recentTxns.length - 1} />
            ))
          ) : (
            <View style={styles.txnEmpty}>
              <Text style={{ fontSize: 13, color: colors.textSecondary }}>No transactions yet</Text>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// ---------- Quick Action button ----------
function QuickAction({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]["name"];
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity style={styles.actionItem} onPress={onPress} activeOpacity={0.7}>
      <View style={[styles.actionCircle, { backgroundColor: colors.bgSurface }]}>
        <Icon name={icon} color={colors.green} size={22} />
      </View>
      <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 6 }}>{label}</Text>
    </TouchableOpacity>
  );
}

// ---------- Section header ----------
function SectionHeader({
  title,
  linkLabel,
  onPress,
}: {
  title: string;
  linkLabel?: string;
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.sectionHeader}>
      <Text style={{ fontSize: 15, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>{title}</Text>
      {linkLabel && (
        <TouchableOpacity onPress={onPress} activeOpacity={0.7}>
          <Text style={{ fontSize: 12, color: colors.green }}>{linkLabel}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ---------- Circle row ----------
function CircleRow({ group, rate, isLast }: { group: Group; rate: number; isLast: boolean }) {
  const { colors } = useTheme();
  const round = group.currentRound;
  const freq = FREQ_DISPLAY[group.frequency] ?? group.frequency;
  const roundLabel = round ? `Round ${round.roundNumber} of ${group.maxMembers}` : "Pending";
  const avatar = getAvatarColor(group.name);

  return (
    <View style={[styles.row, !isLast && { borderBottomWidth: 0.5, borderBottomColor: colors.divider }]}>
      <View style={[styles.circleAvatar, { backgroundColor: avatar.bg }]}>
        <Text style={[styles.circleAvatarText, { color: avatar.fg }]}>
          {group.name.slice(0, 2).toUpperCase()}
        </Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>{group.name}</Text>
        <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>{freq}  ·  {roundLabel}</Text>
      </View>
      <Text style={{ fontSize: 14, fontFamily: FONT_MEDIUM, color: colors.green }}>
        {formatDual(group.contributionAmount, group.currency, rate)}
      </Text>
    </View>
  );
}

// ---------- Transaction row ----------
function TxnRow({ item, rate, isLast }: { item: ContributionHistoryItem; rate: number; isLast: boolean }) {
  const { colors } = useTheme();
  const isPaidOut = item.status === "paid_out";
  const isPending = item.status === "pending" || item.status === "missed";

  let iconName: Parameters<typeof Icon>[0]["name"];
  let iconBg: string;
  let iconFg: string;
  let amountColor: string;
  let sign: string;

  if (isPaidOut) {
    iconName = "arrow-down-left";
    iconBg = "rgba(212,98,42,0.15)";
    iconFg = "#D4622A";
    amountColor = colors.green;
    sign = "+";
  } else if (isPending) {
    iconName = "clock";
    iconBg = "rgba(239,159,39,0.15)";
    iconFg = "#EF9F27";
    amountColor = colors.amber;
    sign = "−";
  } else {
    iconName = "arrow-up-right";
    iconBg = "rgba(239,159,39,0.15)";
    iconFg = "#EF9F27";
    amountColor = colors.textPrimary;
    sign = "−";
  }

  const dateStr = item.paidAt
    ? new Date(item.paidAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : item.status.charAt(0).toUpperCase() + item.status.slice(1);

  return (
    <View style={[styles.row, !isLast && { borderBottomWidth: 0.5, borderBottomColor: colors.divider }]}>
      <View style={[styles.txnIcon, { backgroundColor: iconBg }]}>
        <Icon name={iconName} color={iconFg} size={16} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>{item.round.group.name}</Text>
        <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
          Round {item.round.roundNumber}  ·  {dateStr}
        </Text>
      </View>
      <Text style={{ fontSize: 14, fontFamily: FONT_MEDIUM, color: amountColor }}>
        {sign}{formatDual(item.amount, item.currency, rate)}
      </Text>
    </View>
  );
}

// ---------- Styles ----------
const styles = StyleSheet.create({
  scroll: { paddingBottom: 120 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl },

  // Wordmark
  brandRow: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 4,
  },

  // 1. Header
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },

  // 2. Wallet Hero
  heroCard: {
    borderRadius: 20,
    marginHorizontal: 20,
    padding: 24,
  },
  heroContent: {
    alignItems: "center",
    paddingVertical: 8,
  },

  // 3. Quick Actions
  actionsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 24,
    marginTop: 20,
    marginBottom: 24,
  },
  actionItem: { alignItems: "center" },
  actionCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
  },

  // 4 & 5. Section headers
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    marginBottom: 10,
  },

  // Shared list card
  listCard: {
    borderRadius: 16,
    marginHorizontal: 20,
    marginBottom: 20,
    overflow: "hidden",
  },

  // Shared row
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },

  // Circle avatars
  circleAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  circleAvatarText: { fontSize: 13, fontFamily: FONT_SEMIBOLD },

  // Transaction icon
  txnIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },

  // Empty states
  emptyCard: {
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: "center",
    marginHorizontal: 20,
    marginBottom: 20,
  },
  emptyBtnRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 16,
    width: "100%",
  },
  txnEmpty: {
    paddingVertical: 24,
    alignItems: "center",
  },
});
