/**
 * Confirming a number by WhatsApp. The person sends Commune one message,
 * written for them, with a one-time code in it. Messages people send a
 * business are free, and WhatsApp says which number each one came from, so a
 * number is proved without typing it, and without paying for a text.
 *
 * The rules a server keeps: a code works once, for ten minutes, and only for
 * the sign-up or sign-in that made it; a number gets five tries an hour; each
 * number has one account and one free week.
 */
import type { WhatsAppPurpose } from "./backend";

export const CODE_MINUTES = 10;
export const TRIES_PER_HOUR = 5;

/** "482913" as "482 913", easier to match by eye. */
export function spacedCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** The message WhatsApp opens with, ready to send. */
export function whatsAppMessage(purpose: WhatsAppPurpose, code: string): string {
  const lead = purpose === "signin" ? "Sign me in to Commune." : "Confirm my number for Commune.";
  return `${lead} Code ${spacedCode(code)}`;
}

/** A wa.me link that opens a chat with Commune's number and the message written in. */
export function whatsAppLink(businessNumber: string, message: string): string {
  return `https://wa.me/${businessNumber.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;
}

/** Whole minutes left before the code runs out, never below zero. */
export function minutesLeft(expiresAt: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60000));
}

/** "+447700900123" as "+44 7700 900123", the way a UK number is written. */
export function shownNumber(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.startsWith("44") && d.length === 12) return `+44 ${d.slice(2, 6)} ${d.slice(6)}`;
  return phone.startsWith("+") ? phone : `+${d}`;
}

/** "2:40 pm", on the phone's own clock. */
export function clockTime(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
