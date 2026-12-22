/** A browser keeps the sign-in cookie itself, so the web build stores nothing. */
export const sessionStore = {
  read: async (): Promise<string | null> => null,
  write: async (_value: string | null): Promise<void> => undefined,
};
