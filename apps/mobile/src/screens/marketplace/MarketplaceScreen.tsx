import { useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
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
import { MarketplaceStackParamList } from "../../navigation/types";
import { elevation, radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_BOLD } from "../../theme/typography";
import { useExchangeRate } from "../../hooks/useExchangeRate";
import { formatDual } from "../../utils/currency";

interface MarketplaceListing {
  id: string;
  name: string;
  contributionAmount: number;
  currency: string;
  frequency: string;
  maxMembers: number;
  currentMembers: number;
  adminName: string | null;
}

const MOCK_LISTINGS: MarketplaceListing[] = [
  {
    id: "1",
    name: "Lagos Tech Savers",
    contributionAmount: 50000,
    currency: "NGN",
    frequency: "monthly",
    maxMembers: 12,
    currentMembers: 9,
    adminName: "Chioma A.",
  },
  {
    id: "2",
    name: "Brooklyn Builders",
    contributionAmount: 200,
    currency: "USD",
    frequency: "weekly",
    maxMembers: 8,
    currentMembers: 6,
    adminName: "Marcus T.",
  },
  {
    id: "3",
    name: "Nairobi Nurses Circle",
    contributionAmount: 5000,
    currency: "KES",
    frequency: "biweekly",
    maxMembers: 10,
    currentMembers: 10,
    adminName: "Faith M.",
  },
  {
    id: "4",
    name: "Accra Entrepreneurs",
    contributionAmount: 500,
    currency: "GHS",
    frequency: "monthly",
    maxMembers: 15,
    currentMembers: 4,
    adminName: "Kwame O.",
  },
  {
    id: "5",
    name: "London Diaspora Fund",
    contributionAmount: 150,
    currency: "GBP",
    frequency: "monthly",
    maxMembers: 12,
    currentMembers: 11,
    adminName: "Amara S.",
  },
  {
    id: "6",
    name: "Toronto Community Pool",
    contributionAmount: 250,
    currency: "CAD",
    frequency: "biweekly",
    maxMembers: 6,
    currentMembers: 2,
    adminName: null,
  },
];

async function fetchListings(): Promise<MarketplaceListing[]> {
  try {
    const res = await api.get<{ data: MarketplaceListing[] }>("/marketplace");
    return res.data.data;
  } catch {
    // Return mock data for development
    return MOCK_LISTINGS;
  }
}

const FREQ_LABEL: Record<string, string> = {
  weekly: "Weekly",
  biweekly: "Bi-weekly",
  monthly: "Monthly",
};

export function MarketplaceScreen() {
  const { colors } = useTheme();
  const text = getTextStyles(colors);

  const query = useQuery({
    queryKey: ["marketplace"],
    queryFn: fetchListings,
    staleTime: 60_000,
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <View style={styles.headerBlock}>
        <Text style={{ fontSize: 30, fontFamily: "BitcountGridDouble-Regular", color: colors.green, letterSpacing: 1 }}>
          Bamboo
        </Text>
        <Text style={{ fontSize: 24, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.5, marginTop: 4 }}>
          Marketplace
        </Text>
        <Text style={[text.body, { marginTop: 6 }]}>Open circles looking for members</Text>
      </View>

      {query.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.green} size="large" />
        </View>
      ) : query.isError ? (
        <View style={styles.center}>
          <Text style={[text.body, { marginBottom: spacing.md, textAlign: "center" }]}>
            Couldn't load listings
          </Text>
          <TouchableOpacity
            onPress={() => query.refetch()}
            style={{ backgroundColor: colors.green, paddingHorizontal: 24, paddingVertical: 11, borderRadius: radii.md }}
          >
            <Text style={{ color: "#000", fontFamily: FONT_BOLD, fontSize: 13 }}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (query.data ?? []).length === 0 ? (
        <View style={styles.center}>
          <Text style={[text.body, { textAlign: "center" }]}>No open circles right now.</Text>
          <Text style={[text.caption, { marginTop: 6, textAlign: "center" }]}>
            Check back later or create your own.
          </Text>
        </View>
      ) : (
        <FlatList
          data={query.data}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => <ListingCard listing={item} />}
        />
      )}
    </SafeAreaView>
  );
}

type NavProp = NativeStackNavigationProp<MarketplaceStackParamList, "MarketplaceList">;

function ListingCard({ listing }: { listing: MarketplaceListing }) {
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const navigation = useNavigation<NavProp>();
  const rate = useExchangeRate();
  const spotsLeft = listing.maxMembers - listing.currentMembers;
  const pct = listing.maxMembers > 0 ? listing.currentMembers / listing.maxMembers : 0;
  const spotsColor = spotsLeft <= 2 ? colors.amber : colors.green;

  const handlePress = () => {
    navigation.navigate("MarketplaceDetail", { listingId: listing.id });
  };

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={handlePress}
      style={[
        elevation.card,
        {
          backgroundColor: colors.bgSurface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: radii.lg,
          padding: spacing.lg,
        },
      ]}
    >
      {/* Top row — name + frequency badge */}
      <View style={styles.cardTop}>
        <Text
          style={{ flex: 1, fontSize: 16, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.2 }}
          numberOfLines={1}
        >
          {listing.name}
        </Text>
        <View style={{ backgroundColor: colors.bgAccentMuted, borderRadius: radii.sm, paddingHorizontal: 9, paddingVertical: 4 }}>
          <Text style={{ fontSize: 10, fontFamily: FONT_BOLD, color: colors.green, letterSpacing: 0.3 }}>
            {FREQ_LABEL[listing.frequency] ?? listing.frequency}
          </Text>
        </View>
      </View>

      {/* Organizer */}
      <Text style={[text.caption, { marginTop: 5 }]}>
        Organised by {listing.adminName ?? "Anonymous"}
      </Text>

      {/* Amount */}
      <View style={styles.amountRow}>
        <Text style={{ fontSize: 22, fontFamily: FONT_BOLD, color: colors.green, letterSpacing: -0.5 }}>
          {formatDual(listing.contributionAmount, listing.currency, rate)}
        </Text>
        <Text style={[text.caption, { marginLeft: 6 }]}>per cycle</Text>
      </View>

      {/* Member fill progress */}
      <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
        <View style={[styles.progressFill, { width: `${Math.round(pct * 100)}%`, backgroundColor: colors.green }]} />
      </View>
      <View style={styles.progressMeta}>
        <Text style={text.caption}>
          {listing.currentMembers} / {listing.maxMembers} members
        </Text>
        <Text style={[text.caption, { color: spotsColor }]}>
          {spotsLeft} spot{spotsLeft !== 1 ? "s" : ""} left
        </Text>
      </View>

      {/* CTA */}
      <View
        style={{ marginTop: spacing.md, backgroundColor: colors.green, borderRadius: radii.md, paddingVertical: 13, alignItems: "center" }}
      >
        <Text style={{ color: "#000", fontFamily: FONT_BOLD, fontSize: 14 }}>View details</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  list: {
    paddingHorizontal: spacing.lg,
    paddingBottom: 120,
    gap: spacing.md,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "baseline",
    marginTop: spacing.md,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    marginTop: spacing.md,
    overflow: "hidden",
  },
  progressFill: { height: "100%", borderRadius: 2 },
  progressMeta: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: spacing.sm,
  },
});
