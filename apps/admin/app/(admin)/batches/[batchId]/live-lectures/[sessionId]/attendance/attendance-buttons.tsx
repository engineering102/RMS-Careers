'use client';

import { useRef, useState } from 'react';
import { Download, RefreshCw, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { exportAttendanceCsvAction, importAttendanceCsvAction, refetchClassAttendanceAction } from './actions';

export function RefetchClassButton({ batchId, sessionId, occurrenceId, label = 'Fetch from Zoom' }: { batchId: string; sessionId: string; occurrenceId: string; label?: string }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        const res = await refetchClassAttendanceAction(batchId, sessionId, occurrenceId);
        setPending(false);
        if (res.success) toast.success(res.message ?? 'Done.');
        else toast.error(res.error);
      }}
    >
      <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${pending ? 'animate-spin' : ''}`} aria-hidden="true" />
      {pending ? 'Fetching…' : label}
    </Button>
  );
}

export function ExportAttendanceButton({ batchId, sessionId, disabled }: { batchId: string; sessionId: string; disabled?: boolean }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled || pending}
      onClick={async () => {
        setPending(true);
        try {
          const res = await exportAttendanceCsvAction(batchId, sessionId);
          if (!res.success || !res.data) {
            toast.error(res.success ? 'Nothing to export.' : res.error);
            return;
          }
          const url = URL.createObjectURL(new Blob([res.data.csvContent], { type: 'text/csv;charset=utf-8;' }));
          const link = document.createElement('a');
          link.href = url;
          link.setAttribute('download', res.data.filename);
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
          toast.success(`Exported ${res.data.rowCount} ${res.data.rowCount === 1 ? 'row' : 'rows'}.`);
        } finally {
          setPending(false);
        }
      }}
    >
      <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
      {pending ? 'Exporting…' : 'Export CSV'}
    </Button>
  );
}

/** Fallback when the automatic fetch fails: pick Zoom's participant CSV for this class and import it. */
export function ImportClassCsvButton({ batchId, sessionId, occurrenceId }: { batchId: string; sessionId: string; occurrenceId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          if (file.size > 2_000_000) {
            toast.error('The file is too large.');
            return;
          }
          setPending(true);
          try {
            const res = await importAttendanceCsvAction(batchId, sessionId, occurrenceId, await file.text());
            if (res.success) toast.success(res.message ?? 'Imported.');
            else toast.error(res.error);
          } catch {
            toast.error('Importing the file failed.');
          } finally {
            setPending(false);
          }
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        title="Import Zoom's participant CSV for this class (Reports → Usage → Participants → Export). Times are read as IST."
        onClick={() => input.current?.click()}
      >
        <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {pending ? 'Importing…' : 'Import CSV'}
      </Button>
    </>
  );
}
