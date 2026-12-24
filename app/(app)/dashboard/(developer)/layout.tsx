import type { ReactNode } from "react";
import { Banners } from "@/components/developer/banners";

export default function DeveloperLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Banners />
      {children}
    </>
  );
}
