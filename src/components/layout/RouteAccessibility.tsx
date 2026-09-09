import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

/** Preserve mouse focus; keyboard navigation enters the newly selected tool. */
export function RouteAccessibility() {
  const { pathname } = useLocation();
  const keyboard = useRef(false);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const onKey = () => {
      keyboard.current = true;
    };
    const onPointer = () => {
      keyboard.current = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      setAnnouncement(document.title);
      if (keyboard.current) document.getElementById("main-content")?.focus({ preventScroll: true });
    }, 150);
    return () => clearTimeout(timer);
  }, [pathname]);
  return (
    <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {announcement}
    </span>
  );
}
