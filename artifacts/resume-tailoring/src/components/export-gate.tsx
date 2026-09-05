import { useEffect, useState } from 'react';
import type { AtsReport, GenerationType } from '@workspace/api-zod';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { type ExportFormat, exportLabel } from '@/lib/export';

function formatLabel(format: ExportFormat): string {
  return format === 'docx' ? 'DOCX' : format.toUpperCase();
}

export function ExportGateDialog({
  open,
  type,
  format,
  report,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  type: GenerationType;
  format: ExportFormat;
  report: AtsReport;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    if (open) setAcknowledged(false);
  }, [format, open, type]);

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onCancel();
      }}
    >
      <AlertDialogContent data-testid={`export-gate-${type}`}>
        <AlertDialogHeader>
          <AlertDialogTitle>Review critical ATS gaps before exporting</AlertDialogTitle>
          <AlertDialogDescription>
            {exportLabel(type)} has required role signals that are not present.
            You can still export the {formatLabel(format)} file as an intentional
            override.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="max-h-52 overflow-y-auto rounded-lg border border-accent/30 bg-accent/10 p-3">
          <p className="text-xs font-bold text-foreground">
            Missing critical keywords
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {report.missingCritical.map((gap) => (
              <li key={gap} className="break-words">{gap}</li>
            ))}
          </ul>
        </div>
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-5">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
            disabled={busy}
            data-testid="checkbox-export-override"
            className="mt-1 h-4 w-4 accent-primary"
          />
          <span>
            I understand these gaps and want to export this version anyway.
          </span>
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={busy}
            onClick={onCancel}
            data-testid="button-cancel-export"
          >
            Keep editing
          </AlertDialogCancel>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!acknowledged || busy}
            data-testid="button-confirm-export-override"
            className="inline-flex min-h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
          >
            {busy ? 'Preparing…' : `Export ${formatLabel(format)}`}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}