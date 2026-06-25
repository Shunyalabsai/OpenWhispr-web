import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { setToken, checkHealth } from "../api/client.js";

export default function TokenPage({ onTokenSet }) {
  const { t } = useTranslation();
  const [inputToken, setInputToken] = useState("");
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setTesting(true);
    setToken(inputToken.trim());
    try {
      const health = await checkHealth();
      if (health.status === "ok") {
        onTokenSet();
      } else {
        setError(t("auth.tokenInvalid") || "Token accepted but server returned unexpected status");
      }
    } catch (err) {
      setToken("");
      setError(err.message || t("auth.connectionFailed") || "Could not connect to server");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <svg
            viewBox="0 0 1024 1024"
            className="w-16 h-16 mx-auto mb-4 drop-shadow-[0_2px_8px_rgba(37,99,235,0.18)]"
          >
            <rect width="1024" height="1024" rx="241" fill="#2056DF" />
            <circle cx="512" cy="512" r="314" fill="#2056DF" stroke="white" strokeWidth="74" />
            <path d="M512 383V641" stroke="white" strokeWidth="74" strokeLinecap="round" />
            <path d="M627 457V568" stroke="white" strokeWidth="74" strokeLinecap="round" />
            <path d="M397 457V568" stroke="white" strokeWidth="74" strokeLinecap="round" />
          </svg>
          <h1 className="text-2xl font-bold text-foreground">OpenWhispr</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t("auth.enterToken") || "Enter your API token to connect"}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <input
              type="text"
              value={inputToken}
              onChange={(e) => setInputToken(e.target.value)}
              placeholder={t("auth.tokenPlaceholder") || "Paste your token here"}
              className="w-full px-4 py-2.5 rounded-lg border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm font-mono"
              autoFocus
              spellCheck={false}
            />
          </div>
          {error && (
            <p className="text-xs text-destructive text-center">{error}</p>
          )}
          <button
            type="submit"
            disabled={!inputToken.trim() || testing}
            className="w-full px-4 py-2.5 rounded-lg bg-primary text-primary-foreground font-medium text-sm hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {testing
              ? (t("common.connecting") || "Connecting...")
              : (t("auth.connect") || "Connect")}
          </button>
        </form>

        <p className="text-xs text-muted-foreground text-center mt-6">
          {t("auth.tokenHint") || "Your token is shown when the server starts"}
        </p>
      </div>
    </div>
  );
}
