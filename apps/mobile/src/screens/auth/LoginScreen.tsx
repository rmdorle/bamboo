import { useEffect, useRef, useState } from "react";
import {
  Animated,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Video, ResizeMode } from "expo-av";
import { LinearGradient } from "expo-linear-gradient";
import * as AppleAuthentication from "expo-apple-authentication";
import { useAuth } from "../../context/AuthContext";
import type { AppleCredentialPayload } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { radii, spacing } from "../../theme/tokens";
import { getTextStyles, FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";

export function LoginScreen() {
  const { sendOTP, verifyOTP, signInWithApple } = useAuth();
  const { colors, scheme } = useTheme();
  const text = getTextStyles(colors);

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [phone, setPhone] = useState("");
  const [stage, setStage] = useState<"phone" | "otp">("phone");
  const [otp, setOtp] = useState<string[]>(["", "", "", "", "", ""]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAppleAvailable, setIsAppleAvailable] = useState(false);
  const otpRefs = useRef<Array<TextInput | null>>([]);
  const videoOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    AppleAuthentication.isAvailableAsync()
      .then(setIsAppleAvailable)
      .catch(() => {});
  }, []);

  const canSend = phone.replace(/\D/g, "").length >= 7;
  const canSubmit = otp.every((c) => c.length === 1);

  const handleSend = async () => {
    setError(null);
    setLoading(true);
    try {
      await sendOTP(`+231${phone.replace(/\D/g, "")}`);
      setStage("otp");
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        "Failed to send code. Please try again.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (codeOverride?: string) => {
    const code = codeOverride ?? otp.join("");
    if (code.length < 6) return;
    setError(null);
    setLoading(true);
    try {
      await verifyOTP(`+231${phone.replace(/\D/g, "")}`, code);
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        "Invalid code. Please try again.";
      setError(msg);
      setOtp(["", "", "", "", "", ""]);
      otpRefs.current[0]?.focus();
    } finally {
      setLoading(false);
    }
  };

  const handleAppleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      });

      if (!credential.identityToken || !credential.authorizationCode) {
        setError("Apple sign-in failed. Please try again.");
        return;
      }

      const payload: AppleCredentialPayload = {
        identityToken: credential.identityToken,
        authorizationCode: credential.authorizationCode,
        appleUserId: credential.user,
        email: credential.email ?? null,
        fullName: credential.fullName
          ? {
              givenName: credential.fullName.givenName ?? null,
              familyName: credential.fullName.familyName ?? null,
            }
          : null,
      };

      await signInWithApple(payload);
    } catch (e: unknown) {
      const err = e as { code?: string; response?: { data?: { message?: string } } };
      if (err.code === "ERR_REQUEST_CANCELED") return;
      const msg =
        err.response?.data?.message ?? "Sign in failed. Please try again.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const updateOtp = (i: number, v: string) => {
    const digit = v.replace(/\D/g, "").slice(-1);
    const next = [...otp];
    next[i] = digit;
    setOtp(next);
    if (digit && i < 5) otpRefs.current[i + 1]?.focus();
    if (digit && i === 5 && next.every((c) => c.length === 1)) {
      // Pass the completed code directly — avoids reading stale `otp` state
      handleVerify(next.join(""));
    }
  };

  const otpKey = (i: number, key: string) => {
    if (key === "Backspace" && !otp[i] && i > 0) {
      otpRefs.current[i - 1]?.focus();
    }
  };

  return (
    <View style={styles.root}>
      {/* ── Background video ── */}
      {/* Starts invisible; fades in once the native decoder signals it is ready.
          Prevents the black-frame flash that occurs while expo-av initialises. */}
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: videoOpacity }]}>
        <Video
          source={require("../../../assets/videos/login-background.mp4")}
          style={StyleSheet.absoluteFill}
          resizeMode={ResizeMode.COVER}
          shouldPlay
          isLooping
          isMuted
          useNativeControls={false}
          onReadyForDisplay={() => {
            Animated.timing(videoOpacity, {
              toValue: 1,
              duration: 600,
              useNativeDriver: true,
            }).start();
          }}
        />
      </Animated.View>

      {/* ── Radial gradient film (vignette) ── */}
      {/* Vertical pass: heavy dark top + dark bottom, transparent center */}
      <LinearGradient
        colors={["rgba(0,0,0,0.72)", "transparent", "transparent", "rgba(0,0,0,0.85)"]}
        locations={[0, 0.35, 0.65, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {/* Horizontal pass: dark edges, transparent center */}
      <LinearGradient
        colors={["rgba(0,0,0,0.55)", "transparent", "rgba(0,0,0,0.55)"]}
        locations={[0, 0.5, 1]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {/* Center darkening film so text stays legible */}
      <View style={[StyleSheet.absoluteFill, styles.centerFilm]} pointerEvents="none" />
      {/* Strong bottom-half scrim — anchors the form area */}
      <LinearGradient
        colors={["transparent", "rgba(0,0,0,0.65)"]}
        locations={[0.3, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1 }}
        >
          <View style={styles.container}>
            <View style={styles.logoWrap}>
              <Text style={styles.logoText}>
                Bamboo
              </Text>
              <Text style={[text.caption, { marginTop: 6, color: "rgba(255,255,255,0.7)" }]}>
                Savings circles, reimagined.
              </Text>
            </View>

            <View style={styles.formCard}>
            {/* Sign In / Sign Up toggle — only shown on the phone entry stage */}
            {stage === "phone" && (
              <View style={styles.modeToggle}>
                {(["signin", "signup"] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.modeTab, mode === m && styles.modeTabActive]}
                    onPress={() => { setMode(m); setError(null); }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.modeTabText, mode === m && styles.modeTabTextActive]}>
                      {m === "signin" ? "Sign In" : "Sign Up"}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {error && (
              <View style={[styles.errorBox, { borderColor: "rgba(226,75,74,0.6)", backgroundColor: "rgba(226,75,74,0.15)" }]}>
                <Text style={{ color: "#FF6B6A", fontSize: 13 }}>{error}</Text>
              </View>
            )}

            {stage === "phone" ? (
              <View style={{ width: "100%" }}>
                <Text style={[text.label, { marginBottom: spacing.sm, color: "rgba(255,255,255,0.5)" }]}>
                  {mode === "signup" ? "Your phone number" : "Phone number"}
                </Text>
                <View style={[styles.phoneInput, styles.glassInput]}>
                  <Text style={{ color: "rgba(255,255,255,0.45)", fontSize: 16, marginRight: spacing.sm, fontFamily: FONT_MEDIUM }}>+231</Text>
                  <TextInput
                    style={{ flex: 1, color: "#fff", fontSize: 16, padding: 0 }}
                    keyboardType="phone-pad"
                    placeholder="77 123 4567"
                    placeholderTextColor="rgba(255,255,255,0.3)"
                    value={phone}
                    onChangeText={setPhone}
                    selectionColor={colors.green}
                    cursorColor={colors.green}
                    editable={!loading}
                  />
                </View>
                {mode === "signup" && (
                  <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", marginTop: spacing.sm, lineHeight: 18 }}>
                    We'll text you a code to verify your number. No password needed.
                  </Text>
                )}

                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={!canSend || loading}
                  onPress={handleSend}
                  style={[styles.primaryBtn, { backgroundColor: colors.green }, (!canSend || loading) && { opacity: 0.4 }]}
                >
                  {loading ? (
                    <ActivityIndicator color="#000" />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {mode === "signup" ? "Create account" : "Send code"}
                    </Text>
                  )}
                </TouchableOpacity>

                {isAppleAvailable && (
                  <>
                    <View style={styles.dividerRow}>
                      <View style={[styles.dividerLine, { backgroundColor: "rgba(255,255,255,0.15)" }]} />
                      <Text style={[text.caption, { marginHorizontal: spacing.sm, color: "rgba(255,255,255,0.35)" }]}>or</Text>
                      <View style={[styles.dividerLine, { backgroundColor: "rgba(255,255,255,0.15)" }]} />
                    </View>
                    <AppleAuthentication.AppleAuthenticationButton
                      buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                      buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                      cornerRadius={radii.md}
                      style={styles.appleBtn}
                      onPress={handleAppleSignIn}
                    />
                  </>
                )}
              </View>
            ) : (
              <View style={{ width: "100%" }}>
                <Text style={[text.label, { marginBottom: spacing.sm, color: "rgba(255,255,255,0.5)" }]}>
                  Enter the 6-digit code
                </Text>
                <View style={styles.otpRow}>
                  {otp.map((digit, i) => (
                    <TextInput
                      key={i}
                      ref={(el) => { otpRefs.current[i] = el; }}
                      value={digit}
                      onChangeText={(v) => updateOtp(i, v)}
                      onKeyPress={({ nativeEvent }) => otpKey(i, nativeEvent.key)}
                      keyboardType="number-pad"
                      maxLength={1}
                      style={[styles.otpBox, styles.glassInput, { color: "#fff" }]}
                      selectionColor={colors.green}
                      cursorColor={colors.green}
                      editable={!loading}
                    />
                  ))}
                </View>
                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={!canSubmit || loading}
                  onPress={() => handleVerify()}
                  style={[styles.primaryBtn, { backgroundColor: colors.green }, (!canSubmit || loading) && { opacity: 0.4 }]}
                >
                  {loading ? (
                    <ActivityIndicator color="#000" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Verify</Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ alignSelf: "center", marginTop: spacing.md }}
                  onPress={() => { setStage("phone"); setOtp(["", "", "", "", "", ""]); setError(null); }}
                  disabled={loading}
                >
                  <Text style={[text.caption, { color: "rgba(255,255,255,0.45)" }]}>Change phone number</Text>
                </TouchableOpacity>
              </View>
            )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  safeArea: { flex: 1 },
  container: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: spacing.xl },
  formCard: {
    width: "100%",
    backgroundColor: "rgba(0,0,0,0.45)",
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.1)",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
  },
  logoWrap: { alignItems: "center", marginBottom: spacing.xl * 2 },
  logoText: {
    fontSize: 48,
    fontFamily: "BitcountGridDouble-Regular",
    color: "#fff",
    marginTop: spacing.md,
    letterSpacing: 1,
  },
  centerFilm: {
    backgroundColor: "rgba(0,0,0,0.32)",
  },
  errorBox: {
    width: "100%",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  glassInput: {
    backgroundColor: "rgba(255,255,255,0.08)",
    borderColor: "rgba(255,255,255,0.15)",
  },
  phoneInput: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    height: 52,
  },
  primaryBtn: {
    marginTop: spacing.lg,
    height: 52,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: { color: "#000", fontFamily: FONT_BOLD, fontSize: 15, letterSpacing: -0.2 },
  otpRow: { flexDirection: "row", justifyContent: "space-between" },
  otpBox: {
    width: 44,
    height: 52,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    fontSize: 20,
    fontFamily: FONT_SEMIBOLD,
    textAlign: "center",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
  appleBtn: { width: "100%", height: 52 },
  modeToggle: {
    flexDirection: "row",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: radii.md,
    padding: 3,
    marginBottom: spacing.lg,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: radii.sm,
    alignItems: "center",
  },
  modeTabActive: {
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  modeTabText: {
    fontSize: 13,
    fontFamily: FONT_MEDIUM,
    color: "rgba(255,255,255,0.4)",
  },
  modeTabTextActive: {
    color: "#fff",
    fontFamily: FONT_BOLD,
  },
});
