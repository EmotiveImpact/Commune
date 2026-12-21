import { useEffect, useState } from "react";
import { Platform } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";

/** What this phone unlocks Commune with, as words for a sentence: "Unlock with Face ID". */
export type UnlockWith = "Face ID" | "Touch ID" | "your fingerprint" | "face unlock" | "your passcode";

/**
 * Face ID, Touch ID or a fingerprint when one is set up; otherwise the phone's
 * passcode on its own. Null when the phone has no lock at all (or on the web),
 * so Commune cannot lock either.
 */
export async function unlockWith(): Promise<UnlockWith | null> {
  if (Platform.OS === "web") return null;
  if ((await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())) {
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    const finger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
    if (Platform.OS === "ios") { if (face) return "Face ID"; if (finger) return "Touch ID"; }
    else { if (finger) return "your fingerprint"; if (face) return "face unlock"; }
  }
  return (await LocalAuthentication.getEnrolledLevelAsync()) >= LocalAuthentication.SecurityLevel.SECRET ? "your passcode" : null;
}

/** unlockWith(), for a screen: "Face ID" until the phone has answered. */
export function useUnlockWith(): UnlockWith | null {
  const [found, setFound] = useState<UnlockWith | null>("Face ID");
  useEffect(() => { let live = true; void unlockWith().then((value) => { if (live) setFound(value); }); return () => { live = false; }; }, []);
  return found;
}

/** Asks once. The passcode is allowed as a fallback, and is the only way on a phone without Face ID or Touch ID. */
export async function unlock(reason = "Unlock Commune"): Promise<boolean> {
  if (Platform.OS === "web") return true;
  const result = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: "Cancel" });
  return result.success;
}
