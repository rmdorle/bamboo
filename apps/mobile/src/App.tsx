import "react-native-gesture-handler";
import { registerRootComponent } from "expo";
import { useFonts } from "expo-font";
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from "@expo-google-fonts/plus-jakarta-sans";
import { NavigationContainer } from "@react-navigation/native";
import { StatusBar, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "./context/AuthContext";
import { QueryProvider } from "./context/QueryProvider";
import { ThemeProvider, useTheme } from "./context/ThemeContext";
import { RootNavigator } from "./navigation/RootNavigator";

// Base font (Plus Jakarta Sans) is applied by components/Text — import Text/TextInput from there.

function AppShell() {
  const { colors, scheme } = useTheme();
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <SafeAreaProvider>
        <QueryProvider>
          <AuthProvider>
            <NavigationContainer>
              <StatusBar
                barStyle={scheme === "dark" ? "light-content" : "dark-content"}
                backgroundColor={colors.bgBase}
              />
              <RootNavigator />
            </NavigationContainer>
          </AuthProvider>
        </QueryProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function App() {
  const [fontsLoaded] = useFonts({
    "BitcountGridDouble-Regular": require("../assets/fonts/BitcountGridDouble-Regular.ttf"),
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });

  if (!fontsLoaded) {
    return <View style={{ flex: 1, backgroundColor: "#111110" }} />;
  }

  return (
    <ThemeProvider>
      <AppShell />
    </ThemeProvider>
  );
}

registerRootComponent(App);
