import { useState } from "react";
import { StatusBar, View } from "react-native";
import { colors } from "./theme/tokens";
import { BottomNav, TabKey } from "./navigation/BottomNav";
import { LoginScreen } from "./screens/LoginScreen";
import { MemberDashboardScreen } from "./screens/MemberDashboardScreen";
import { PlaceholderScreen } from "./screens/PlaceholderScreen";

export default function App() {
  const [authed, setAuthed] = useState(false);
  const [tab, setTab] = useState<TabKey>("overview");

  return (
    <View style={{ flex: 1, backgroundColor: "#111110" }}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bgBase} />
      {!authed ? (
        <LoginScreen onAuthed={() => setAuthed(true)} />
      ) : (
        <>
          <View style={{ flex: 1 }}>
            {tab === "overview" && <MemberDashboardScreen />}
            {tab === "groups" && <PlaceholderScreen title="My groups" />}
            {tab === "payments" && <PlaceholderScreen title="Payments" />}
            {tab === "account" && <PlaceholderScreen title="Account" />}
          </View>
          <BottomNav active={tab} onChange={setTab} />
        </>
      )}
    </View>
  );
}
