import { useMedia } from "./useMedia";

/** Room for the desktop layout (styles/desktop.css): the sidebar, and a page wide enough for cards side by side. */
export const WIDE = "(min-width: 1001px)";
export const useWide = () => useMedia(WIDE);
