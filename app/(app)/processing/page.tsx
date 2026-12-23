import type { Metadata } from "next";
import { ProcessingView } from "./view";

export const metadata: Metadata = { title: "Processing" };
export default function ProcessingPage() {
  return <ProcessingView />;
}
