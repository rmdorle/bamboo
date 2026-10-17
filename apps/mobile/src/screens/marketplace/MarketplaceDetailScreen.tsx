import { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../../context/ThemeContext";
import { MarketplaceStackParamList } from "../../navigation/types";
import { elevation, radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_BOLD, FONT_SEMIBOLD } from "../../theme/typography";
import { useExchangeRate } from "../../hooks/useExchangeRate";
import { formatDual } from "../../utils/currency";

type Props = NativeStackScreenProps<MarketplaceStackParamList, "MarketplaceDetail">;

interface Member {
  id: string;
  name: string;
  payoutPosition: number;
  status: "paid" | "pending" | "upcoming";
}

interface PayoutSchedule {
  round: number;
  recipientName: string;
  date: string;
  amount: number;
  currency: string;
  status: "completed" | "current" | "upcoming";
}

// Mock data for the detail view
const MOCK_MEMBERS: Record<string, Member[]> = {
  "1": [
    { id: "m1", name: "Chioma A.", payoutPosition: 1, status: "paid" },
    { id: "m2", name: "Emeka O.", payoutPosition: 2, status: "paid" },
    { id: "m3", name: "Ngozi I.", payoutPosition: 3, status: "pending" },
    { id: "m4", name: "Chidi K.", payoutPosition: 4, status: "upcoming" },
    { id: "m5", name: "Adaeze U.", payoutPosition: 5, status: "upcoming" },
    { id: "m6", name: "Obiora M.", payoutPosition: 6, status: "upcoming" },
    { id: "m7", name: "Ifeanyi P.", payoutPosition: 7, status: "upcoming" },
    { id: "m8", name: "Chiamaka E.", payoutPosition: 8, status: "upcoming" },
    { id: "m9", name: "Kenechukwu D.", payoutPosition: 9, status: "upcoming" },
  ],
  "2": [
    { id: "m1", name: "Marcus T.", payoutPosition: 1, status: "paid" },
    { id: "m2", name: "Jasmine W.", payoutPosition: 2, status: "pending" },
    { id: "m3", name: "DeShawn H.", payoutPosition: 3, status: "upcoming" },
    { id: "m4", name: "Aaliyah B.", payoutPosition: 4, status: "upcoming" },
    { id: "m5", name: "Tyrone C.", payoutPosition: 5, status: "upcoming" },
    { id: "m6", name: "Keisha M.", payoutPosition: 6, status: "upcoming" },
  ],
  "3": [
    { id: "m1", name: "Faith M.", payoutPosition: 1, status: "paid" },
    { id: "m2", name: "Grace W.", payoutPosition: 2, status: "paid" },
    { id: "m3", name: "Hope K.", payoutPosition: 3, status: "paid" },
    { id: "m4", name: "Joy N.", payoutPosition: 4, status: "pending" },
    { id: "m5", name: "Mercy O.", payoutPosition: 5, status: "upcoming" },
    { id: "m6", name: "Patience A.", payoutPosition: 6, status: "upcoming" },
    { id: "m7", name: "Blessing M.", payoutPosition: 7, status: "upcoming" },
    { id: "m8", name: "Favour T.", payoutPosition: 8, status: "upcoming" },
    { id: "m9", name: "Peace I.", payoutPosition: 9, status: "upcoming" },
    { id: "m10", name: "Love E.", payoutPosition: 10, status: "upcoming" },
  ],
  "4": [
    { id: "m1", name: "Kwame O.", payoutPosition: 1, status: "pending" },
    { id: "m2", name: "Ama K.", payoutPosition: 2, status: "upcoming" },
    { id: "m3", name: "Kofi B.", payoutPosition: 3, status: "upcoming" },
    { id: "m4", name: "Abena S.", payoutPosition: 4, status: "upcoming" },
  ],
  "5": [
    { id: "m1", name: "Amara S.", payoutPosition: 1, status: "paid" },
    { id: "m2", name: "Chukwu E.", payoutPosition: 2, status: "paid" },
    { id: "m3", name: "Fatima D.", payoutPosition: 3, status: "paid" },
    { id: "m4", name: "Olumide A.", payoutPosition: 4, status: "paid" },
    { id: "m5", name: "Yusuf M.", payoutPosition: 5, status: "paid" },
    { id: "m6", name: "Zainab O.", payoutPosition: 6, status: "paid" },
    { id: "m7", name: "Abdul K.", payoutPosition: 7, status: "paid" },
    { id: "m8", name: "Binta I.", payoutPosition: 8, status: "paid" },
    { id: "m9", name: "Chisom N.", payoutPosition: 9, status: "pending" },
    { id: "m10", name: "Dayo T.", payoutPosition: 10, status: "upcoming" },
    { id: "m11", name: "Ese P.", payoutPosition: 11, status: "upcoming" },
  ],
  "6": [
    { id: "m1", name: "David L.", payoutPosition: 1, status: "pending" },
    { id: "m2", name: "Sarah M.", payoutPosition: 2, status: "upcoming" },
  ],
};

const MOCK_SCHEDULES: Record<string, PayoutSchedule[]> = {
  "1": [
    { round: 1, recipientName: "Chioma A.", date: "Jan 15, 2026", amount: 600000, currency: "NGN", status: "completed" },
    { round: 2, recipientName: "Emeka O.", date: "Feb 15, 2026", amount: 600000, currency: "NGN", status: "completed" },
    { round: 3, recipientName: "Ngozi I.", date: "Mar 15, 2026", amount: 600000, currency: "NGN", status: "current" },
    { round: 4, recipientName: "Chidi K.", date: "Apr 15, 2026", amount: 600000, currency: "NGN", status: "upcoming" },
    { round: 5, recipientName: "Adaeze U.", date: "May 15, 2026", amount: 600000, currency: "NGN", status: "upcoming" },
    { round: 6, recipientName: "Obiora M.", date: "Jun 15, 2026", amount: 600000, currency: "NGN", status: "upcoming" },
  ],
  "2": [
    { round: 1, recipientName: "Marcus T.", date: "Mar 1, 2026", amount: 1600, currency: "USD", status: "completed" },
    { round: 2, recipientName: "Jasmine W.", date: "Mar 8, 2026", amount: 1600, currency: "USD", status: "current" },
    { round: 3, recipientName: "DeShawn H.", date: "Mar 15, 2026", amount: 1600, currency: "USD", status: "upcoming" },
    { round: 4, recipientName: "Aaliyah B.", date: "Mar 22, 2026", amount: 1600, currency: "USD", status: "upcoming" },
  ],
  "3": [
    { round: 1, recipientName: "Faith M.", date: "Jan 1, 2026", amount: 50000, currency: "KES", status: "completed" },
    { round: 2, recipientName: "Grace W.", date: "Jan 15, 2026", amount: 50000, currency: "KES", status: "completed" },
    { round: 3, recipientName: "Hope K.", date: "Feb 1, 2026", amount: 50000, currency: "KES", status: "completed" },
    { round: 4, recipientName: "Joy N.", date: "Feb 15, 2026", amount: 50000, currency: "KES", status: "current" },
    { round: 5, recipientName: "Mercy O.", date: "Mar 1, 2026", amount: 50000, currency: "KES", status: "upcoming" },
  ],
  "4": [
    { round: 1, recipientName: "Kwame O.", date: "Apr 1, 2026", amount: 7500, currency: "GHS", status: "current" },
    { round: 2, recipientName: "Ama K.", date: "May 1, 2026", amount: 7500, currency: "GHS", status: "upcoming" },
    { round: 3, recipientName: "Kofi B.", date: "Jun 1, 2026", amount: 7500, currency: "GHS", status: "upcoming" },
  ],
  "5": [
    { round: 1, recipientName: "Amara S.", date: "Jun 1, 2025", amount: 1800, currency: "GBP", status: "completed" },
    { round: 2, recipientName: "Chukwu E.", date: "Jul 1, 2025", amount: 1800, currency: "GBP", status: "completed" },
    { round: 3, recipientName: "Fatima D.", date: "Aug 1, 2025", amount: 1800, currency: "GBP", status: "completed" },
    { round: 4, recipientName: "Olumide A.", date: "Sep 1, 2025", amount: 1800, currency: "GBP", status: "completed" },
    { round: 5, recipientName: "Yusuf M.", date: "Oct 1, 2025", amount: 1800, currency: "GBP", status: "completed" },
    { round: 6, recipientName: "Zainab O.", date: "Nov 1, 2025", amount: 1800, currency: "GBP", status: "completed" },
    { round: 7, recipientName: "Abdul K.", date: "Dec 1, 2025", amount: 1800, currency: "GBP", status: "completed" },
    { round: 8, recipientName: "Binta I.", date: "Jan 1, 2026", amount: 1800, currency: "GBP", status: "completed" },
    { round: 9, recipientName: "Chisom N.", date: "Feb 1, 2026", amount: 1800, currency: "GBP", status: "current" },
  ],
  "6": [
    { round: 1, recipientName: "David L.", date: "Apr 15, 2026", amount: 1500, currency: "CAD", status: "current" },
    { round: 2, recipientName: "Sarah M.", date: "May 1, 2026", amount: 1500, currency: "CAD", status: "upcoming" },
  ],
};

const LISTING_NAMES: Record<string, string> = {
  "1": "Lagos Tech Savers",
  "2": "Brooklyn Builders",
  "3": "Nairobi Nurses Circle",
  "4": "Accra Entrepreneurs",
  "5": "London Diaspora Fund",
  "6": "Toronto Community Pool",
};

export function MarketplaceDetailScreen({ route }: Props) {
  const { listingId } = route.params;
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const rate = useExchangeRate();

  const members = MOCK_MEMBERS[listingId] ?? [];
  const schedules = MOCK_SCHEDULES[listingId] ?? [];
  const circleName = LISTING_NAMES[listingId] ?? "Circle";

  const getStatusColor = (status: string) => {
    switch (status) {
      case "paid":
      case "completed":
        return colors.green;
      case "pending":
      case "current":
        return colors.amber;
      default:
        return colors.textMuted;
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case "paid":
        return "Received";
      case "pending":
        return "This round";
      case "upcoming":
        return "Waiting";
      case "completed":
        return "Paid";
      case "current":
        return "In progress";
      default:
        return status;
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={{ fontSize: 9, letterSpacing: 1.8, fontFamily: FONT_BOLD, color: colors.textMuted }}>
            CIRCLE DETAILS
          </Text>
          <Text style={{ fontSize: 22, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.5, marginTop: 4 }}>
            {circleName}
          </Text>
        </View>

        {/* Members Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Members ({members.length})
          </Text>
          <View style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }, elevation.card]}>
            {members.map((member, idx) => (
              <View
                key={member.id}
                style={[
                  styles.memberRow,
                  idx < members.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
                ]}
              >
                <View style={[styles.positionBadge, { backgroundColor: colors.bgAction }]}>
                  <Text style={{ fontSize: 12, fontFamily: FONT_BOLD, color: colors.textSecondary }}>
                    #{member.payoutPosition}
                  </Text>
                </View>
                <Text style={[styles.memberName, { color: colors.textPrimary }]} numberOfLines={1}>
                  {member.name}
                </Text>
                <View style={[styles.statusBadge, { backgroundColor: getStatusColor(member.status) + "20" }]}>
                  <Text style={{ fontSize: 10, fontFamily: FONT_SEMIBOLD, color: getStatusColor(member.status) }}>
                    {getStatusLabel(member.status)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Payout Schedule Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Payout Schedule
          </Text>
          <View style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }, elevation.card]}>
            {schedules.map((schedule, idx) => (
              <View
                key={schedule.round}
                style={[
                  styles.scheduleRow,
                  idx < schedules.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
                ]}
              >
                <View style={styles.scheduleLeft}>
                  <View style={[styles.roundBadge, { backgroundColor: getStatusColor(schedule.status) + "20" }]}>
                    <Text style={{ fontSize: 10, fontFamily: FONT_BOLD, color: getStatusColor(schedule.status) }}>
                      R{schedule.round}
                    </Text>
                  </View>
                  <View style={styles.scheduleInfo}>
                    <Text style={{ fontSize: 14, fontFamily: FONT_SEMIBOLD, color: colors.textPrimary }}>
                      {schedule.recipientName}
                    </Text>
                    <Text style={[text.caption, { marginTop: 2 }]}>{schedule.date}</Text>
                  </View>
                </View>
                <View style={styles.scheduleRight}>
                  <Text style={{ fontSize: 14, fontFamily: FONT_BOLD, color: colors.textPrimary }}>
                    {formatDual(schedule.amount, schedule.currency, rate)}
                  </Text>
                  <Text style={[text.caption, { marginTop: 2, textAlign: "right", color: getStatusColor(schedule.status) }]}>
                    {getStatusLabel(schedule.status)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Apply Button */}
        <TouchableOpacity
          style={[styles.applyBtn, { backgroundColor: colors.green }]}
          activeOpacity={0.8}
          onPress={() => {}}
        >
          <Text style={{ color: "#000", fontFamily: FONT_BOLD, fontSize: 15 }}>Apply to join this circle</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingHorizontal: spacing.lg,
    paddingBottom: 120,
  },
  header: {
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  section: {
    marginTop: spacing.lg,
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: FONT_BOLD,
    marginBottom: spacing.sm,
    letterSpacing: -0.2,
  },
  card: {
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  positionBadge: {
    width: 32,
    height: 32,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  memberName: {
    flex: 1,
    fontSize: 14,
    fontFamily: FONT_SEMIBOLD,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.sm,
  },
  scheduleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  scheduleLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flex: 1,
  },
  roundBadge: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  scheduleInfo: {
    flex: 1,
  },
  scheduleRight: {
    alignItems: "flex-end",
  },
  applyBtn: {
    marginTop: spacing.xl,
    borderRadius: radii.md,
    paddingVertical: 16,
    alignItems: "center",
  },
});
