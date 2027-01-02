import { useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/** A page opened from a link starts at its top, not as far down as the page before it was scrolled. */
export function usePageTop() {
  const { key } = useLocation();
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    if (navigation === "PUSH" && window.scrollY) window.scrollTo(0, 0);
  }, [key, navigation]);
}
