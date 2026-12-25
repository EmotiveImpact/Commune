import conga from "./conga.jpg";
import cat from "./cat.jpg";
import frog from "./frog.jpg";
import penguin from "./penguin.jpg";
import rabbit from "./rabbit.jpg";

// Source references are PR numbers in EmotiveImpact/indigo. Images from the
// owner's V5 snapshot. Only Conga shows a prototype still (#80). The other
// images are cast portraits (#67), not screenshots of the individual games.
type Entry = {
  id: string; title: string; kind: string; summary: string; image: string;
  art: "Conga! prototype still" | "Indigo cast portrait"; source: number;
};
export const catalogue = [
  { id: "conga", title: "Conga!", kind: "Party game", image: conga, art: "Conga! prototype still", source: 75,
    summary: "Six lines weave through the square. The longest line on the last beat wins." },
  { id: "shove", title: "Shove Off", kind: "Party game", image: cat, art: "Indigo cast portrait", source: 70,
    summary: "Four shifting stages. The last one dry takes the crown. First to three crowns wins." },
  { id: "pop", title: "Off You Pop", kind: "Platform fighter", image: penguin, art: "Indigo cast portrait", source: 72,
    summary: "Each knock shakes up your bottle. The fizzier you get, the further you fly." },
  { id: "bundle", title: "Bundle!", kind: "Squad battle", image: frog, art: "Indigo cast portrait", source: 71,
    summary: "Six gangs share a shrinking beach. Collect sticks of rock and pop balloons to win over rivals." },
  { id: "park", title: "Go On Then", kind: "Scene study", image: rabbit, art: "Indigo cast portrait", source: 76,
    summary: "A night in the park with the Indigo cast. An early look at the bandstand, trees and lighting." },
] as const satisfies readonly Entry[];
export type Game = typeof catalogue[number];
