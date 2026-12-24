import type { Metadata } from "next";
import { PlaygroundView } from "./view";

export const metadata: Metadata = { title: "Playground" };
export default function PlaygroundPage() {
  return <PlaygroundView />;
}
