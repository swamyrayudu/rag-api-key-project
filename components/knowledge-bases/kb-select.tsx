"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { KnowledgeBase } from "@/lib/types";

export function KbSelect({ options, value, onChange }: {
  options: KnowledgeBase[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  return (
    <Select
      items={options.map((kb) => ({ value: kb.id, label: kb.name }))}
      value={value}
      onValueChange={(id) => id && onChange(id)}
    >
      <SelectTrigger aria-label="Knowledge base" className="w-full sm:w-64">
        <SelectValue placeholder="Choose a knowledge base" />
      </SelectTrigger>
      <SelectContent>
        {options.map((kb) => (
          <SelectItem key={kb.id} value={kb.id}>
            {kb.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
