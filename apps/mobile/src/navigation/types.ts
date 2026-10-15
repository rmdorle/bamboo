import { NavigatorScreenParams } from "@react-navigation/native";

export type HomeStackParamList = {
  Dashboard: undefined;
  CreateGroup: undefined;
  GroupDetail: { groupId: string };
  Send: undefined;
};

export type GroupsStackParamList = {
  GroupList: undefined;
  GroupDetail: { groupId: string };
  CreateGroup: undefined;
};

export type AccountStackParamList = {
  AccountMain: undefined;
  Groups: NavigatorScreenParams<GroupsStackParamList>;
  Payments: undefined;
};

export type MarketplaceStackParamList = {
  MarketplaceList: undefined;
  MarketplaceDetail: { listingId: string };
};

export type AppTabParamList = {
  Home: undefined;
  Marketplace: NavigatorScreenParams<MarketplaceStackParamList>;
  Score: undefined;
  Account: NavigatorScreenParams<AccountStackParamList>;
};

export type RootStackParamList = {
  Login: undefined;
  LinkMobileMoney: undefined;
  App: NavigatorScreenParams<AppTabParamList>;
};
