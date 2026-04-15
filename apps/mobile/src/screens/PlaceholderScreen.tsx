import { SafeAreaView, StyleSheet, Text, View } from "react-native";
import { colors, spacing } from "../theme/tokens";
import { text } from "../theme/typography";

export function PlaceholderScreen({ title }: { title: string }) {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.wrap}>
        <Text style={text.label}>Coming soon</Text>
        <Text style={[text.heading, { marginTop: 4 }]}>{title}</Text>
        <Text style={[text.body, { marginTop: spacing.sm, textAlign: "center" }]}>
          This surface is being designed. Hold tight.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  wrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
});
