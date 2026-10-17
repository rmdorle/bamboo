import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation } from "@react-navigation/native";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { Text, TextInput } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "../../lib/api";
import { useTheme } from "../../context/ThemeContext";
import { radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_MEDIUM, FONT_BOLD } from "../../theme/typography";
import { GroupsStackParamList } from "../../navigation/types";

type Nav = NativeStackNavigationProp<GroupsStackParamList, "CreateGroup">;

type Frequency = "weekly" | "biweekly" | "monthly";
type Currency = "USD" | "LRD";

const FREQUENCIES: Frequency[] = ["weekly", "biweekly", "monthly"];
const CURRENCIES: Currency[] = ["USD", "LRD"];

const FREQ_LABELS: Record<Frequency, string> = {
  weekly: "Weekly",
  biweekly: "Biweekly",
  monthly: "Monthly",
};

const FREQ_HINT: Record<Frequency, string> = {
  weekly: "~4 contributions/month",
  biweekly: "~2 contributions/month",
  monthly: "1 contribution/month",
};

export function CreateGroupScreen() {
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const navigation = useNavigation<Nav>();
  const queryClient = useQueryClient();

  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<Currency>("LRD");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [maxMembers, setMaxMembers] = useState("5");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [recurring, setRecurring] = useState(false);
  const [durationMonths, setDurationMonths] = useState(3);
  const [slotsPerMember, setSlotsPerMember] = useState(1);
  const [formError, setFormError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        contributionAmount: Number(amount),
        currency,
        frequency,
        maxMembers: Number(maxMembers),
        visibility,
        recurring,
      };
      if (recurring) payload["durationMonths"] = durationMonths;
      if (slotsPerMember > 1) payload["slotsPerMember"] = slotsPerMember;
      const res = await api.post<{ data: { id: string } }>("/groups", payload);
      return res.data.data;
    },
    onSuccess: (group) => {
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      navigation.replace("GroupDetail", { groupId: group.id });
    },
    onError: (e: unknown) => {
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "Failed to create circle.";
      setFormError(msg);
    },
  });

  const canSubmit =
    name.trim().length >= 2 &&
    Number(amount) > 0 &&
    Number(maxMembers) >= 2 &&
    Number(maxMembers) <= 20;

  const inputStyle = { backgroundColor: colors.bgSurface, borderColor: colors.border, color: colors.textPrimary };
  const segStyle = (active: boolean) => ({
    flex: 1,
    backgroundColor: active ? colors.green : colors.bgSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: active ? colors.green : colors.border,
    borderRadius: radii.md,
    paddingVertical: spacing.sm + 2,
    alignItems: "center" as const,
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: 100 }}
          keyboardShouldPersistTaps="handled"
        >
          {formError && (
            <View style={[styles.errorBox, { borderColor: colors.red, backgroundColor: "rgba(226,75,74,0.12)" }]}>
              <Text style={{ color: colors.red, fontSize: 13 }}>{formError}</Text>
            </View>
          )}

          <FieldLabel text={text}>Circle name</FieldLabel>
          <TextInput
            style={[styles.input, inputStyle]}
            placeholder="e.g. Market Women's Circle"
            placeholderTextColor={colors.textMuted}
            value={name}
            onChangeText={setName}
            maxLength={100}
            selectionColor={colors.green}
            cursorColor={colors.green}
          />

          <FieldLabel text={text}>Currency</FieldLabel>
          <View style={styles.segmentRow}>
            {CURRENCIES.map((c) => (
              <TouchableOpacity key={c} style={segStyle(currency === c)} onPress={() => setCurrency(c)} activeOpacity={0.8}>
                <Text style={{ color: currency === c ? "#000" : colors.textMuted, fontSize: 13, fontFamily: currency === c ? FONT_BOLD : FONT_MEDIUM }}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <FieldLabel text={text}>Contribution amount ({currency})</FieldLabel>
          <TextInput
            style={[styles.input, inputStyle]}
            placeholder={currency === "USD" ? "200" : "15000"}
            placeholderTextColor={colors.textMuted}
            value={amount}
            onChangeText={setAmount}
            keyboardType="numeric"
            selectionColor={colors.green}
            cursorColor={colors.green}
          />

          <FieldLabel text={text}>Frequency</FieldLabel>
          <View style={styles.segmentRow}>
            {FREQUENCIES.map((f) => (
              <TouchableOpacity key={f} style={segStyle(frequency === f)} onPress={() => setFrequency(f)} activeOpacity={0.8}>
                <Text style={{ color: frequency === f ? "#000" : colors.textMuted, fontSize: 13, fontFamily: frequency === f ? FONT_BOLD : FONT_MEDIUM }}>{FREQ_LABELS[f]}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={[text.caption, { marginTop: spacing.xs, marginBottom: spacing.sm }]}>
            {FREQ_HINT[frequency]}
          </Text>

          <FieldLabel text={text}>Max members (2–20)</FieldLabel>
          <TextInput
            style={[styles.input, inputStyle]}
            placeholder="5"
            placeholderTextColor={colors.textMuted}
            value={maxMembers}
            onChangeText={(v) => setMaxMembers(v.replace(/\D/g, ""))}
            keyboardType="numeric"
            selectionColor={colors.green}
            cursorColor={colors.green}
          />

          <FieldLabel text={text}>Marketplace visibility</FieldLabel>
          <View style={styles.segmentRow}>
            {(["private", "public"] as const).map((v) => (
              <TouchableOpacity key={v} style={segStyle(visibility === v)} onPress={() => setVisibility(v)} activeOpacity={0.8}>
                <Text style={{ color: visibility === v ? "#000" : colors.textMuted, fontSize: 13, fontFamily: visibility === v ? FONT_BOLD : FONT_MEDIUM }}>
                  {v.charAt(0).toUpperCase() + v.slice(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={[text.caption, { marginTop: spacing.xs, marginBottom: spacing.sm }]}>
            {visibility === "public"
              ? "Circle visible in the marketplace for others to request joining."
              : "Invite-only — only you can add members."}
          </Text>

          <View style={[styles.switchRow, { backgroundColor: colors.bgSurface, borderColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[text.body, { color: colors.textPrimary }]}>Recurring circle</Text>
              <Text style={[text.caption, { marginTop: 2 }]}>
                Automatically restart after each cycle completes.
              </Text>
            </View>
            <Switch
              value={recurring}
              onValueChange={setRecurring}
              trackColor={{ false: colors.border, true: colors.green }}
              thumbColor={recurring ? "#000" : colors.textMuted}
            />
          </View>

          <FieldLabel text={text}>Payout slots per member</FieldLabel>
          <View style={styles.segmentRow}>
            {([1, 3, 4, 5] as const).map((n) => (
              <TouchableOpacity key={n} style={segStyle(slotsPerMember === n)} onPress={() => setSlotsPerMember(n)} activeOpacity={0.8}>
                <Text style={{ color: slotsPerMember === n ? "#000" : colors.textMuted, fontSize: 13, fontFamily: slotsPerMember === n ? FONT_BOLD : FONT_MEDIUM }}>{n}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={[text.caption, { marginTop: spacing.xs, marginBottom: spacing.sm }]}>
            {slotsPerMember === 1
              ? "Standard circle — each member receives one payout."
              : `Multi-slot — each member receives ${slotsPerMember} payouts across ${slotsPerMember} × ${maxMembers || "N"} rounds.`}
          </Text>

          {recurring && (
            <>
              <FieldLabel text={text}>Duration (months)</FieldLabel>
              <View style={styles.segmentRow}>
                {[1, 2, 3, 6].map((m) => (
                  <TouchableOpacity key={m} style={segStyle(durationMonths === m)} onPress={() => setDurationMonths(m)} activeOpacity={0.8}>
                    <Text style={{ color: durationMonths === m ? "#000" : colors.textMuted, fontSize: 13, fontFamily: durationMonths === m ? FONT_BOLD : FONT_MEDIUM }}>{m}mo</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          {Number(amount) > 0 && Number(maxMembers) >= 2 && (
            <PayoutPreview
              amount={amount}
              currency={currency}
              maxMembers={maxMembers}
              frequency={frequency}
              slotsPerMember={slotsPerMember}
              colors={colors}
              text={text}
            />
          )}

          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.green }, (!canSubmit || mutation.isPending) && { opacity: 0.4 }]}
            onPress={() => { setFormError(null); mutation.mutate(); }}
            disabled={!canSubmit || mutation.isPending}
            activeOpacity={0.85}
          >
            {mutation.isPending ? (
              <ActivityIndicator color="#000" />
            ) : (
              <Text style={styles.primaryBtnText}>Create circle</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function FieldLabel({ children, text }: { children: React.ReactNode; text: ReturnType<typeof getTextStyles> }) {
  return (
    <Text style={[text.label, { marginBottom: spacing.sm, marginTop: spacing.md }]}>
      {children}
    </Text>
  );
}

// ─── Payout Preview ──────────────────────────────────────────────────────────

const FREQ_DAYS: Record<Frequency, number> = { weekly: 7, biweekly: 14, monthly: 30 };
const FREQ_PERIOD: Record<Frequency, string> = { weekly: "week", biweekly: "2 weeks", monthly: "month" };

function fmtAmt(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}k`;
  return v.toLocaleString();
}

interface PreviewProps {
  amount: string;
  currency: Currency;
  maxMembers: string;
  frequency: Frequency;
  slotsPerMember: number;
  colors: ReturnType<typeof import("../../context/ThemeContext").useTheme>["colors"];
  text: ReturnType<typeof getTextStyles>;
}

function PayoutPreview({ amount, currency, maxMembers, frequency, slotsPerMember, colors, text }: PreviewProps) {
  const n = Math.min(20, Math.max(2, Number(maxMembers) || 2));
  const amt = Number(amount) || 0;
  const payoutPerRound = amt * n;
  const totalRounds = n * slotsPerMember;
  const cycleDays = totalRounds * FREQ_DAYS[frequency];
  const cycleMonths = Math.round(cycleDays / 30) || 1;

  const showFullTable = n <= 6 && slotsPerMember === 1;
  const showCondensed = n > 6 && slotsPerMember === 1;
  const showSlots = slotsPerMember > 1;

  return (
    <View style={[pvStyles.card, { borderColor: colors.green + "55" }]}>
      {/* Header */}
      <View style={[pvStyles.cardHeader, { backgroundColor: colors.green + "18" }]}>
        <Text style={{ fontSize: 10, fontFamily: FONT_BOLD, letterSpacing: 1.2, color: colors.green }}>
          CIRCLE PREVIEW
        </Text>
      </View>

      {/* Summary stats */}
      <View style={[pvStyles.statsRow, { backgroundColor: colors.bgSurface }]}>
        <PreviewStat label="Members" value={String(n)} colors={colors} />
        <View style={[pvStyles.statDivider, { backgroundColor: colors.border }]} />
        <PreviewStat label="Per payout" value={`${currency} ${fmtAmt(payoutPerRound)}`} colors={colors} accent />
        <View style={[pvStyles.statDivider, { backgroundColor: colors.border }]} />
        <PreviewStat label="Rounds" value={String(totalRounds)} colors={colors} />
      </View>

      {/* Context line */}
      <View style={{ backgroundColor: colors.bgSurface, paddingHorizontal: spacing.md, paddingBottom: spacing.md }}>
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          Every {FREQ_PERIOD[frequency]}, one member collects the full pot.
          {" "}Full cycle completes in ~{cycleMonths} month{cycleMonths !== 1 ? "s" : ""}.
        </Text>
      </View>

      {/* Full round table (≤6 members, 1 slot) */}
      {showFullTable && (
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
          <View style={[pvStyles.tableHeader, { backgroundColor: colors.bgBase }]}>
            <Text style={[pvStyles.colHead, { color: colors.textMuted, width: 40 }]}>RND</Text>
            <Text style={[pvStyles.colHead, { color: colors.textMuted, flex: 1 }]}>RECIPIENT</Text>
            <Text style={[pvStyles.colHead, { color: colors.textMuted }]}>COLLECTS</Text>
          </View>
          {Array.from({ length: n }, (_, i) => (
            <View
              key={i}
              style={[
                pvStyles.tableRow,
                {
                  backgroundColor: i === 0 ? colors.bgAccentMuted : colors.bgBase,
                  borderBottomWidth: i < n - 1 ? StyleSheet.hairlineWidth : 0,
                  borderBottomColor: colors.borderSubtle,
                },
              ]}
            >
              <Text style={{ width: 40, fontSize: 13, fontFamily: FONT_BOLD, color: colors.textMuted }}>
                R{i + 1}
              </Text>
              <Text style={{ flex: 1, fontSize: 13, fontFamily: FONT_MEDIUM, color: i === 0 ? colors.green : colors.textPrimary }}>
                {i === 0 ? "You (pos. 1)" : `Member ${i + 1}`}
              </Text>
              <Text style={{ fontSize: 13, fontFamily: FONT_BOLD, color: i === 0 ? colors.green : colors.textPrimary }}>
                {currency} {fmtAmt(payoutPerRound)}
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* Condensed summary for large single-slot groups */}
      {showCondensed && (
        <View style={[pvStyles.condensed, { backgroundColor: colors.bgBase, borderTopColor: colors.border }]}>
          <Text style={{ fontSize: 13, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>
            {n} rounds · one member per round
          </Text>
          <Text style={[text.caption, { marginTop: 4 }]}>
            Each member collects {currency} {fmtAmt(payoutPerRound)} once over ~{cycleMonths} months.
          </Text>
        </View>
      )}

      {/* Slot grid for multi-slot groups */}
      {showSlots && (
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
          {Array.from({ length: slotsPerMember }, (_, s) => {
            const rStart = s * n + 1;
            const rEnd = (s + 1) * n;
            return (
              <View
                key={s}
                style={[
                  pvStyles.slotRow,
                  {
                    borderBottomWidth: s < slotsPerMember - 1 ? StyleSheet.hairlineWidth : 0,
                    borderBottomColor: colors.borderSubtle,
                    backgroundColor: colors.bgBase,
                  },
                ]}
              >
                <View style={[pvStyles.slotBadge, { backgroundColor: colors.green + "22" }]}>
                  <Text style={{ fontSize: 12, fontFamily: FONT_BOLD, color: colors.green }}>{s + 1}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13, fontFamily: FONT_MEDIUM, color: colors.textPrimary }}>
                    Slot {s + 1} · Rounds {rStart}–{rEnd}
                  </Text>
                  <Text style={[text.caption, { marginTop: 2 }]}>
                    All {n} members receive {currency} {fmtAmt(payoutPerRound)} once
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Footer */}
      <View style={[pvStyles.footer, { backgroundColor: colors.bgSurface, borderTopColor: colors.border }]}>
        <Text style={{ fontSize: 11, color: colors.textMuted, fontStyle: "italic" }}>
          Payout order is randomized when you activate the circle.
        </Text>
      </View>
    </View>
  );
}

function PreviewStat({ label, value, colors, accent }: {
  label: string;
  value: string;
  colors: PreviewProps["colors"];
  accent?: boolean;
}) {
  return (
    <View style={{ flex: 1, alignItems: "center", paddingVertical: spacing.sm }}>
      <Text style={{ fontSize: 10, fontFamily: FONT_BOLD, color: colors.textMuted, letterSpacing: 0.8, textTransform: "uppercase", marginBottom: 4 }}>
        {label}
      </Text>
      <Text style={{ fontSize: 15, fontFamily: FONT_BOLD, color: accent ? colors.green : colors.textPrimary }}>
        {value}
      </Text>
    </View>
  );
}

const pvStyles = StyleSheet.create({
  card: {
    marginTop: spacing.xl,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  cardHeader: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  statsRow: {
    flexDirection: "row",
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 4,
  },
  tableHeader: {
    flexDirection: "row",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  colHead: {
    fontSize: 10,
    fontFamily: FONT_BOLD,
    letterSpacing: 0.8,
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
  },
  condensed: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
  },
  slotRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  slotBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
});

// ─── Form styles ──────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  errorBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    height: 52,
    paddingHorizontal: spacing.md,
    fontSize: 16,
    marginBottom: spacing.xs,
  },
  segmentRow: { flexDirection: "row", gap: spacing.sm },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  primaryBtn: {
    marginTop: spacing.xl,
    height: 52,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#000", fontFamily: FONT_BOLD, fontSize: 15 },
});
