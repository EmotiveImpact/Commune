import { View } from "react-native";
import { useRouter } from "expo-router";
import { hasAny, settleLines, settlePeople } from "../../src/lib/derive";
import { moneyList, word } from "../../src/lib/format";
import type { CurrencyCode } from "../../src/lib/types";
import { useApp } from "../../src/state";
import { Body, Pad, TopBar } from "../../src/ui/chrome";
import { NoCommunePage } from "../../src/ui/nocommune";
import { Avatar, Kicker, Panel, Row, State, T } from "../../src/ui/kit";
import { Still } from "../../src/ui/motion";
import { AllSquare } from "../../src/ui/settled";
import { useTheme } from "../../src/ui/theme";

const CURRENCY_WORD: Record<CurrencyCode, string> = { GBP: "Pounds", EUR: "Euros", USD: "Dollars" };

/**
 * Settle by person: everyone you owe or who owes you appears once per
 * currency, with where you stand each way on its own line. The page has no
 * buttons; tapping a person opens every bill between you (app/settle-with),
 * where you pay them everything at once or one bill at a time.
 */
export default function Settle() {
  const { c } = useTheme();
  const router = useRouter();
  const { settle, owe, owed, recorded, snapshots } = useApp();
  const people = new Set(settle.youOwe.map((row) => row.userId)).size;
  const list = settlePeople(settle, recorded);
  const currencies = [...new Set(list.map((person) => person.currency))];

  if (!snapshots.length) return <NoCommunePage tab="Settle" title="Nothing to settle yet" body="Who owes who shows up here." />;
  return <View style={{ flex: 1, backgroundColor: c.canvas }}>
    <TopBar title="Settle" />
    <Body>
      <Pad>
        <Still index={0} style={{ gap: 6, paddingHorizontal: 4 }}>
          <T kind="title" accessibilityRole="header">{hasAny(owe) ? `You owe ${moneyList(owe)} to ${word(people)} ${people === 1 ? "person" : "people"}.` : "You owe nobody."}</T>
          <T kind="body" muted>{hasAny(owed) ? `You’re owed ${moneyList(owed)}.` : "Nobody owes you anything."}</T>
        </Still>

        {currencies.map((currency, panel) => <Still key={currency} index={1 + panel} style={{ gap: 10 }}>
          {/* Each currency is its own list; the heading only appears when there is more than one. */}
          {currencies.length > 1 ? <Kicker>{CURRENCY_WORD[currency]}</Kicker> : null}
          <Panel>{list.filter((person) => person.currency === currency).map((person, index) => <Row key={person.key} first={index === 0}
            accessibilityLabel={`${person.name}. ${settleLines(person).map((line) => line.text).join(". ")}.`}
            onPress={() => router.push(`/settle-with/${person.userId}?currency=${person.currency}` as never)}
            left={<Avatar name={person.name} size={44} />}
            title={<View style={{ gap: 3 }}>
              <T kind="body" lines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>{person.name}</T>
              {settleLines(person).map((line) => <State key={line.text} text={line.text} tone={line.tone} lines={1} />)}
            </View>} />)}</Panel>
        </Still>)}

        {!list.length ? <Panel pad><AllSquare body="Nothing to settle. Commune records what you pay each other, it never moves your money." /></Panel> : null}
        <T kind="note" muted style={{ paddingHorizontal: 4 }}>Commune records what you pay each other. It never moves money.</T>
      </Pad>
    </Body>
  </View>;
}
