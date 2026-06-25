import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import AppRouter from "./AppRouter.jsx";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import { ToastProvider } from "./components/ui/Toast.tsx";
import { SettingsProvider } from "./hooks/useSettings";
import TokenPage from "./browser/TokenPage.jsx";
import { installElectronShim } from "./browser/electronShim.js";
import { getToken } from "./api/client.js";
import i18n from "./i18n";
import "./index.css";

installElectronShim();

function Root() {
  const [hasToken, setHasToken] = useState(!!getToken());

  useEffect(() => {
    if (getToken()) setHasToken(true);
  }, []);

  if (!hasToken) {
    return <TokenPage onTokenSet={() => setHasToken(true)} />;
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/*" element={<AppRouter />} />
      </Routes>
    </BrowserRouter>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <I18nextProvider i18n={i18n}>
        <SettingsProvider>
          <ToastProvider>
            <Root />
          </ToastProvider>
        </SettingsProvider>
      </I18nextProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

if (import.meta.hot) {
  import.meta.hot.accept();
}
