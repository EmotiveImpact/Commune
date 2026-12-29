import { useEffect, type ComponentType } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { useApp } from "../state";
import { Avatar } from "./kit";
import { PressScale, haptic, springs, useCalm } from "./motion";
import { Text } from "./text";
import { useTheme } from "./theme";

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
/** With no icon, a tab shows your own face. `waiting` puts a dot on it. */
export type Tab = { name: string; label: string; Icon?: Icon; waiting?: number };

/**
 * The tabs on the dark frame. The chosen one has no pill: it comes alive
 * instead, springing up from a little smaller, while the others rest at 55% opacity.
 */
export function TabBar({ tabs, state, navigation }: BottomTabBarProps & { tabs: Tab[] }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: c.frame, paddingTop: 8, paddingHorizontal: 6, paddingBottom: Math.max(insets.bottom - 4, 10) }}>
    {tabs.map((tab) => {
      const index = state.routes.findIndex((route) => route.name === tab.name);
      return <TabButton key={tab.name} tab={tab} on={state.index === index}
      onPress={() => {
        const on = state.index === index;
        const event = navigation.emit({ type: "tabPress", target: state.routes[index].key, canPreventDefault: true });
        if (!on && !event.defaultPrevented) { haptic.select(); navigation.navigate(state.routes[index].name); }
      }} />;
    })}
  </View>;
}

function TabButton({ tab, on, onPress }: { tab: Tab; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const calm = useCalm();
  const { user } = useApp();
  const life = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    life.value = calm ? withTiming(on ? 1 : 0, { duration: 180 }) : withSpring(on ? 1 : 0, springs.snappy);
  }, [on, calm, life]);
  const body = useAnimatedStyle(() => ({ opacity: 0.55 + 0.45 * life.value }));
  const color = c.onFrame;
  return <PressScale accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={tab.waiting ? `${tab.label}, ${tab.waiting} waiting` : tab.label} onPress={onPress}
    style={{ flex: 1, alignItems: "center" }}>
    <Animated.View style={[{ alignItems: "center", gap: 4 }, body]}>
      <View style={{ height: 30, alignItems: "center", justifyContent: "center" }}>
        {tab.Icon ? <tab.Icon size={22} color={color} strokeWidth={on ? 2.1 : 1.7} />
          : <Avatar name={user?.name ?? "You"} size={28} ring={on ? c.onFrame : undefined} />}
        {tab.waiting ? <View style={{ position: "absolute", top: 1, right: -5, width: 9, height: 9, borderRadius: 5, backgroundColor: c.dot, borderWidth: 2, borderColor: c.frame }} /> : null}
      </View>
      <Text style={{ fontSize: 11, fontWeight: on ? "600" : "500", color }}>{tab.label}</Text>
    </Animated.View>
  </PressScale>;
}
