import { Text, View } from "react-native";
import { APP_NAME } from "@bamboo/shared";

export default function App() {
  return (
    <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
      <Text style={{ fontSize: 24, fontWeight: "bold" }}>{APP_NAME}</Text>
      <Text>Digital Savings Circle Platform for Liberia</Text>
    </View>
  );
}
