import React from 'react';

export default function BatchAttendanceLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true">
      <div className="space-y-2">
        <div className="h-4 w-40 rounded bg-secondary/60" />
        <div className="h-8 w-44 rounded bg-secondary" />
        <div className="h-4 w-72 max-w-full rounded bg-secondary/60" />
      </div>
      <div className="flex gap-4 border-b border-border pb-2">
        <div className="h-8 w-36 rounded bg-secondary/60" />
        <div className="h-8 w-28 rounded bg-secondary/60" />
        <div className="h-8 w-24 rounded bg-secondary" />
      </div>
      <div className="h-32 rounded-lg border border-border bg-card" />
      <div className="h-80 rounded-lg border border-border bg-card" />
    </div>
  );
}
