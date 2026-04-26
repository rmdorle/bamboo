import React, { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation } from "@react-navigation/native";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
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
    name.trim().length >= 2 && Number(amount) > 0 && Number(maxMembers) >= 2;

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
