"use client";

import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Lanjutkan",
  cancelLabel = "Batal",
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleClose() {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const action = dialog.returnValue;
    dialog.returnValue = "";
    if (action === "confirm") {
      onConfirm();
    } else {
      onCancel();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleClose}
      className="m-auto w-full max-w-md rounded-2xl border border-[#dde3e7] bg-white p-7 text-[#082a1c] shadow-[-24px_12px_60px_rgba(8,42,28,0.22)]"
    >
      <h2
        id={titleId}
        className="text-xl font-medium tracking-[-0.03em] text-[#082a1c]"
      >
        {title}
      </h2>
      <p className="mt-2.5 text-sm leading-relaxed text-[#64707a]">
        {description}
      </p>
      <form method="dialog" className="mt-7 flex justify-end gap-3">
        <Button type="submit" value="cancel" variant="outline" autoFocus>
          {cancelLabel}
        </Button>
        <Button
          type="submit"
          value="confirm"
          variant={destructive ? "destructive" : "primary"}
        >
          {confirmLabel}
        </Button>
      </form>
    </dialog>
  );
}
