import { useCallback } from "react";
import { useRouter } from "expo-router";
import { useApp } from "../state";
import { useOpening } from "./store";

/**
 * Deleting the account ends where a new person starts: the opening flow from
 * its first page. If it fails, nothing moves and the reason is thrown.
 */
export function useDeleteAccount(): () => Promise<void> {
  const { deleteAccount, user } = useApp();
  const opening = useOpening();
  const router = useRouter();
  return useCallback(async () => {
    await deleteAccount();
    opening.save({ done: false, signedOut: false, storyId: null, communeId: null, trialStart: null, plan: null, storyCardClosed: false, bills: [],
      // Someone else on this phone may still be waiting to hear about theirs.
      asked: opening.asked && opening.asked.account !== user?.id ? opening.asked : null });
    router.replace("/opening");
  }, [deleteAccount, opening, router, user]);
}
