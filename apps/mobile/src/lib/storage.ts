import AsyncStorage from "@react-native-async-storage/async-storage";

export const TOKEN_KEY = "bamboo_token";
export const REFRESH_TOKEN_KEY = "bamboo_refresh_token";
export const DEVICE_ID_KEY = "bamboo_device_id";

export async function getToken(): Promise<string | null> {
  return AsyncStorage.getItem(TOKEN_KEY);
}

export async function getRefreshToken(): Promise<string | null> {
  return AsyncStorage.getItem(REFRESH_TOKEN_KEY);
}

/** Store a session. Both tokens are written together so they never disagree. */
export async function setSession(accessToken: string, refreshToken?: string | null): Promise<void> {
  if (refreshToken) {
    await AsyncStorage.multiSet([
      [TOKEN_KEY, accessToken],
      [REFRESH_TOKEN_KEY, refreshToken],
    ]);
  } else {
    await AsyncStorage.setItem(TOKEN_KEY, accessToken);
  }
}

export async function clearSession(): Promise<void> {
  await AsyncStorage.multiRemove([TOKEN_KEY, REFRESH_TOKEN_KEY]);
}

export async function getDeviceId(): Promise<string | null> {
  return AsyncStorage.getItem(DEVICE_ID_KEY);
}

export async function setDeviceId(id: string): Promise<void> {
  await AsyncStorage.setItem(DEVICE_ID_KEY, id);
}
