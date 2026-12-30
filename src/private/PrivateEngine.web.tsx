import { useEffect } from "react";
import type { PrivateEngineBridge } from "./bridge";
import { startDesktopEngine } from "./desktop-engine";

const html: string = require("../../.expo/private-engine/html");

export function PrivateEngine({
  attach,
}: {
  attach: (value: PrivateEngineBridge | null) => void;
}) {
  useEffect(() => startDesktopEngine(html, attach), [attach]);
  return null;
}
