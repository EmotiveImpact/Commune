import { useRef, useState } from "react";

export const words = (error: unknown) => error instanceof Error && error.message ? error.message : "That didn’t work. Try again.";

/**
 * One command at a time, with what went wrong beside it. `run` answers whether
 * it worked, so a window can stay open when it didn't.
 */
export function useCommand() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const working = useRef(false);
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setProblem("");
    try {
      await work();
      return true;
    } catch (error) {
      setProblem(words(error));
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return { busy, problem, run, setProblem };
}
export type Command = ReturnType<typeof useCommand>;
