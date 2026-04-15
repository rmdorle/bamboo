import { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { colors, radii, spacing } from "../theme/tokens";
import { text } from "../theme/typography";

export function LoginScreen({ onAuthed }: { onAuthed?: () => void }) {
  const [phone, setPhone] = useState("");
  const [stage, setStage] = useState<"phone" | "otp">("phone");
  const [otp, setOtp] = useState<string[]>(["", "", "", "", "", ""]);
  const otpRefs = useRef<Array<TextInput | null>>([]);

  const canSend = phone.replace(/\D/g, "").length >= 7;
  const canSubmit = otp.every((c) => c.length === 1);

  const submitOtp = () => {
    if (canSubmit) onAuthed?.();
  };

  const updateOtp = (i: number, v: string) => {
    const digit = v.replace(/\D/g, "").slice(-1);
    const next = [...otp];
    next[i] = digit;
    setOtp(next);
    if (digit && i < 5) otpRefs.current[i + 1]?.focus();
    if (digit && i === 5 && next.every((c) => c.length === 1)) onAuthed?.();
  };

  const otpKey = (i: number, key: string) => {
    if (key === "Backspace" && !otp[i] && i > 0) {
      otpRefs.current[i - 1]?.focus();
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <View style={styles.container}>
          <View style={styles.logoWrap}>
            <Text style={styles.wordmark}>Bamboo</Text>
            <Text style={[text.caption, { marginTop: 6 }]}>Savings circles, reimagined.</Text>
          </View>

          {stage === "phone" ? (
            <View style={{ width: "100%" }}>
              <Text style={[text.label, { marginBottom: spacing.sm }]}>Phone number</Text>
              <View style={styles.phoneInput}>
                <Text style={styles.prefix}>+231</Text>
                <TextInput
                  style={styles.phoneField}
                  keyboardType="phone-pad"
                  placeholder="77 123 4567"
                  placeholderTextColor={colors.textMuted}
                  value={phone}
                  onChangeText={setPhone}
                  selectionColor={colors.green}
                  cursorColor={colors.green}
                />
              </View>

              <TouchableOpacity
                activeOpacity={0.85}
                disabled={!canSend}
                onPress={() => setStage("otp")}
                style={[styles.primaryBtn, !canSend && { opacity: 0.4 }]}
              >
                <Text style={styles.primaryBtnText}>Send code</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ width: "100%" }}>
              <Text style={[text.label, { marginBottom: spacing.sm }]}>
                Enter the 6-digit code
              </Text>
              <View style={styles.otpRow}>
                {otp.map((digit, i) => (
                  <TextInput
                    key={i}
                    ref={(el) => {
                      otpRefs.current[i] = el;
                    }}
                    value={digit}
                    onChangeText={(v) => updateOtp(i, v)}
                    onKeyPress={({ nativeEvent }) => otpKey(i, nativeEvent.key)}
                    keyboardType="number-pad"
                    maxLength={1}
                    style={styles.otpBox}
                    selectionColor={colors.green}
                    cursorColor={colors.green}
                  />
                ))}
              </View>

              <TouchableOpacity
                activeOpacity={0.85}
                disabled={!canSubmit}
                onPress={submitOtp}
                style={[styles.primaryBtn, !canSubmit && { opacity: 0.4 }]}
              >
                <Text style={styles.primaryBtnText}>Verify</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{ alignSelf: "center", marginTop: spacing.md }}
                onPress={() => setStage("phone")}
              >
                <Text style={text.caption}>Change phone number</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  container: {
    flex: 1,
    paddingHorizontal: spacing.xl,
    justifyContent: "center",
    alignItems: "center",
  },
  logoWrap: { alignItems: "center", marginBottom: spacing.xl * 2 },
  logoBadge: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.green,
    alignItems: "center",
    justifyContent: "center",
  },
  leaf: {
    width: 22,
    height: 22,
    borderTopLeftRadius: 22,
    borderBottomRightRadius: 22,
    borderWidth: 2,
    borderColor: "#000",
    transform: [{ rotate: "-20deg" }],
  },
  wordmark: {
    fontFamily: "Cuckoo",
    fontSize: 48,
    fontWeight: "400",
    color: colors.green,
    marginTop: spacing.md,
    letterSpacing: -0.6,
  },

  phoneInput: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.bgSurface,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    height: 52,
  },
  prefix: { color: colors.textMuted, fontSize: 16, marginRight: spacing.sm, fontWeight: "500" },
  phoneField: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 16,
    padding: 0,
  },

  primaryBtn: {
    marginTop: spacing.lg,
    backgroundColor: colors.green,
    height: 52,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#000", fontWeight: "700", fontSize: 15, letterSpacing: -0.2 },

  otpRow: { flexDirection: "row", justifyContent: "space-between" },
  otpBox: {
    width: 44,
    height: 52,
    backgroundColor: colors.bgSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    color: colors.textPrimary,
    fontSize: 20,
    fontWeight: "600",
    textAlign: "center",
  },
});
