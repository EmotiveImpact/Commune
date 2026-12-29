// Alerts from Commune need Apple's Push capability on the App ID, which this one
// doesn't have yet. expo-notifications adds the entitlement on its own, and
// Apple then refuses the build, so this takes it out again. Reminders the phone
// sets for itself never need it.
//
// Once Push is on for io.ourcommune.app and Expo holds its key, build with
// EXPO_PUBLIC_PUSH=1 (eas.json, build.testflight.env). The entitlement stays,
// and the app starts offering alerts (src/lib/reminders.ts, ALERTS_BUILT).
const { withEntitlementsPlist } = require("expo/config-plugins");

module.exports = function push(config) {
  return withEntitlementsPlist(config, (mod) => {
    if (process.env.EXPO_PUBLIC_PUSH === "1") mod.modResults["aps-environment"] = "production";
    else delete mod.modResults["aps-environment"];
    return mod;
  });
};
