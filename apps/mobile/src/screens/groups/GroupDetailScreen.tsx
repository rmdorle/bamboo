import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { RouteProp, useNavigation, useRoute } from "@react-navigation/native";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text, TextInput } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";

import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { api } from "../../lib/api";
import { radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";
import { GroupsStackParamList } from "../../navigation/types";
import { useExchangeRate } from "../../hooks/useExchangeRate";
import { formatDual } from "../../utils/currency";

// ---------- Types ----------
interface SuggestedUser {
  id: string;
  displayName: string | null;
  phoneNumber: string;
  tier: string;
}

interface Member {
  id: string;
  userId: string;
  payoutPosition: number;
  status: string;
  user: { id: string; phoneNumber: string; displayName: string | null };
}

interface GroupDetail {
  id: string;
  name: string;
  adminId: string;
  contributionAmount: string;
  currency: string;
  frequency: string;
  maxMembers: number;
  status: string;
  description: string | null;
  slotsPerMember?: number;
  members: Member[];
  currentRound: {
    id: string;
    roundNumber: number;
    dueDate: string | null;
    totalExpected: string;
    totalCollected: string;
    status: "pending" | "active" | "completed" | "forfeited";
    recipient: { id: string; displayName: string | null } | null;
  } | null;
}

type RouteT = RouteProp<GroupsStackParamList, "GroupDetail">;
type NavT = NativeStackNavigationProp<GroupsStackParamList, "GroupDetail">;

function getTierColor(tier: string): string {
  switch (tier.toLowerCase()) {
    case "bronze":   return "#CD7F32";
    case "silver":   return "#A0A0A8";
    case "gold":     return "#FFD700";
    case "platinum": return "#E5E4E2";
    default:         return "#A0A0A8";
  }
}

// ---------- Screen ----------
export function GroupDetailScreen() {
  const route = useRoute<RouteT>();
  const navigation = useNavigation<NavT>();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const { groupId } = route.params;

  const [invitePhone, setInvitePhone] = useState("");
  const [inviteVisible, setInviteVisible] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [selectedSuggestion, setSelectedSuggestion] = useState<string | null>(null);

  const { data: suggestions = [] } = useQuery({
    queryKey: ["group-suggestions", groupId],
    queryFn: async (): Promise<SuggestedUser[]> => {
      const res = await api.get<{ data: SuggestedUser[] }>(`/groups/${groupId}/suggestions`);
      return res.data.data;
    },
    enabled: inviteVisible,
    staleTime: 60_000,
  });

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["group", groupId],
    queryFn: async (): Promise<GroupDetail> => {
      const res = await api.get<{ data: GroupDetail }>(`/groups/${groupId}`);
      return res.data.data;
    },
  });

  const activateMutation = useMutation({
    mutationFn: async () => {
      await api.post(`/groups/${groupId}/activate`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["group", groupId] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      Alert.alert("Circle activated", "Your circle is now active.");
    },
    onError: (e: unknown) => {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Failed to activate circle.";
      Alert.alert("Error", msg);
    },
  });

  const inviteMutation = useMutation({
    mutationFn: async (phone: string) => {
      await api.post(`/groups/${groupId}/members`, { phoneNumber: phone });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["group", groupId] });
      setInviteVisible(false);
      setInvitePhone("");
      setInviteError(null);
      Alert.alert("Invited", "Member has been added to the circle.");
    },
    onError: (e: unknown) => {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Failed to invite member.";
      setInviteError(msg);
    },
  });

  const activeMembers = data ? data.members.filter((m) => m.status === "active") : [];

  const randomizeMutation = useMutation({
    mutationFn: async (members: Member[]) => {
      await api.put(`/groups/${groupId}/positions`, { orderedUserIds: members.map((m) => m.userId), randomize: true });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["group", groupId] });
      Alert.alert("Positions randomized", "Payout order has been set randomly.");
    },
    onError: (e: unknown) => {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Failed to randomize.";
      Alert.alert("Error", msg);
    },
  });

  const rate = useExchangeRate();
  const isAdmin = data?.adminId === user?.id;

  const statusColor = (s: string) =>
    s === "active" ? colors.green : s === "forming" ? colors.amber : s === "forfeited" ? colors.red : colors.textMuted;
  const memberStatusColor = (s: string) =>
    s === "active" ? colors.green : s === "invited" ? colors.amber : colors.textMuted;

  if (isLoading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}>
          <ActivityIndicator color={colors.green} />
        </View>
      </SafeAreaView>
    );
  }

  if (isError || !data) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <View style={styles.center}>
          <Text style={[text.label, { marginBottom: spacing.md }]}>Failed to load circle</Text>
          <TouchableOpacity
            style={{ backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, height: 48, borderRadius: radii.md, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg }}
            onPress={() => refetch()}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 14 }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const round = data.currentRound;
  const collected = round ? Number(round.totalCollected) : 0;
  const expected = round ? Number(round.totalExpected) : 0;
  const progress = expected > 0 ? collected / expected : 0;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 100 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.groupHeader}>
          <Text style={text.heading}>{data.name}</Text>
          <View style={{ paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radii.sm, backgroundColor: statusColor(data.status) + "22" }}>
            <Text style={{ color: statusColor(data.status), fontSize: 10, fontFamily: FONT_BOLD }}>
              {data.status.toUpperCase()}
            </Text>
          </View>
        </View>

        {data.description ? (
          <Text style={[text.body, { marginBottom: spacing.md }]}>{data.description}</Text>
        ) : null}

        {/* Info cards */}
        <View style={styles.infoRow}>
          {[
            { label: "Amount", value: formatDual(data.contributionAmount, data.currency, rate) },
            { label: "Frequency", value: data.frequency.charAt(0).toUpperCase() + data.frequency.slice(1) },
            { label: "Members", value: `${activeMembers.length} / ${data.maxMembers}` },
            ...(data.slotsPerMember && data.slotsPerMember > 1 ? [{ label: "Slots", value: `${data.slotsPerMember}x` }] : []),
          ].map(({ label, value }) => (
            <View
              key={label}
              style={[styles.infoTile, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}
            >
              <Text style={text.label}>{label}</Text>
              <Text style={[text.subheading, { marginTop: 4, fontSize: 14 }]}>{value}</Text>
            </View>
          ))}
        </View>

        {/* Round info */}
        {round && (
          <View style={[styles.roundCard, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
            <Text style={[text.label, { marginBottom: spacing.sm }]}>
              Round {round.roundNumber}
            </Text>
            {round.status === "forfeited" && (
              <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.red + "22", alignSelf: "flex-start", marginBottom: spacing.xs }}>
                <Text style={{ color: colors.red, fontSize: 10, fontFamily: FONT_BOLD }}>SLOT FORFEITED</Text>
              </View>
            )}
            {round.recipient && (
              <Text style={[text.subheading, { marginBottom: spacing.xs }]}>
                Payout to {round.recipient.displayName ?? round.recipient.id.slice(0, 8)}
              </Text>
            )}
            <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
              <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%`, backgroundColor: colors.green }]} />
            </View>
            <View style={styles.roundMeta}>
              <Text style={text.caption}>
                {data.currency} {Number(collected).toLocaleString()} of{" "}
                {Number(expected).toLocaleString()} collected
              </Text>
              <Text style={text.caption}>
                {round.dueDate ? `Due ${new Date(round.dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "Opening soon"}
              </Text>
            </View>
          </View>
        )}

        {/* Admin actions */}
        {isAdmin && data.status === "forming" && (
          <View style={[styles.actionRow, { flexWrap: "wrap" }]}>
            <TouchableOpacity
              style={[{ flex: 1, minWidth: "45%", backgroundColor: colors.green, height: 48, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }, activateMutation.isPending && { opacity: 0.5 }]}
              onPress={() => activateMutation.mutate()}
              disabled={activateMutation.isPending}
            >
              {activateMutation.isPending ? (
                <ActivityIndicator color="#000" />
              ) : (
                <Text style={{ color: "#000", fontFamily: FONT_BOLD, fontSize: 14 }}>Activate circle</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={{ flex: 1, minWidth: "45%", backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, height: 48, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }}
              onPress={() => setInviteVisible(true)}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 14 }}>Invite member</Text>
            </TouchableOpacity>
            {activeMembers.length >= 2 && (
              <TouchableOpacity
                style={[{ flex: 1, minWidth: "45%", backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, height: 48, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }, randomizeMutation.isPending && { opacity: 0.5 }]}
                onPress={() => randomizeMutation.mutate(activeMembers)}
                disabled={randomizeMutation.isPending || activeMembers.length < 2}
              >
                {randomizeMutation.isPending ? (
                  <ActivityIndicator color={colors.textPrimary} size="small" />
                ) : (
                  <Text style={{ color: colors.textPrimary, fontSize: 14 }}>Randomize order</Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        )}

        {isAdmin && data.status === "active" && (
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={{ flex: 1, backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, height: 48, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }}
              onPress={() => setInviteVisible(true)}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 14 }}>Invite member</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Member roster */}
        <Text style={[text.label, { marginTop: spacing.lg, marginBottom: spacing.sm }]}>
          Members
        </Text>
        <View style={{ backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md, overflow: "hidden" }}>
          {activeMembers.map((item, index) => (
            <View
              key={item.userId}
              style={[
                styles.memberRow,
                { borderBottomWidth: index === activeMembers.length - 1 ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
              ]}
            >
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.bgAccentMuted, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: colors.green, fontSize: 12, fontFamily: FONT_BOLD }}>
                  {(item.user.displayName ?? item.user.phoneNumber).slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>
                  {item.user.displayName ?? item.user.phoneNumber}
                  {data.adminId === item.userId ? "  (Admin)" : ""}
                </Text>
                <Text style={text.caption}>Position {item.payoutPosition}</Text>
              </View>
              <View style={{ paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radii.sm, backgroundColor: memberStatusColor(item.status) + "22" }}>
                <Text style={{ color: memberStatusColor(item.status), fontSize: 10, fontFamily: FONT_BOLD }}>
                  {item.status.toUpperCase()}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Invite modal */}
      <Modal visible={inviteVisible} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { backgroundColor: colors.bgSurface }]}>
            <Text style={[text.subheading, { marginBottom: spacing.lg }]}>Invite member</Text>

            {inviteError && (
              <View style={{ backgroundColor: "rgba(226,75,74,0.12)", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.red, borderRadius: radii.md, padding: spacing.md, marginBottom: spacing.md }}>
                <Text style={{ color: colors.red, fontSize: 13 }}>{inviteError}</Text>
              </View>
            )}

            {suggestions.length > 0 && (
              <View style={{ marginBottom: spacing.lg }}>
                <Text style={[text.label, { marginBottom: spacing.sm }]}>Suggested</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -4 }}>
                  {suggestions.map((s) => {
                    const isSelected = selectedSuggestion === s.id;
                    const initials = (s.displayName ?? s.phoneNumber).slice(0, 2).toUpperCase();
                    const tierColor = getTierColor(s.tier);
                    return (
                      <TouchableOpacity
                        key={s.id}
                        style={[
                          { alignItems: "center", borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, marginHorizontal: 4, width: 80 },
                          isSelected
                            ? { backgroundColor: colors.bgAccentMuted, borderColor: colors.green }
                            : { backgroundColor: colors.bgBase, borderColor: colors.border },
                        ]}
                        onPress={() => {
                          setSelectedSuggestion(s.id);
                          setInvitePhone(s.phoneNumber.replace(/^\+231/, ""));
                        }}
                        activeOpacity={0.75}
                      >
                        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: isSelected ? colors.green : colors.bgAccentMuted, alignItems: "center", justifyContent: "center", marginBottom: 4 }}>
                          <Text style={{ color: isSelected ? "#000" : colors.green, fontSize: 12, fontFamily: FONT_BOLD }}>
                            {initials}
                          </Text>
                        </View>
                        <Text style={{ color: colors.textPrimary, fontSize: 11, fontFamily: FONT_MEDIUM, textAlign: "center", width: "100%", marginBottom: 4 }} numberOfLines={1}>
                          {s.displayName ?? s.phoneNumber.slice(-7)}
                        </Text>
                        <View style={{ paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, backgroundColor: tierColor + "22" }}>
                          <Text style={{ fontSize: 9, fontFamily: FONT_BOLD, textTransform: "uppercase", color: tierColor }}>
                            {s.tier}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            <Text style={[text.label, { marginBottom: spacing.sm }]}>Phone number</Text>
            <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: colors.bgBase, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: spacing.md, height: 52 }}>
              <Text style={{ color: colors.textMuted, fontSize: 16, marginRight: spacing.sm, fontFamily: FONT_MEDIUM }}>+231</Text>
              <TextInput
                style={{ flex: 1, color: colors.textPrimary, fontSize: 16, padding: 0 }}
                placeholder="77 123 4567"
                placeholderTextColor={colors.textMuted}
                value={invitePhone}
                onChangeText={(v) => {
                  setInvitePhone(v);
                  setSelectedSuggestion(null);
                }}
                keyboardType="phone-pad"
                selectionColor={colors.green}
                cursorColor={colors.green}
              />
            </View>

            <View style={{ flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, height: 48, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }}
                onPress={() => {
                  setInviteVisible(false);
                  setInviteError(null);
                  setInvitePhone("");
                  setSelectedSuggestion(null);
                }}
              >
                <Text style={{ color: colors.textPrimary, fontSize: 14 }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[{ flex: 1, backgroundColor: colors.green, height: 48, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }, inviteMutation.isPending && { opacity: 0.5 }]}
                onPress={() => inviteMutation.mutate(`+231${invitePhone.replace(/\D/g, "")}`)}
                disabled={inviteMutation.isPending || invitePhone.replace(/\D/g, "").length < 7}
              >
                {inviteMutation.isPending ? (
                  <ActivityIndicator color="#000" />
                ) : (
                  <Text style={{ color: "#000", fontFamily: FONT_BOLD, fontSize: 14 }}>Invite</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    flexWrap: "wrap",
  },
  infoRow: {
    flexDirection: "row",
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  infoTile: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  roundCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
    marginVertical: spacing.sm,
  },
  progressFill: { height: "100%" },
  roundMeta: { flexDirection: "row", justifyContent: "space-between" },
  actionRow: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.md },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    padding: spacing.xl,
    paddingBottom: spacing.xl + 16,
  },
});
