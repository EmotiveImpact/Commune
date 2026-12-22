import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";

/**
 * Whether the phone's keyboard is up. While it is, the keyboard already covers
 * the strip under the home bar, so a sheet drops the padding it keeps for it.
 * iPhone says so as the keyboard starts to move; Android once it has.
 */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const shown = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => setUp(true));
    const hidden = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setUp(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  return up;
}
