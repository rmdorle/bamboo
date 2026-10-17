import { useState, useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useNavigation } from "@react-navigation/native";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text, TextInput } from "../../components/Text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { api } from "../../lib/api";
import { radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_REGULAR, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";
import { HomeStackParamList } from "../../navigation/types";
import { useExchangeRate } from "../../hooks/useExchangeRate";
import { formatDual } from "../../utils/currency";

type Nav = NativeStackNavigationProp<HomeStackParamList, "Send">;
type Currency = "USD" | "LRD";
type Provider = "orange" | "lonestar";

interface RecipientProfile {
  id: string;
  displayName: string | null;
  phoneNumber: string;
  tier: string;
  hasOrange: boolean;
  hasLonestar: boolean;
}

interface TransferResult {
  transferId: string;
  status: string;
  paymentInstructions: string;
}

interface PastTransfer {
  id: string;
  senderId: string;
  recipientId: string;
  amount: string;
  currency: string;
  status: string;
  sender: { id: string; displayName: string | null; phoneNumber: string };
  recipient: { id: string; displayName: string | null; phoneNumber: string };
}

function getTierColors(tier: string): { bg: string; text: string } {
  switch (tier.toLowerCase()) {
    case "bronze":   return { bg: "rgba(205,127,50,0.15)",  text: "#CD7F32" };
    case "silver":   return { bg: "rgba(192,192,192,0.15)", text: "#C0C0C0" };
    case "gold":     return { bg: "rgba(255,215,0,0.15)",   text: "#FFD700" };
    case "platinum": return { bg: "rgba(229,228,226,0.15)", text: "#E5E4E2" };
    default:         return { bg: "rgba(192,192,192,0.15)", text: "#C0C0C0" };
  }
}

export function SendScreen() {
  const navigation = useNavigation<Nav>();
  const { user } = useAuth();
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const rate = useExchangeRate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [digits, setDigits] = useState("");
  const [recipient, setRecipient] = useState<RecipientProfile | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<Currency>("LRD");
  const [note, setNote] = useState("");
  const [provider, setProvider] = useState<Provider | null>(null);
  const [result, setResult] = useState<TransferResult | null>(null);

  useEffect(() => {
    if (!recipient) return;
    if (recipient.hasOrange && !recipient.hasLonestar) setProvider("orange");
    else if (recipient.hasLonestar && !recipient.hasOrange) setProvider("lonestar");
    else setProvider(null);
  }, [recipient]);

  const { data: history = [] } = useQuery({
    queryKey: ["transfers"],
    queryFn: async (): Promise<PastTransfer[]> => {
      const res = await api.get<{ data: PastTransfer[] }>("/transfers");
      return res.data.data;
    },
    staleTime: 30_000,
  });

  const recentRecipients = (() => {
    if (!user) return [];
    const seen = new Set<string>();
    const out: { id: string; displayName: string | null; phoneNumber: string }[] = [];
    for (const t of history) {
      if (t.status === "completed" && t.senderId === user.id) {
        if (!seen.has(t.recipient.id)) {
          seen.add(t.recipient.id);
          out.push(t.recipient);
        }
      }
      if (out.length >= 5) break;
    }
    return out;
  })();

  const lookupMutation = useMutation({
    mutationFn: async (phone: string) => {
      const res = await api.post<{ data: RecipientProfile }>("/transfers/lookup", { phone });
      return res.data.data;
    },
    onSuccess: (data) => {
      setRecipient(data);
      setLookupError("");
      setStep(2);
    },
    onError: (e: unknown) => {
      setRecipient(null);
      const msg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        "No Bamboo account found with that number.";
      setLookupError(msg);
    },
  });

  const sendMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post<{ data: TransferResult }>("/transfers", {
        recipientPhone: recipient!.phoneNumber,
        amount: Number(amount),
        currency,
        paymentMethod: provider,
        note: note.trim() || undefined,
      });
      return res.data.data;
    },
    onSuccess: (data) => setResult(data),
  });

  const canFind = digits.replace(/\D/g, "").length >= 7 && !lookupMutation.isPending;
  const canContinueStep2 = Number(amount) > 0;
  const canSend = !!provider && !sendMutation.isPending;

  const handleFind = (overridePhone?: string) => {
    const raw = overridePhone ?? digits;
    const full = `+231${raw.replace(/\D/g, "")}`;
    setLookupError("");
    lookupMutation.mutate(full);
  };

  // ── Success ──
  if (result) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <ScrollView contentContainerStyle={[styles.scroll, styles.successScroll]}>
          <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: colors.bgAccentMuted, borderWidth: 2, borderColor: colors.green, alignItems: "center", justifyContent: "center", marginBottom: spacing.lg }}>
            <Text style={{ fontSize: 32, color: colors.green, fontFamily: FONT_BOLD }}>✓</Text>
          </View>
          <Text style={{ fontSize: 22, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.3 }}>
            Transfer initiated
          </Text>
          <Text style={[text.body, { textAlign: "center", marginTop: spacing.sm }]}>
            {result.paymentInstructions}
          </Text>
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.green, marginTop: spacing.xl }]}
            onPress={() => navigation.goBack()}
            activeOpacity={0.85}
          >
            <Text style={styles.primaryBtnText}>Done</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ── Step 1 — Recipient ──
  if (step === 1) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            <Text style={{ fontSize: 11, fontFamily: FONT_BOLD, color: colors.textMuted, letterSpacing: 0.6, textTransform: "uppercase", marginBottom: spacing.xs }}>
              STEP 1 OF 3
            </Text>
            <Text style={{ fontSize: 22, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.3, marginBottom: spacing.lg }}>
              Who are you sending to?
            </Text>

            {recentRecipients.length > 0 && (
              <View style={{ marginBottom: spacing.lg }}>
                <Text style={fieldLabelStyle(colors)}>Recent</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -4 }}>
                  {recentRecipients.map((r) => {
                    const initials = (r.displayName ?? r.phoneNumber).slice(0, 2).toUpperCase();
                    return (
                      <TouchableOpacity
                        key={r.id}
                        style={{ alignItems: "center", backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, marginHorizontal: 4, width: 72 }}
                        onPress={() => {
                          const stripped = r.phoneNumber.replace(/^\+231/, "");
                          setDigits(stripped);
                          setLookupError("");
                          handleFind(stripped);
                        }}
                        activeOpacity={0.75}
                      >
                        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.bgAccentMuted, alignItems: "center", justifyContent: "center", marginBottom: 4 }}>
                          <Text style={{ color: colors.green, fontSize: 12, fontFamily: FONT_BOLD }}>{initials}</Text>
                        </View>
                        <Text style={{ color: colors.textPrimary, fontSize: 10, fontFamily: FONT_MEDIUM, textAlign: "center", width: "100%" }} numberOfLines={1}>
                          {r.displayName ?? r.phoneNumber.slice(-7)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            <Text style={fieldLabelStyle(colors)}>Phone number</Text>
            <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
              <View style={{ flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.md, height: 50 }}>
                <Text style={{ color: colors.textMuted, fontSize: 15, marginRight: spacing.sm, fontFamily: FONT_MEDIUM }}>+231</Text>
                <TextInput
                  style={{ flex: 1, color: colors.textPrimary, fontSize: 15, padding: 0 }}
                  placeholder="77 123 4567"
                  placeholderTextColor={colors.textMuted}
                  value={digits}
                  onChangeText={(v) => { setDigits(v); setRecipient(null); setLookupError(""); }}
                  keyboardType="phone-pad"
                  selectionColor={colors.green}
                  cursorColor={colors.green}
                />
              </View>
              <TouchableOpacity
                style={[{ height: 50, paddingHorizontal: spacing.lg, backgroundColor: colors.green, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }, !canFind && { opacity: 0.4 }]}
                onPress={() => handleFind()}
                disabled={!canFind}
                activeOpacity={0.8}
              >
                {lookupMutation.isPending
                  ? <ActivityIndicator color="#000" size="small" />
                  : <Text style={{ color: "#000", fontFamily: FONT_BOLD, fontSize: 14 }}>Find</Text>
                }
              </TouchableOpacity>
            </View>

            {!!lookupError && <Text style={{ color: colors.red, fontSize: 13, marginTop: spacing.sm }}>{lookupError}</Text>}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ── Step 2 — Amount & Details ──
  if (step === 2) {
    const minLabel = currency === "USD" ? "Min $0.50" : "Min L$5";
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            <Text style={{ fontSize: 11, fontFamily: FONT_BOLD, color: colors.textMuted, letterSpacing: 0.6, textTransform: "uppercase", marginBottom: spacing.xs }}>
              STEP 2 OF 3
            </Text>
            <Text style={{ fontSize: 22, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.3, marginBottom: spacing.lg }}>
              How much?
            </Text>

            {recipient && <RecipientCard recipient={recipient} compact />}

            <Text style={fieldLabelStyle(colors)}>Currency</Text>
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              {(["LRD", "USD"] as Currency[]).map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[{ flex: 1, height: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }, currency === c ? { backgroundColor: colors.green, borderColor: colors.green } : { backgroundColor: colors.bgSurface, borderColor: colors.border }]}
                  onPress={() => { setCurrency(c); setAmount(""); }}
                  activeOpacity={0.8}
                >
                  <Text style={{ fontSize: 13, fontFamily: FONT_BOLD, color: currency === c ? "#000" : colors.textMuted }}>
                    {c === "USD" ? "$ USD" : "L$ LRD"}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={fieldLabelStyle(colors)}>
              Amount  <Text style={{ color: colors.textMuted, fontFamily: FONT_REGULAR }}>{minLabel}</Text>
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md, paddingHorizontal: spacing.md, height: 50, marginBottom: spacing.xs }}>
              <Text style={{ color: colors.textMuted, fontSize: 15, fontFamily: FONT_SEMIBOLD, marginRight: spacing.xs }}>
                {currency === "USD" ? "$" : "L$"}
              </Text>
              <TextInput
                style={{ flex: 1, color: colors.textPrimary, fontSize: 15, padding: 0 }}
                placeholder="0.00"
                placeholderTextColor={colors.textMuted}
                value={amount}
                onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ""))}
                keyboardType="decimal-pad"
                selectionColor={colors.green}
                cursorColor={colors.green}
              />
            </View>

            <Text style={fieldLabelStyle(colors)}>
              Note  <Text style={{ color: colors.textMuted, fontFamily: FONT_REGULAR }}>optional</Text>
            </Text>
            <TextInput
              style={{ backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md, height: 50, paddingHorizontal: spacing.md, color: colors.textPrimary, fontSize: 15 }}
              placeholder="What's this for?"
              placeholderTextColor={colors.textMuted}
              value={note}
              onChangeText={setNote}
              selectionColor={colors.green}
              cursorColor={colors.green}
            />

            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.green }, !canContinueStep2 && { opacity: 0.4 }]}
              onPress={() => setStep(3)}
              disabled={!canContinueStep2}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>Review  →</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.backBtn} onPress={() => setStep(1)} activeOpacity={0.8}>
              <Text style={{ color: colors.textMuted, fontSize: 13, fontFamily: FONT_SEMIBOLD }}>← Back</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ── Step 3 — Confirm & Send ──
  const bothProviders = recipient?.hasOrange && recipient?.hasLonestar;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={{ fontSize: 11, fontFamily: FONT_BOLD, color: colors.textMuted, letterSpacing: 0.6, textTransform: "uppercase", marginBottom: spacing.xs }}>
            STEP 3 OF 3
          </Text>
          <Text style={{ fontSize: 22, fontFamily: FONT_BOLD, color: colors.textPrimary, letterSpacing: -0.3, marginBottom: spacing.lg }}>
            Confirm & send
          </Text>

          <View style={{ backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.lg, padding: spacing.md, marginBottom: spacing.sm, gap: spacing.sm }}>
            <SummaryRow label="To" value={recipient?.displayName ?? recipient?.phoneNumber ?? ""} colors={colors} />
            <SummaryRow
              label="Amount"
              value={formatDual(Number(amount), currency, rate)}
              colors={colors}
            />
            {!!note.trim() && <SummaryRow label="Note" value={note.trim()} colors={colors} />}
          </View>

          {bothProviders ? (
            <>
              <Text style={fieldLabelStyle(colors)}>Pay with</Text>
              <View style={{ flexDirection: "row", gap: spacing.sm, marginBottom: spacing.sm }}>
                {(["orange", "lonestar"] as Provider[]).map((p) => (
                  <TouchableOpacity
                    key={p}
                    style={[{ flex: 1, height: 50, borderWidth: 1, borderRadius: radii.md, alignItems: "center", justifyContent: "center" }, provider === p ? { borderColor: colors.green, backgroundColor: colors.bgAccentMuted } : { backgroundColor: colors.bgSurface, borderColor: colors.border }]}
                    onPress={() => setProvider(p)}
                    activeOpacity={0.8}
                  >
                    <Text style={{ fontSize: 13, fontFamily: FONT_SEMIBOLD, color: provider === p ? colors.green : colors.textSecondary }}>
                      {p === "orange" ? "Orange Money" : "Lonestar MTN"}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.sm }}>
              <Text style={fieldLabelStyle(colors)}>Pay via</Text>
              <View style={{ backgroundColor: colors.bgAccentMuted, borderWidth: 1, borderColor: colors.green, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.xs + 2 }}>
                <Text style={{ color: colors.green, fontSize: 13, fontFamily: FONT_SEMIBOLD }}>
                  {provider === "orange" ? "Orange Money" : "Lonestar MTN"}
                </Text>
              </View>
            </View>
          )}

          {sendMutation.isError && (
            <Text style={{ color: colors.red, fontSize: 13, marginTop: spacing.sm }}>
              {((sendMutation.error as { response?: { data?: { error?: string } } })
                ?.response?.data?.error) ?? "Transfer failed. Please try again."}
            </Text>
          )}

          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.green }, !canSend && { opacity: 0.4 }]}
            onPress={() => sendMutation.mutate()}
            disabled={!canSend}
            activeOpacity={0.85}
          >
            {sendMutation.isPending
              ? <ActivityIndicator color="#000" />
              : <Text style={styles.primaryBtnText}>
                  Send {currency === "USD" ? "$" : "L$"}{Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </Text>
            }
          </TouchableOpacity>

          <TouchableOpacity style={styles.backBtn} onPress={() => setStep(2)} activeOpacity={0.8}>
            <Text style={{ color: colors.textMuted, fontSize: 13, fontFamily: FONT_SEMIBOLD }}>← Back</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function RecipientCard({ recipient, compact }: { recipient: RecipientProfile; compact?: boolean }) {
  const { colors } = useTheme();
  const text = getTextStyles(colors);
  const tierColors = getTierColors(recipient.tier);
  const initials = (recipient.displayName ?? recipient.phoneNumber).slice(0, 2).toUpperCase();
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: spacing.md, backgroundColor: colors.bgSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.lg, padding: spacing.md }, compact ? { marginBottom: spacing.sm } : { marginBottom: spacing.md }]}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.avatarGreenBg, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: colors.avatarGreenText, fontSize: 14, fontFamily: FONT_BOLD }}>{initials}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontFamily: FONT_BOLD, color: colors.textPrimary }}>
          {recipient.displayName ?? "—"}
        </Text>
        <Text style={[text.caption, { marginTop: 2 }]}>{recipient.phoneNumber}</Text>
      </View>
      <View style={{ paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radii.sm, backgroundColor: tierColors.bg }}>
        <Text style={{ fontSize: 10, fontFamily: FONT_BOLD, letterSpacing: 0.4, color: tierColors.text }}>
          {recipient.tier.charAt(0).toUpperCase() + recipient.tier.slice(1)}
        </Text>
      </View>
    </View>
  );
}

function SummaryRow({ label, value, colors }: { label: string; value: string; colors: import("../../theme/tokens").ColorPalette }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
      <Text style={{ fontSize: 13, color: colors.textSecondary, fontFamily: FONT_MEDIUM }}>{label}</Text>
      <Text style={{ fontSize: 13, color: colors.textPrimary, fontFamily: FONT_SEMIBOLD, flex: 1, textAlign: "right" }}>{value}</Text>
    </View>
  );
}

function fieldLabelStyle(colors: import("../../theme/tokens").ColorPalette) {
  return {
    fontSize: 12,
    fontFamily: FONT_SEMIBOLD,
    color: colors.textMuted,
    letterSpacing: 0.2,
    marginTop: spacing.md,
    marginBottom: spacing.xs + 2,
  };
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing.lg, paddingBottom: 80, paddingTop: spacing.lg },
  successScroll: { flex: 1, alignItems: "center", justifyContent: "center" },
  primaryBtn: {
    marginTop: spacing.md,
    height: 50,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#000", fontFamily: FONT_BOLD, fontSize: 14 },
  backBtn: { marginTop: spacing.sm, height: 44, alignItems: "center", justifyContent: "center" },
});
