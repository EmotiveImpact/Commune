import type React from "react";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { Keyboard, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { Text, TextInput } from "./text";
import Animated, { FadeIn, FadeInUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, type Href } from "expo-router";
import { FileText, Receipt, Search as Glass, SquareCheck, UsersRound, X } from "lucide-react-native";
import { search, type SearchHit } from "../lib/search";
import { firstName, money } from "../lib/format";
import { Avatar } from "./kit";
import { useApp } from "../state";
import { useCalm } from "./motion";
import { BAR_HEIGHT, useTheme } from "./theme";

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
const HIT_ICON: Record<SearchHit["kind"], Icon> = { expense: Receipt, chore: SquareCheck, note: FileText, person: UsersRound };
const KIND_HEADING: Record<SearchHit["kind"], string> = { expense: "Bills", chore: "Chores and events", note: "Notes", person: "People" };

/** Where a result opens: the bill itself, or its list with that item first and marked. */
export function hitHref(hit: SearchHit): Href {
  if (hit.kind === "expense") return `/expense/${hit.id}`;
  const path = hit.kind === "chore" ? "/tasks" : hit.kind === "note" ? "/notes" : "/members";
  return { pathname: path, params: { focus: hit.id } };
}

/**
 * Search, opened from the glass in the top bar. The bar turns into the search
 * field with Cancel beside it, and results fill the screen below it, grouped
 * by kind. Cancel, opening a result, or tapping the empty screen before
 * typing anything closes it and clears what was typed.
 */
export function SearchScreen({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { c } = useTheme();
  const calm = useCalm();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { snapshots, current, setCurrent, user } = useApp();
  const [query, setQuery] = useState("");
  const input = useRef<React.ElementRef<typeof TextInput>>(null);
  const hits = useMemo(() => search(snapshots, query, user?.id), [snapshots, query, user?.id]);
  const typed = query.trim();
  // What the empty page offers: everyone you share with, and the five newest bills.
  const others = useMemo(() => [...new Set(snapshots.flatMap((snapshot) => snapshot.members
    .filter((member) => member.active !== false && member.userId !== user?.id).map((member) => member.name)))].slice(0, 12), [snapshots, user?.id]);
  const recent = useMemo(() => snapshots.flatMap((snapshot) => snapshot.expenses.filter((expense) => !expense.voidedAt).map((expense) => ({
    kind: "expense" as const, id: expense.id, communeId: snapshot.commune.id, title: expense.title, at: expense.createdAt ?? "",
    meta: `${money(expense.amountMinor, snapshot.commune.currency)} · ${snapshot.commune.name}`,
  }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5), [snapshots]);

  useEffect(() => { if (!visible) setQuery(""); }, [visible]);

  const close = () => { Keyboard.dismiss(); setQuery(""); onClose(); };
  const open = (hit: SearchHit) => {
    if (hit.communeId !== current?.commune.id) setCurrent(hit.communeId);
    close();
    router.push(hitHref(hit));
  };

  let lastKind: SearchHit["kind"] | null = null;
  return <Modal visible={visible} transparent animationType="none" onRequestClose={close} statusBarTranslucent onShow={() => input.current?.focus()}>
    <Animated.View entering={calm ? undefined : FadeIn.duration(160)} style={{ flex: 1, backgroundColor: c.canvas }}>
      <View style={{ backgroundColor: c.frame, paddingTop: insets.top }}>
        <View style={{ height: BAR_HEIGHT, flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 8, gap: 4 }}>
          <Animated.View entering={calm ? undefined : FadeIn.duration(180)} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, height: 38, paddingLeft: 12, paddingRight: 6, borderRadius: 19, backgroundColor: c.canvas }}>
            <Glass size={18} color={c.ink2} strokeWidth={1.8} />
            <TextInput ref={input} value={query} onChangeText={setQuery} autoFocus placeholder="Search Commune" placeholderTextColor={c.ink2}
              accessibilityLabel="Search bills, chores, notes and people" returnKeyType="search" autoCorrect={false} autoCapitalize="none"
              selectionColor={c.action} cursorColor={c.action} keyboardAppearance="light" underlineColorAndroid="transparent"
              style={[{ flex: 1, minWidth: 0, height: 38, color: c.ink, fontSize: 16, fontWeight: "500", paddingVertical: 0 }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]} />
            {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => { setQuery(""); input.current?.focus(); }} hitSlop={8}
              style={{ width: 30, height: 30, alignItems: "center", justifyContent: "center" }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: c.ink2, alignItems: "center", justifyContent: "center" }}>
                <X size={13} color={c.canvas} strokeWidth={2.6} />
              </View>
            </Pressable> : null}
          </Animated.View>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel search" onPress={close} hitSlop={6}
            style={({ pressed }) => ({ height: 46, paddingHorizontal: 10, justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
            <Text style={{ color: c.onFrame, fontSize: 16 }}>Cancel</Text>
          </Pressable>
        </View>
      </View>
      {!typed ? <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: insets.bottom + 24 }}>
        <Text style={{ color: c.ink2, fontSize: 15, padding: 12 }}>Find bills, chores, notes and people. Try a name, an amount or who paid.</Text>
        {/* Before anything is typed: the people you share with and the latest bills, one tap away. */}
        {others.length ? <>
          <Text accessibilityRole="header" style={{ color: c.ink2, fontSize: 13, fontWeight: "600", paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8 }}>People</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 12, gap: 16 }}>
            {others.map((name) => <Pressable key={name} accessibilityRole="button" accessibilityLabel={`Search for ${name}`} onPress={() => setQuery(firstName(name))}
              style={({ pressed }) => ({ alignItems: "center", gap: 6, width: 60, opacity: pressed ? 0.6 : 1 })}>
              <Avatar name={name} size={52} />
              <Text numberOfLines={1} style={{ color: c.ink, fontSize: 12.5, fontWeight: "500" }}>{firstName(name)}</Text>
            </Pressable>)}
          </ScrollView>
        </> : null}
        {recent.length ? <>
          <Text accessibilityRole="header" style={{ color: c.ink2, fontSize: 13, fontWeight: "600", paddingHorizontal: 12, paddingTop: 22, paddingBottom: 4 }}>Latest bills</Text>
          {recent.map((hit) => <Pressable key={`${hit.communeId}-${hit.id}`} accessibilityRole="button" accessibilityLabel={`${hit.title}. ${hit.meta}`} onPress={() => open(hit)}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 58, paddingHorizontal: 12, borderRadius: 12, backgroundColor: pressed ? c.press : "transparent" })}>
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
              <Receipt size={18} color={c.ink} strokeWidth={1.7} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: c.ink, fontSize: 16, fontWeight: "500" }}>{hit.title}</Text>
              <Text numberOfLines={1} style={{ color: c.ink2, fontSize: 13.5, marginTop: 1 }}>{hit.meta}</Text>
            </View>
          </Pressable>)}
        </> : null}
      </ScrollView> : <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: insets.bottom + 24 }}>
        {typed.length < 2
          ? <Text style={{ color: c.ink2, fontSize: 15, padding: 12 }}>Find bills, chores, notes and people. Try a name, an amount or who paid.</Text>
          : hits.length === 0
            ? <Text style={{ color: c.ink2, fontSize: 15, padding: 12 }}>Nothing matches “{typed}”.</Text>
            : hits.map((hit, index) => {
              const heading = hit.kind !== lastKind ? KIND_HEADING[hit.kind] : null;
              lastKind = hit.kind;
              const I = HIT_ICON[hit.kind];
              return <Animated.View key={`${hit.kind}-${hit.communeId}-${hit.id}`} entering={calm ? undefined : FadeInUp.delay(Math.min(index, 8) * 25).duration(220)}>
                {heading ? <Text accessibilityRole="header" style={{ color: c.ink2, fontSize: 13, fontWeight: "600", paddingHorizontal: 12, paddingTop: index ? 18 : 6, paddingBottom: 4 }}>{heading}</Text> : null}
                <Pressable accessibilityRole="button" accessibilityLabel={`${hit.title}. ${hit.meta}`} onPress={() => open(hit)}
                  style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 58, paddingHorizontal: 12, borderRadius: 12, backgroundColor: pressed ? c.press : "transparent" })}>
                  {hit.kind === "person" ? <Avatar name={hit.title} size={36} /> : <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.recessed, alignItems: "center", justifyContent: "center" }}>
                    <I size={18} color={c.ink} strokeWidth={1.7} />
                  </View>}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: c.ink, fontSize: 16, fontWeight: "500" }}>{hit.title}</Text>
                    <Text numberOfLines={1} style={{ color: c.ink2, fontSize: 13.5, marginTop: 1 }}>{hit.meta}</Text>
                  </View>
                </Pressable>
              </Animated.View>;
            })}
      </ScrollView>}
    </Animated.View>
  </Modal>;
}
