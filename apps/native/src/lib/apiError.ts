export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

/** Sends one of the local API's routes somewhere that answers it: that API itself, or hosted Neon (neon.ts). */
export type Call = <T>(path: string, init?: RequestInit) => Promise<T>;
