import {
  FlatList,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { colors, radii, spacing } from "../theme/tokens";
import { text } from "../theme/typography";

interface Group {
  id: string;
  name: string;
  contribution: string;
  frequency: string;
  progress: number;
  round: number;
}

interface Metric {
  id: string;
  label: string;
  value: string;
  sub?: string;
}

interface Txn {
  id: string;
  name: string;
  ref: string;
  amount: string;
  direction: "in" | "out";
}

const MOCK = {
  name: "Robert",
  initials: "RD",
  hero: {
    label: "NEXT PAYOUT",
    amount: "$2,400",
    subtitle: "L$432,000 · Cornerstone Savings · Round 4",
  },
  metrics: [
    { id: "r", label: "Reliability", value: "98", sub: "Great" },
    { id: "g", label: "Active groups", value: "3" },
    { id: "d", label: "Next due", value: "Apr 22" },
    { id: "s", label: "Streak", value: "12" },
  ] as Metric[],
  groups: [
    {
      id: "g1",
      name: "Cornerstone Savings",
      contribution: "$200",
      frequency: "Monthly",
      progress: 0.72,
      round: 4,
    },
    {
      id: "g2",
      name: "Market Women's Circle",
      contribution: "L$15,000",
      frequency: "Weekly",
      progress: 0.45,
      round: 2,
    },
  ] as Group[],
  txns: [
    { id: "t1", name: "Cornerstone · Round 3", ref: "REF-83421", amount: "$200", direction: "out" },
    { id: "t2", name: "Payout · Round 2", ref: "REF-80012", amount: "$2,400", direction: "in" },
    { id: "t3", name: "Market Circle · Round 2", ref: "REF-79118", amount: "L$15,000", direction: "out" },
    { id: "t4", name: "Cornerstone · Round 2", ref: "REF-77204", amount: "$200", direction: "out" },
  ] as Txn[],
};

export function MemberDashboardScreen() {
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xl }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <View>
            <Text style={text.caption}>Good morning</Text>
            <Text style={[text.heading, { marginTop: 2 }]}>{MOCK.name}</Text>
          </View>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{MOCK.initials}</Text>
          </View>
        </View>

        <HeroCard />

        <View style={styles.metricsGrid}>
          {MOCK.metrics.map((m) => (
            <MetricCard key={m.id} metric={m} />
          ))}
        </View>

        <Text style={[text.label, styles.sectionLabel]}>Your groups</Text>
        {MOCK.groups.map((g) => (
          <GroupCard key={g.id} group={g} />
        ))}

        <Text style={[text.label, styles.sectionLabel]}>Recent activity</Text>
        <View style={styles.txnContainer}>
          <FlatList
            data={MOCK.txns}
            scrollEnabled={false}
            keyExtractor={(t) => t.id}
            renderItem={({ item, index }) => (
              <TxnRow txn={item} isLast={index === MOCK.txns.length - 1} />
            )}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function HeroCard() {
  return (
    <View style={styles.hero}>
      <Text style={styles.heroLabel}>{MOCK.hero.label}</Text>
      <Text style={styles.heroAmount}>{MOCK.hero.amount}</Text>
      <Text style={styles.heroSub}>{MOCK.hero.subtitle}</Text>
      <View style={styles.heroButtons}>
        <TouchableOpacity style={styles.heroBtn} activeOpacity={0.8}>
          <Text style={styles.heroBtnText}>Pay now</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.heroBtn} activeOpacity={0.8}>
          <Text style={styles.heroBtnText}>View group</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function MetricCard({ metric }: { metric: Metric }) {
  return (
    <View style={styles.metricCard}>
      <Text style={text.label}>{metric.label}</Text>
      <Text style={[text.amountSmall, { marginTop: 6 }]}>{metric.value}</Text>
      {metric.sub && (
        <Text style={[text.caption, { color: colors.green, marginTop: 2 }]}>{metric.sub}</Text>
      )}
    </View>
  );
}

function GroupCard({ group }: { group: Group }) {
  return (
    <View style={styles.groupCard}>
      <View style={styles.groupHead}>
        <Text style={text.subheading}>{group.name}</Text>
        <Text style={text.caption}>Round {group.round}</Text>
      </View>
      <Text style={[text.caption, { marginTop: 2 }]}>
        {group.contribution} · {group.frequency}
      </Text>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.round(group.progress * 100)}%` }]} />
      </View>
    </View>
  );
}

function TxnRow({ txn, isLast }: { txn: Txn; isLast: boolean }) {
  const received = txn.direction === "in";
  const iconBg = received ? colors.bgAccentMuted : colors.bgSurface2;
  const iconFg = received ? colors.green : colors.textSecondary;
  const amountColor = received ? colors.green : colors.textSecondary;
  return (
    <View
      style={[
        styles.txnRow,
        {
          borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
          borderBottomColor: colors.borderSubtle,
        },
      ]}
    >
      <View style={[styles.txnIcon, { backgroundColor: iconBg }]}>
        <Text style={{ color: iconFg, fontSize: 13, fontWeight: "700" }}>
          {received ? "↓" : "↑"}
        </Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: "500", color: colors.textPrimary }}>
          {txn.name}
        </Text>
        <Text style={[text.caption, { fontFamily: "Menlo", marginTop: 2 }]}>{txn.ref}</Text>
      </View>
      <Text style={{ fontSize: 14, fontWeight: "600", color: amountColor }}>
        {received ? "+" : "−"}
        {txn.amount}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: spacing.md,
    marginBottom: spacing.lg,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bgAccentMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.green, fontSize: 13, fontWeight: "700" },

  hero: {
    backgroundColor: colors.green,
    borderRadius: radii.xl,
    padding: spacing.xl,
  },
  heroLabel: {
    fontSize: 9,
    color: "rgba(0,0,0,0.5)",
    letterSpacing: 0.72,
    fontWeight: "700",
  },
  heroAmount: {
    fontSize: 30,
    fontWeight: "700",
    color: "#000",
    letterSpacing: -1,
    marginTop: 6,
  },
  heroSub: {
    fontSize: 10,
    color: "rgba(0,0,0,0.45)",
    marginTop: 4,
  },
  heroButtons: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg },
  heroBtn: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.12)",
    paddingVertical: 10,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  heroBtnText: { color: "#000", fontWeight: "600", fontSize: 12 },

  metricsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  metricCard: {
    flexBasis: "48.5%",
    flexGrow: 1,
    backgroundColor: colors.bgSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
  },

  sectionLabel: { marginTop: spacing.lg, marginBottom: spacing.sm },

  groupCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  groupHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  progressTrack: {
    height: 3,
    backgroundColor: colors.border,
    borderRadius: 2,
    marginTop: spacing.md,
    overflow: "hidden",
  },
  progressFill: { height: "100%", backgroundColor: colors.green },

  txnContainer: {
    backgroundColor: colors.bgSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: "hidden",
  },
  txnRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  txnIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
});
