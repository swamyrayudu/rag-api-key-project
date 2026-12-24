"use client";

import { CopyButton } from "@/components/developer/copy-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Shows a full key, after creating it or when the browser does not allow copying directly. */
export function NewKeyDialog({ apiKey, onClose }: { apiKey: string | null; onClose: () => void }) {
  return (
    <Dialog open={apiKey !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Your API key</DialogTitle>
          <DialogDescription>Keep it secret, like a password. You can copy it again later on this page.</DialogDescription>
        </DialogHeader>
        {apiKey && (
          <div className="space-y-3">
            <code className="block rounded-md border bg-muted p-3 font-mono text-sm break-all select-all">{apiKey}</code>
            <CopyButton text={apiKey} label="Copy key" />
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
