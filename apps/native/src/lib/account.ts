import type { User } from "./types";

/**
 * Someone who signs up by WhatsApp or text types an email and confirms it
 * later, from a button in the email (Edem, 22 Dec 2026). Until then the
 * address lives in `pendingEmail`, never in `email`. So nothing that uses
 * `email` can sign in with it, send reminders to it, show it to other people,
 * or stop its real owner using it: people mistype.
 */
export const emailToConfirm = (user: User | null | undefined): string | null => (user && !user.email && user.pendingEmail) || null;

/** The address to show someone as their own, confirmed or not. */
export const ownEmail = (user: User | null | undefined): string => user?.email || user?.pendingEmail || "";

/** Which account something kept on this phone belongs to. */
export const accountKey = (user: User | null | undefined): string | null => (user ? ownEmail(user) || user.id : null);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const looksLikeEmail = (text: string) => EMAIL.test(text.trim());
