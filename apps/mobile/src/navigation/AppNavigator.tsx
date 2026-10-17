import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StyleSheet } from "react-native";
import { Text } from "../components/Text";
import { FONT_SEMIBOLD } from "../theme/typography";
import { Icon } from "../components/Icon";
import { AccountScreen } from "../screens/account/AccountScreen";
import { CircleScoreScreen } from "../screens/score/CircleScoreScreen";
import { CreateGroupScreen } from "../screens/groups/CreateGroupScreen";
import { DashboardScreen } from "../screens/overview/DashboardScreen";
import { GroupDetailScreen } from "../screens/groups/GroupDetailScreen";
import { GroupListScreen } from "../screens/groups/GroupListScreen";
import { MarketplaceDetailScreen } from "../screens/marketplace/MarketplaceDetailScreen";
import { MarketplaceScreen } from "../screens/marketplace/MarketplaceScreen";
import { PaymentsScreen } from "../screens/payments/PaymentsScreen";
import { SendScreen } from "../screens/send/SendScreen";
import { useTheme } from "../context/ThemeContext";
import {
  AccountStackParamList,
  AppTabParamList,
  GroupsStackParamList,
  HomeStackParamList,
  MarketplaceStackParamList,
} from "./types";

const Tab = createBottomTabNavigator<AppTabParamList>();
const HomeStack = createNativeStackNavigator<HomeStackParamList>();
const GroupsStack = createNativeStackNavigator<GroupsStackParamList>();
const MarketplaceStack = createNativeStackNavigator<MarketplaceStackParamList>();
const AccountStack = createNativeStackNavigator<AccountStackParamList>();

function useStackOptions() {
  const { colors } = useTheme();
  return {
    headerStyle: { backgroundColor: colors.bgBase },
    headerTintColor: colors.textPrimary,
    headerTitleStyle: { fontFamily: FONT_SEMIBOLD, fontSize: 16 },
    headerBackButtonDisplayMode: "minimal",
    contentStyle: { backgroundColor: colors.bgBase },
  } as const;
}

function HomeNavigator() {
  const stackOptions = useStackOptions();
  return (
    <HomeStack.Navigator screenOptions={stackOptions}>
      <HomeStack.Screen name="Dashboard" component={DashboardScreen} options={{ headerShown: false }} />
      <HomeStack.Screen name="CreateGroup" component={CreateGroupScreen} options={{ title: "Create circle" }} />
      <HomeStack.Screen name="GroupDetail" component={GroupDetailScreen} options={{ title: "Circle" }} />
      <HomeStack.Screen name="Send" component={SendScreen} options={{ title: "Send money" }} />
    </HomeStack.Navigator>
  );
}

function GroupsNavigator() {
  const stackOptions = useStackOptions();
  return (
    <GroupsStack.Navigator screenOptions={stackOptions}>
      <GroupsStack.Screen name="GroupList" component={GroupListScreen} options={{ title: "My circles" }} />
      <GroupsStack.Screen name="GroupDetail" component={GroupDetailScreen} options={{ title: "Circle" }} />
      <GroupsStack.Screen name="CreateGroup" component={CreateGroupScreen} options={{ title: "Create circle" }} />
    </GroupsStack.Navigator>
  );
}

function MarketplaceNavigator() {
  const stackOptions = useStackOptions();
  return (
    <MarketplaceStack.Navigator screenOptions={stackOptions}>
      <MarketplaceStack.Screen name="MarketplaceList" component={MarketplaceScreen} options={{ headerShown: false }} />
      <MarketplaceStack.Screen name="MarketplaceDetail" component={MarketplaceDetailScreen} options={{ title: "Circle details" }} />
    </MarketplaceStack.Navigator>
  );
}

function AccountNavigator() {
  const stackOptions = useStackOptions();
  return (
    <AccountStack.Navigator screenOptions={stackOptions}>
      <AccountStack.Screen name="AccountMain" component={AccountScreen} options={{ title: "Account" }} />
      <AccountStack.Screen name="Groups" component={GroupsNavigator} options={{ headerShown: false }} />
      <AccountStack.Screen name="Payments" component={PaymentsScreen} options={{ title: "Payments" }} />
    </AccountStack.Navigator>
  );
}

type TabIconName = "home" | "store" | "chart" | "person";

const TAB_ICONS: Record<string, TabIconName> = {
  Home: "home",
  Marketplace: "store",
  Score: "chart",
  Account: "person",
};

const TAB_LABELS: Record<string, string> = {
  Home: "Home",
  Marketplace: "Market",
  Score: "Score",
  Account: "Account",
};

export function AppNavigator() {
  const { colors } = useTheme();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: {
          backgroundColor: colors.bgSurface2,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderSubtle,
          height: 88,
          paddingBottom: 20,
          paddingTop: 8,
        },
        tabBarShowLabel: true,
        tabBarActiveTintColor: colors.green,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarIcon: ({ color }) => {
          const name = TAB_ICONS[route.name] ?? "home";
          return <Icon name={name} color={color} size={22} />;
        },
        tabBarLabel: ({ color }) => (
          <Text style={[styles.tabLabel, { color }]}>{TAB_LABELS[route.name]}</Text>
        ),
      })}
    >
      <Tab.Screen name="Home" component={HomeNavigator} />
      <Tab.Screen name="Marketplace" component={MarketplaceNavigator} />
      <Tab.Screen name="Score" component={CircleScoreScreen} />
      <Tab.Screen name="Account" component={AccountNavigator} />
    </Tab.Navigator>
  );
}

const styles = StyleSheet.create({
  tabLabel: { fontSize: 10, fontFamily: FONT_SEMIBOLD, marginTop: 2 },
});
