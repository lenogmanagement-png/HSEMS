import type { ReactNode } from "react";
import logoUrl from "@assets/logo_lenog_1783142058982.jpeg";

export function PublicAttendanceShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-muted/30 flex flex-col items-center px-4 py-8">
      <img src={logoUrl} alt="Lenog" className="h-10 object-contain mb-5" />
      <div className="w-full max-w-sm bg-card border rounded-xl p-5 shadow-sm">
        {children}
      </div>
    </div>
  );
}
