import type { Metadata } from "next";
import { ApiOverviewView } from "./view";

export const metadata: Metadata = { title: "API overview" };
export default function ApiOverviewPage() {
  return <ApiOverviewView />;
}
