import { useRef, useState } from "react";
import {
  Animated,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Video, ResizeMode } from "expo-av";
import { LinearGradient } from "expo-linear-gradient";
import { useAuth } from "../../context/AuthContext";
import { radii, spacing } from "../../theme/tokens";
import { FONT_MEDIUM, FONT_SEMIBOLD, FONT_BOLD } from "../../theme/typography";

type Provider = "orange" | "lonestar" | "both";

interface ProviderOption {
  id: Provider;
  name: string;
  accentColor: string;
  hint: string;
  placeholder: string;
}

const PROVIDERS: ProviderOption[] = [
  {
    id: "orange",
    name: "Orange Money",
    accentColor: "#FF6600",
    hint: "Orange Liberia mobile money",
    placeholder: "77 123 4567",
  },
  {
    id: "lonestar",
    name: "Lonestar MTN",
    accentColor: "#FFCC00",
    hint: "Lonestar MTN mobile money",
    placeholder: "88 123 4567",
  },
  {
    id: "both",
    name: "Both providers",
    accentColor: "#4ADE80",
    hint: "Link Orange and Lonestar accounts",
    placeholder: "",
  },
];

export function LinkMobileMoneyScreen() {
  const { linkMobileMoney } = useAuth();
  const videoOpacity = useRef(new Animated.Value(0)).current;

  const [provider, setProvider] = useState<Provider>("orange");
  const [orangeNumber, setOrangeNumber] = useState("");
  const [lonestarNumber, setLonestarNumber] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsOrange = provider === "orange" || provider === "both";
  const needsLonestar = provider === "lonestar" || provider === "both";

  const orangeValid = orangeNumber.replace(/\D/g, "").length >= 7;
  const lonestarValid = lonestarNumber.replace(/\D/g, "").length >= 7;
  const isValid = (!needsOrange || orangeValid) && (!needsLonestar || lonestarValid);

  const handleSubmit = async () => {
    if (!isValid) return;
    setError(null);
    setLoading(true);
    try {
      await linkMobileMoney({
        provider,
        orangeMoneyNumber: needsOrange ? `+231${orangeNumber.replace(/\D/g, "")}` : null,
        lonestarNumber: needsLonestar ? `+231${lonestarNumber.replace(/\D/g, "")}` : null,
      });
      // RootNavigator re-evaluates once user.orangeMoneyNumber / lonestarNumber is set
      // and automatically routes to the App — no explicit navigation needed.
    } catch (e: unknown) {
      const d = (e as { response?: { data?: { error?: string; message?: string } } })?.response?.data;
      const msg = d?.error ?? d?.message ?? "Failed to link account. Please try again.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      {/* Background video — fades in once ready to avoid the black-frame flash */}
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
      <LinearGradient
        colors={["rgba(0,0,0,0.72)", "transparent", "transparent", "rgba(0,0,0,0.92)"]}
        locations={[0, 0.35, 0.65, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={[StyleSheet.absoluteFill, styles.scrim]} pointerEvents="none" />

      <SafeAreaView style={{ flex: 1 }}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Header */}
            <View style={styles.headerWrap}>
              <Text style={styles.title}>Link Mobile Money</Text>
              <Text style={styles.subtitle}>
                Required to send and receive payments in Bamboo.
                {"\n"}You can link both providers.
              </Text>
            </View>

            {/* Form card */}
            <View style={styles.card}>
              {error && (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}

              {/* Provider selection */}
              <Text style={styles.sectionLabel}>Choose provider</Text>
              {PROVIDERS.map((p) => (
                <ProviderRow
                  key={p.id}
                  option={p}
                  selected={provider === p.id}
                  onPress={() => { setProvider(p.id); setError(null); }}
                />
              ))}

              {/* Orange Money number */}
              {needsOrange && (
                <NumberInput
                  label="Orange Money number"
                  placeholder="77 123 4567"
                  accentColor="#FF6600"
                  value={orangeNumber}
                  onChange={setOrangeNumber}
                  editable={!loading}
                />
              )}

              {/* Lonestar number */}
              {needsLonestar && (
                <NumberInput
                  label="Lonestar MTN number"
                  placeholder="88 123 4567"
                  accentColor="#FFCC00"
                  value={lonestarNumber}
                  onChange={setLonestarNumber}
                  editable={!loading}
                />
              )}

              {/* Submit */}
              <TouchableOpacity
                style={[styles.btn, (!isValid || loading) && { opacity: 0.4 }]}
                onPress={handleSubmit}
                disabled={!isValid || loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#000" />
                ) : (
                  <Text style={styles.btnText}>Link account  →</Text>
                )}
              </TouchableOpacity>

              <Text style={styles.note}>
                Your mobile money number is used for payouts and contributions.
                {"\n"}You can update it anytime in Settings.
              </Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function ProviderRow({
  option,
  selected,
  onPress,
}: {
  option: ProviderOption;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={[
        styles.providerCard,
        {
          borderColor: selected ? option.accentColor : "rgba(255,255,255,0.12)",
          backgroundColor: selected ? option.accentColor + "1A" : "rgba(255,255,255,0.05)",
        },
      ]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <View style={[styles.providerDot, { backgroundColor: option.accentColor }]} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.providerName, { color: selected ? "#fff" : "rgba(255,255,255,0.7)" }]}>
          {option.name}
        </Text>
        <Text style={styles.providerHint}>{option.hint}</Text>
      </View>
      <View style={[styles.radioOuter, { borderColor: selected ? option.accentColor : "rgba(255,255,255,0.25)" }]}>
        {selected && <View style={[styles.radioInner, { backgroundColor: option.accentColor }]} />}
      </View>
    </TouchableOpacity>
  );
}

function NumberInput({
  label,
  placeholder,
  accentColor,
  value,
  onChange,
  editable,
}: {
  label: string;
  placeholder: string;
  accentColor: string;
  value: string;
  onChange: (v: string) => void;
  editable: boolean;
}) {
  return (
    <>
      <Text style={[styles.sectionLabel, { marginTop: spacing.lg }]}>{label}</Text>
      <View style={styles.phoneRow}>
        <Text style={styles.prefix}>+231</Text>
        <TextInput
          style={styles.phoneInput}
          keyboardType="phone-pad"
          placeholder={placeholder}
          placeholderTextColor="rgba(255,255,255,0.28)"
          value={value}
          onChangeText={onChange}
          selectionColor={accentColor}
          cursorColor={accentColor}
          editable={editable}
        />
      </View>
    </>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  scrim: { backgroundColor: "rgba(0,0,0,0.35)" },
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl * 2,
  },
  headerWrap: {
    alignItems: "center",
    marginBottom: spacing.xl,
  },
  title: {
    fontSize: 30,
    fontFamily: "BitcountGridDouble-Regular",
    color: "#fff",
    letterSpacing: 0.5,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 14,
    fontFamily: FONT_MEDIUM,
    color: "rgba(255,255,255,0.5)",
    textAlign: "center",
    marginTop: spacing.sm,
    lineHeight: 21,
  },
  card: {
    backgroundColor: "rgba(0,0,0,0.52)",
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.1)",
    padding: spacing.lg,
  },
  errorBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    borderColor: "rgba(226,75,74,0.55)",
    backgroundColor: "rgba(226,75,74,0.14)",
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  errorText: { color: "#FF6B6A", fontSize: 13, fontFamily: FONT_MEDIUM },
  sectionLabel: {
    fontSize: 11,
    fontFamily: FONT_BOLD,
    color: "rgba(255,255,255,0.38)",
    letterSpacing: 0.9,
    textTransform: "uppercase",
    marginBottom: spacing.sm,
  },
  providerCard: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.md,
  },
  providerDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    flexShrink: 0,
  },
  providerName: {
    fontSize: 14,
    fontFamily: FONT_SEMIBOLD,
  },
  providerHint: {
    fontSize: 11,
    color: "rgba(255,255,255,0.38)",
    marginTop: 2,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  phoneRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderColor: "rgba(255,255,255,0.14)",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    height: 52,
    marginBottom: spacing.xs,
  },
  prefix: {
    color: "rgba(255,255,255,0.42)",
    fontSize: 16,
    marginRight: spacing.sm,
    fontFamily: FONT_MEDIUM,
  },
  phoneInput: {
    flex: 1,
    color: "#fff",
    fontSize: 16,
    padding: 0,
  },
  btn: {
    marginTop: spacing.lg,
    height: 52,
    borderRadius: radii.md,
    backgroundColor: "#4ADE80",
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: {
    color: "#000",
    fontFamily: FONT_BOLD,
    fontSize: 15,
    letterSpacing: -0.2,
  },
  note: {
    fontSize: 12,
    fontFamily: FONT_MEDIUM,
    color: "rgba(255,255,255,0.3)",
    textAlign: "center",
    marginTop: spacing.lg,
    lineHeight: 18,
  },
});
