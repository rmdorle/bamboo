import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
import { elevation, radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";

interface BucketResult {
  score: number;
  maxPossible: number;
  subMetrics: Record<string, { score: number; weight: number }>;
}

interface NextAction {
  title: string;
  description: string;
  estimatedDelta: number;
  category: "quick_win" | "ongoing" | "one_time";
}

interface ScoreResult {
  score: number;
  tier: string;
  buckets: {
    paymentBehavior: BucketResult;
    cycleCommitment: BucketResult;
    tenureDepth: BucketResult;
    socialSignals: BucketResult;
    verification: BucketResult;
  };
  nextActions: NextAction[];
  metadata: { computedAt: string; probationActive: boolean; flags: string[] };
}

interface ScoreEvent {
  id: string;
  delta: number;
  reason: string;
  timestamp: string;
}

const TIER_COLOR: Record<string, string> = {
  bronze: "#CD7F32",
  silver: "#C0C0C0",
  gold: "#EF9F27",
  platinum: "#E5E4E2",
};

const BUCKET_LABELS: Record<string, string> = {
  paymentBehavior: "Payment behavior",
  cycleCommitment: "Cycle commitment",
  tenureDepth: "Tenure depth",
  socialSignals: "Social signals",
  verification: "Verification",
};

const BUCKET_MAX: Record<string, number> = {
  paymentBehavior: 500,
  cycleCommitment: 200,
  tenureDepth: 150,
  socialSignals: 100,
  verification: 50,
};

const MOCK_ACTIONS: NextAction[] = [
  {
    title: "Pay on time this round",
    description: "Your next payment is due in 3 days. On-time payments are the fastest way to build your score.",
    estimatedDelta: 15,
    category: "quick_win",
  },
  {
    title: "Verify your phone number",
    description: "Add a verified phone number to unlock trust bonuses.",
    estimatedDelta: 25,
    category: "one_time",
  },
  {
    title: "Complete your first cycle",
    description: "Finish all rounds in your current circle to earn the cycle completion bonus.",
    estimatedDelta: 40,
    category: "ongoing",
  },
  {
    title: "Invite a friend",
    description: "When someone you refer completes their first payment, you both earn points.",
    estimatedDelta: 10,
    category: "one_time",
  },
];

const CATEGORY_CONFIG: Record<string, { label: string; color: string }> = {
  quick_win: { label: "Quick win", color: "#22C55E" },
  ongoing: { label: "In progress", color: "#EF9F27" },
  one_time: { label: "One-time", color: "#8B5CF6" },
};

export function CircleScoreScreen() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const queryClient = useQueryClient();

  const scoreQuery = useQuery<ScoreResult>({
    queryKey: ["my-score", user?.id],
    queryFn: async () => {
      const res = await api.get<{ data: ScoreResult }>(`/score/${user!.id}`);
      return res.data.data;
    },
    enabled: !!user?.id,
  });

  const historyQuery = useQuery<ScoreEvent[]>({
    queryKey: ["my-score-history", user?.id],
    queryFn: async () => {
      const res = await api.get<{ data: ScoreEvent[] }>(`/score/${user!.id}/history?limit=20`);
      return res.data.data ?? [];
    },
    enabled: !!user?.id,
  });

  const recomputeMutation = useMutation({
    mutationFn: async () => { await api.post(`/score/${user!.id}/recompute`); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-score", user?.id] });
      queryClient.invalidateQueries({ queryKey: ["my-score-history", user?.id] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: unknown) => {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Failed to refresh score. Try again in 5 minutes.";
      Alert.alert("Error", msg);
    },
  });

  const score = scoreQuery.data;
  const history = historyQuery.data ?? [];
  const tierColor = TIER_COLOR[score?.tier ?? "bronze"] ?? colors.textMuted;

  if (scoreQuery.isLoading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}>
          <ActivityIndicator color={colors.green} size="large" />
        </View>
      </SafeAreaView>
    );
  }

  if (scoreQuery.isError || !score) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}>
          <Text style={[text.body, { marginBottom: spacing.md, textAlign: "center" }]}>
            Failed to load score
          </Text>
          <TouchableOpacity
            style={[styles.secondaryBtn, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}
            onPress={() => scoreQuery.refetch()}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 14, fontFamily: FONT_SEMIBOLD }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const bucketEntries = Object.entries(score.buckets) as [string, BucketResult][];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingHorizontal: spacing.lg }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={scoreQuery.isFetching && !scoreQuery.isLoading}
            onRefresh={() => { scoreQuery.refetch(); historyQuery.refetch(); }}
            tintColor={colors.green}
          />
        }
      >
        {/* Hero */}
        <View style={[styles.heroCard, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
          <Text style={[styles.heroEyebrow, { color: colors.textMuted }]}>CIRCLE SCORE</Text>
          <View style={styles.scoreRow}>
            <Text style={[styles.scoreFigure, { color: colors.textPrimary }]}>{score.score}</Text>
            <Text style={[styles.scoreMax, { color: colors.textMuted }]}>/1000</Text>
          </View>
          <View style={[styles.tierBadge, { backgroundColor: tierColor + "18", borderColor: tierColor }]}>
            <Text style={[styles.tierText, { color: tierColor }]}>{score.tier.toUpperCase()}</Text>
          </View>
          {score.metadata.flags.includes("new_user") && (
            <Text style={[text.caption, { marginTop: spacing.sm, textAlign: "center" }]}>
              Keep contributing to build your score.
            </Text>
          )}
          {score.metadata.probationActive && (
            <View style={[styles.probationBanner, { backgroundColor: colors.amber + "18", borderColor: colors.amber }]}>
              <Text style={{ color: colors.amber, fontSize: 12, lineHeight: 18 }}>
                Probationary period active — one more on-time payment to clear.
              </Text>
            </View>
          )}
          <TouchableOpacity
            style={[styles.refreshBtn, { backgroundColor: colors.bgBase, borderColor: colors.border }, recomputeMutation.isPending && { opacity: 0.45 }]}
            onPress={() => recomputeMutation.mutate()}
            disabled={recomputeMutation.isPending}
            activeOpacity={0.8}
          >
            {recomputeMutation.isPending ? (
              <ActivityIndicator color={colors.green} size="small" />
            ) : (
              <Text style={[styles.refreshBtnText, { color: colors.green }]}>Refresh score</Text>
            )}
          </TouchableOpacity>
          <Text style={[text.caption, { marginTop: spacing.xs }]}>
            Last computed{" "}
            {new Date(score.metadata.computedAt).toLocaleDateString("en-US", {
              month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
            })}
          </Text>
        </View>

        {/* Breakdown */}
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Score breakdown</Text>
        <View style={[styles.listCard, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
          {bucketEntries.map(([key, bucket], i) => {
            const max = BUCKET_MAX[key] ?? bucket.maxPossible;
            const pct = max > 0 ? bucket.score / max : 0;
            const barColor = pct < 0.4 ? colors.red : pct < 0.7 ? colors.amber : colors.green;
            return (
              <View key={key} style={[styles.bucketRow, i < bucketEntries.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle }]}>
                <View style={styles.bucketMeta}>
                  <Text style={[styles.bucketLabel, { color: colors.textPrimary }]}>{BUCKET_LABELS[key] ?? key}</Text>
                  <Text style={[styles.bucketFraction, { color: colors.textSecondary }]}>
                    {bucket.score}<Text style={{ color: colors.textMuted }}>/{max}</Text>
                  </Text>
                </View>
                <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                  <View style={[styles.progressFill, { width: `${Math.round(pct * 100)}%`, backgroundColor: barColor }]} />
                </View>
              </View>
            );
          })}
        </View>

        {/* How to improve */}
        {(() => {
          const actions = score.nextActions.length > 0 ? score.nextActions : MOCK_ACTIONS;
          return (
            <View style={styles.actionsSection}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>How to improve your score</Text>
              <Text style={[text.caption, { marginBottom: spacing.md, marginTop: -4 }]}>
                Complete these actions to boost your Circle Score
              </Text>
              {actions.map((action, i) => {
                const categoryConfig = CATEGORY_CONFIG[action.category] ?? CATEGORY_CONFIG.ongoing;
                return (
                  <View
                    key={i}
                    style={[
                      styles.actionCard,
                      elevation.card,
                      { backgroundColor: colors.bgSurface, borderColor: colors.border },
                    ]}
                  >
                    <View style={styles.actionHeader}>
                      <View style={[styles.categoryPill, { backgroundColor: categoryConfig.color + "18" }]}>
                        <Text style={[styles.categoryText, { color: categoryConfig.color }]}>
                          {categoryConfig.label}
                        </Text>
                      </View>
                      <View style={[styles.pointsBadge, { backgroundColor: colors.green }]}>
                        <Text style={styles.pointsText}>+{action.estimatedDelta} pts</Text>
                      </View>
                    </View>
                    <Text style={[styles.actionTitle, { color: colors.textPrimary }]}>{action.title}</Text>
                    <Text style={[styles.actionDesc, { color: colors.textSecondary }]}>{action.description}</Text>
                  </View>
                );
              })}
            </View>
          );
        })()}

        {/* Recent events */}
        {history.length > 0 && (
          <>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Recent events</Text>
            <View style={[styles.listCard, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
              <FlatList
                data={history}
                scrollEnabled={false}
                keyExtractor={(e) => e.id}
                renderItem={({ item, index }) => (
                  <View style={[styles.historyRow, index < history.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.historyReason, { color: colors.textPrimary }]}>{item.reason}</Text>
                      <Text style={[text.caption, { marginTop: 3 }]}>
                        {new Date(item.timestamp).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                      </Text>
                    </View>
                    <Text style={[styles.historyDelta, { color: item.delta >= 0 ? colors.green : colors.red }]}>
                      {item.delta >= 0 ? "+" : ""}{item.delta}
                    </Text>
                  </View>
                )}
              />
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 120 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  secondaryBtn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
  },
  heroCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
    alignItems: "center",
    marginTop: spacing.md,
    marginBottom: spacing.lg,
  },
  heroEyebrow: { fontSize: 9, letterSpacing: 1.5, fontFamily: FONT_BOLD },
  scoreRow: { flexDirection: "row", alignItems: "flex-end", marginTop: 6 },
  scoreFigure: { fontSize: 72, fontFamily: FONT_BOLD, letterSpacing: -3, lineHeight: 80 },
  scoreMax: { fontSize: 18, fontFamily: FONT_MEDIUM, marginBottom: 12, marginLeft: 4 },
  tierBadge: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radii.sm, borderWidth: 1, marginTop: spacing.sm, marginBottom: spacing.md },
  tierText: { fontSize: 11, fontFamily: FONT_BOLD, letterSpacing: 0.8 },
  probationBanner: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.sm, padding: spacing.sm, marginBottom: spacing.sm, width: "100%" },
  refreshBtn: { marginTop: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm + 2, minWidth: 140, alignItems: "center" },
  refreshBtnText: { fontSize: 13, fontFamily: FONT_SEMIBOLD },
  sectionTitle: { fontSize: 16, fontFamily: FONT_BOLD, letterSpacing: -0.2, marginBottom: spacing.sm, marginTop: spacing.xs },
  listCard: { borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden", marginBottom: spacing.lg },
  bucketRow: { paddingHorizontal: spacing.md, paddingVertical: 16 },
  bucketMeta: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: spacing.sm },
  bucketLabel: { fontSize: 13, fontFamily: FONT_SEMIBOLD },
  bucketFraction: { fontSize: 12, fontFamily: FONT_BOLD },
  progressTrack: { height: 6, borderRadius: 3, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 3 },
  actionCard: {
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  actionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: spacing.sm,
  },
  categoryPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  categoryText: {
    fontSize: 10,
    fontFamily: FONT_SEMIBOLD,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  pointsBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.sm,
  },
  pointsText: {
    fontSize: 12,
    fontFamily: FONT_BOLD,
    color: "#000",
  },
  actionTitle: {
    fontSize: 15,
    fontFamily: FONT_SEMIBOLD,
    letterSpacing: -0.2,
    marginBottom: 4,
  },
  actionDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  actionsSection: {
    marginBottom: spacing.md,
  },
  historyRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.md, paddingVertical: 16, gap: spacing.md },
  historyReason: { fontSize: 13, fontFamily: FONT_MEDIUM },
  historyDelta: { fontSize: 16, fontFamily: FONT_BOLD, minWidth: 44, textAlign: "right" },
});
