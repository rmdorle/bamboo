import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CompositeNavigationProp, useNavigation } from "@react-navigation/native";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { Text, TextInput } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useState, useEffect } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import type { SchemePreference } from "../../context/ThemeContext";
import { api } from "../../lib/api";
import { elevation, radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";
import { AccountStackParamList, AppTabParamList } from "../../navigation/types";

type Nav = CompositeNavigationProp<
  NativeStackNavigationProp<AccountStackParamList, "AccountMain">,
  BottomTabNavigationProp<AppTabParamList>
>;

interface PrivacyData {
  profileVisibility: "full" | "tier_only" | "hidden";
  appearInLookups: boolean;
}

interface KycData {
  kycStatus: string;
  kycVerifiedAt: string | null;
  latestSubmission: {
    id: string;
    status: string;
    idType: string;
    submittedAt: string;
    rejectionReason: string | null;
  } | null;
}

interface Device {
  id: string;
  token: string;
  platform: string;
  createdAt: string;
  lastSeenAt: string;
}

const VISIBILITY_OPTIONS: { value: "full" | "tier_only" | "hidden"; label: string; desc: string }[] = [
  { value: "full", label: "Full", desc: "Show score, tier, and history" },
  { value: "tier_only", label: "Tier only", desc: "Show tier badge only" },
  { value: "hidden", label: "Hidden", desc: "Profile not visible to others" },
];

const APPEARANCE_OPTIONS: { value: SchemePreference; label: string; desc: string }[] = [
  { value: "system", label: "System default", desc: "Follows your device setting" },
  { value: "light",  label: "Light",          desc: "Always use light mode" },
  { value: "dark",   label: "Dark",           desc: "Always use dark mode" },
];

export function AccountScreen() {
  const { user, signOut, refreshUser } = useAuth();
  const { colors, preference, setPreference } = useTheme();
  const text = getTextStyles(colors);
  const navigation = useNavigation<Nav>();
  const queryClient = useQueryClient();

  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [profileSaving, setProfileSaving] = useState(false);

  useEffect(() => {
    setDisplayName(user?.displayName ?? "");
  }, [user?.displayName]);

  const privacyQuery = useQuery<PrivacyData>({
    queryKey: ["privacy"],
    queryFn: async () => {
      const res = await api.get<{ data: PrivacyData }>("/account/privacy");
      return res.data.data;
    },
  });

  const kycQuery = useQuery<KycData>({
    queryKey: ["kyc"],
    queryFn: async () => {
      const res = await api.get<{ data: KycData }>("/kyc/me");
      return res.data.data;
    },
  });

  const devicesQuery = useQuery<Device[]>({
    queryKey: ["devices"],
    queryFn: async () => {
      const res = await api.get<{ data: Device[] }>("/devices");
      return res.data.data;
    },
  });

  const saveProfile = async () => {
    setProfileSaving(true);
    try {
      await api.patch("/account/profile", { displayName: displayName.trim() || undefined });
      await refreshUser();
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Failed to save profile.";
      Alert.alert("Error", msg);
    } finally {
      setProfileSaving(false);
    }
  };

  const privacyMutation = useMutation({
    mutationFn: async (data: Partial<PrivacyData>) => {
      const res = await api.patch<{ data: PrivacyData }>("/account/privacy", data);
      return res.data.data;
    },
    onSuccess: (updated) => queryClient.setQueryData(["privacy"], updated),
    onError: (e: unknown) => {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Failed to save privacy settings.";
      Alert.alert("Error", msg);
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (token: string) => {
      await api.delete(`/devices/${encodeURIComponent(token)}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["devices"] }),
  });

  const privacy = privacyQuery.data;
  const kyc = kycQuery.data;
  const devices = devicesQuery.data ?? [];

  const kycStatusColor = (status: string) => {
    if (status === "verified")   return colors.green;
    if (status === "pending")    return colors.amber;
    if (status === "rejected")   return colors.red;
    return colors.textMuted;
  };
  const kycColor = kycStatusColor(kyc?.kycStatus ?? "unverified");

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 120 }}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Profile ── */}
        <SectionLabel colors={colors}>Profile</SectionLabel>
        <View style={[styles.card, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
          <FieldLabel colors={colors}>Display name</FieldLabel>
          <TextInput
            style={[styles.input, { backgroundColor: colors.bgBase, borderColor: colors.border, color: colors.textPrimary }]}
            placeholder="Your name"
            placeholderTextColor={colors.textMuted}
            value={displayName}
            onChangeText={setDisplayName}
            selectionColor={colors.green}
            cursorColor={colors.green}
          />
          <FieldLabel colors={colors}>Phone number</FieldLabel>
          <View style={[styles.input, styles.readOnly, { backgroundColor: colors.bgBase, borderColor: colors.border }]}>
            <Text style={{ color: colors.textMuted, fontSize: 15 }}>{user?.phoneNumber}</Text>
          </View>
          <FieldLabel colors={colors}>Member since</FieldLabel>
          <View style={[styles.input, styles.readOnly, { backgroundColor: colors.bgBase, borderColor: colors.border }]}>
            <Text style={{ color: colors.textMuted, fontSize: 15 }}>
              {user?.createdAt
                ? new Date(user.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })
                : "—"}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.green }, profileSaving && { opacity: 0.5 }]}
            onPress={saveProfile}
            disabled={profileSaving}
            activeOpacity={0.85}
          >
            {profileSaving
              ? <ActivityIndicator color="#000" />
              : <Text style={styles.primaryBtnText}>Save profile</Text>
            }
          </TouchableOpacity>
        </View>

        {/* ── Appearance ── */}
        <SectionLabel colors={colors}>Appearance</SectionLabel>
        <View style={[styles.card, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
          {APPEARANCE_OPTIONS.map((opt) => (
            <TouchableOpacity
              key={opt.value}
              style={[
                styles.radioRow,
                opt.value !== APPEARANCE_OPTIONS[APPEARANCE_OPTIONS.length - 1].value && {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: colors.borderSubtle,
                },
              ]}
              onPress={() => setPreference(opt.value)}
              activeOpacity={0.8}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontFamily: FONT_SEMIBOLD, color: colors.textPrimary }}>{opt.label}</Text>
                <Text style={[text.caption, { marginTop: 2 }]}>{opt.desc}</Text>
              </View>
              <View style={[styles.radioOuter, { borderColor: preference === opt.value ? colors.green : colors.border }]}>
                {preference === opt.value && (
                  <View style={[styles.radioInner, { backgroundColor: colors.green }]} />
                )}
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {/* ── Identity Verification ── */}
        <SectionLabel colors={colors}>Identity verification</SectionLabel>
        <View style={[styles.card, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
          {kycQuery.isLoading ? (
            <ActivityIndicator color={colors.green} style={{ paddingVertical: spacing.md }} />
          ) : (
            <>
              <View style={styles.inlineRow}>
                <Text style={{ fontSize: 14, fontFamily: FONT_SEMIBOLD, color: colors.textPrimary }}>KYC Status</Text>
                <View style={{ paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radii.sm, backgroundColor: kycColor + "18" }}>
                  <Text style={{ fontSize: 11, fontFamily: FONT_BOLD, letterSpacing: 0.4, color: kycColor }}>
                    {(kyc?.kycStatus ?? "UNVERIFIED").toUpperCase()}
                  </Text>
                </View>
              </View>
              {kyc?.kycVerifiedAt && (
                <Text style={[text.caption, { marginTop: spacing.xs }]}>
                  Verified {new Date(kyc.kycVerifiedAt).toLocaleDateString("en-US", {
                    month: "long", day: "numeric", year: "numeric",
                  })}
                </Text>
              )}
              {kyc?.latestSubmission?.rejectionReason && (
                <Text style={[text.caption, { color: colors.red, marginTop: spacing.xs }]}>
                  Rejected: {kyc.latestSubmission.rejectionReason}
                </Text>
              )}
            </>
          )}
        </View>

        {/* ── Circle Score shortcut ── */}
        <SectionLabel colors={colors}>Circle Score</SectionLabel>
        <TouchableOpacity
          style={[styles.card, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}
          onPress={() => navigation.navigate("Score")}
          activeOpacity={0.8}
        >
          <View style={styles.inlineRow}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontFamily: FONT_SEMIBOLD, color: colors.textPrimary }}>View full score breakdown</Text>
              <Text style={[text.caption, { marginTop: 3 }]}>
                Buckets, history, and improvement tips
              </Text>
            </View>
            <Text style={{ color: colors.green, fontSize: 20 }}>›</Text>
          </View>
        </TouchableOpacity>

        {/* ── Privacy ── */}
        <SectionLabel colors={colors}>Privacy</SectionLabel>
        <View style={[styles.card, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
          {privacyQuery.isLoading ? (
            <ActivityIndicator color={colors.green} style={{ paddingVertical: spacing.md }} />
          ) : (
            <>
              <Text style={{ fontSize: 13, fontFamily: FONT_SEMIBOLD, color: colors.textSecondary, marginBottom: spacing.sm }}>
                Profile visibility
              </Text>
              {VISIBILITY_OPTIONS.map((opt) => (
                <TouchableOpacity
                  key={opt.value}
                  style={[
                    styles.visOption,
                    privacy?.profileVisibility === opt.value && { borderColor: colors.green, backgroundColor: colors.bgAccentMuted },
                  ]}
                  onPress={() => privacyMutation.mutate({ profileVisibility: opt.value })}
                  activeOpacity={0.8}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontFamily: FONT_SEMIBOLD, color: colors.textPrimary }}>{opt.label}</Text>
                    <Text style={[text.caption, { marginTop: 2 }]}>{opt.desc}</Text>
                  </View>
                  {privacy?.profileVisibility === opt.value && (
                    <Text style={{ color: colors.green, fontSize: 16, fontFamily: FONT_BOLD }}>✓</Text>
                  )}
                </TouchableOpacity>
              ))}

              <View style={[styles.switchRow, { borderTopColor: colors.borderSubtle }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>
                    Appear in lookups
                  </Text>
                  <Text style={[text.caption, { marginTop: 3 }]}>
                    Allow others to find you by phone number.
                  </Text>
                </View>
                <Switch
                  value={privacy?.appearInLookups ?? true}
                  onValueChange={(v) => privacyMutation.mutate({ appearInLookups: v })}
                  trackColor={{ false: colors.border, true: colors.green }}
                  thumbColor={privacy?.appearInLookups ? "#000" : colors.textMuted}
                />
              </View>
            </>
          )}
        </View>

        {/* ── Devices ── */}
        <SectionLabel colors={colors}>Devices</SectionLabel>
        <View style={[styles.card, elevation.card, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
          {devicesQuery.isLoading ? (
            <ActivityIndicator color={colors.green} style={{ paddingVertical: spacing.md }} />
          ) : devices.length === 0 ? (
            <Text style={text.caption}>No registered devices.</Text>
          ) : (
            <FlatList
              data={devices}
              scrollEnabled={false}
              keyExtractor={(d) => d.id}
              renderItem={({ item, index }) => (
                <View
                  style={[
                    styles.deviceRow,
                    index < devices.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 14, fontFamily: FONT_SEMIBOLD, color: colors.textPrimary }}>
                      {item.platform.charAt(0).toUpperCase() + item.platform.slice(1)}
                    </Text>
                    <Text style={[text.caption, { fontFamily: "Menlo", marginTop: 2 }]}>
                      {item.token.slice(0, 18)}…
                    </Text>
                    <Text style={[text.caption, { marginTop: 2 }]}>
                      Last seen{" "}
                      {new Date(item.lastSeenAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      Alert.alert("Revoke device", "Remove this device from your account?", [
                        { text: "Cancel", style: "cancel" },
                        { text: "Revoke", style: "destructive", onPress: () => revokeMutation.mutate(item.token) },
                      ])
                    }
                    activeOpacity={0.8}
                  >
                    <Text style={{ color: colors.red, fontSize: 13, fontFamily: FONT_SEMIBOLD }}>Revoke</Text>
                  </TouchableOpacity>
                </View>
              )}
            />
          )}
        </View>

        {/* ── Sign out ── */}
        <TouchableOpacity
          style={[styles.signOutBtn, { borderColor: colors.red }]}
          onPress={() =>
            Alert.alert("Sign out", "You will be returned to the login screen.", [
              { text: "Cancel", style: "cancel" },
              { text: "Sign out", style: "destructive", onPress: signOut },
            ])
          }
          activeOpacity={0.8}
        >
          <Text style={{ color: colors.red, fontSize: 14, fontFamily: FONT_BOLD }}>Sign out</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionLabel({ children, colors }: { children: string; colors: import("../../theme/tokens").ColorPalette }) {
  return (
    <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>{children}</Text>
  );
}

function FieldLabel({ children, colors }: { children: React.ReactNode; colors: import("../../theme/tokens").ColorPalette }) {
  return (
    <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>{children}</Text>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    fontSize: 11,
    fontFamily: FONT_BOLD,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  fieldLabel: {
    fontSize: 12,
    fontFamily: FONT_SEMIBOLD,
    letterSpacing: 0.2,
    marginTop: spacing.md,
    marginBottom: spacing.xs + 2,
  },

  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.lg,
    padding: spacing.md,
  },

  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    height: 50,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  readOnly: { justifyContent: "center" },

  primaryBtn: {
    marginTop: spacing.md,
    height: 50,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#000", fontFamily: FONT_BOLD, fontSize: 14 },

  inlineRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },

  // Appearance radio rows
  radioRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },

  visOption: {
    flexDirection: "row",
    alignItems: "center",
    padding: spacing.sm,
    borderRadius: radii.sm,
    marginBottom: spacing.xs,
    borderWidth: 1,
    borderColor: "transparent",
  },

  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing.md,
  },

  deviceRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    gap: spacing.md,
  },

  signOutBtn: {
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
    height: 50,
    borderRadius: radii.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
