import districtCentres from "./districts.json";
import townCentres from "./towns.json";
import type { Box, Place } from "./types";

const turn = (found: Record<string, number[]>): Record<string, Place> => Object.fromEntries(Object.entries(found).map(([name, [lat, lon]]) => [name, [lon, lat]]));
/** Where each town the database can name is. */
export const places = turn(townCentres as unknown as Record<string, number[]>);
/** The middle of each postcode district. */
export const districts = turn(districtCentres as unknown as Record<string, number[]>);
export const around = ([lon, lat]: Place, tall: number): Box => [lon - tall * 1.7, lat - tall, lon + tall * 1.7, lat + tall];
