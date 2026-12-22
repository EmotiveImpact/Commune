import * as SecureStore from "expo-secure-store";

/**
 * Where the phone keeps its Commune sign-in between launches: the keychain
 * on iPhone and the keystore on Android, readable only by this app once the
 * phone has been unlocked. Nothing else of an account is kept there.
 */
const KEY = "commune.session.v1";

export const sessionStore = {
  read: (): Promise<string | null> => SecureStore.getItemAsync(KEY),
  async write(value: string | null): Promise<void> {
    if (value === null) await SecureStore.deleteItemAsync(KEY);
    else await SecureStore.setItemAsync(KEY, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  },
};
