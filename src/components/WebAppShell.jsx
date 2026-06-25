import React from "react";
import { disconnect } from "../api/client.js";

export default function WebAppShell({ children }) {
  return (
    <div className="min-h-screen bg-background">
      {/* Top bar with disconnect */}
      <div className="fixed top-0 right-0 z-50 p-2 flex items-center gap-2">
        <button
          onClick={disconnect}
          className="text-[11px] px-2 py-1 rounded bg-muted hover:bg-muted/80 text-muted-foreground transition-colors"
          title="Disconnect and return to token page"
        >
          Disconnect
        </button>
      </div>
      {children}
    </div>
  );
}
