import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { LandlordPage, PAGES, type Page } from "../../src/landlord/pages";

/** One of the pages behind the landlord's More tab. */
export default function LandlordMorePage() {
  const { what } = useLocalSearchParams<{ what: string }>();
  if (!Object.hasOwn(PAGES, what)) return <Redirect href="/landlord" />;
  return <><Stack.Screen options={{ title: PAGES[what as Page] }} /><LandlordPage page={what as Page} /></>;
}
