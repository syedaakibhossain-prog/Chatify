import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import ChatPage from "./pages/chatPage";
import LoginPage from "./pages/loginPage";
import RegisterPage from "./pages/registerPage";
import { AuthStore } from "./stroes/authStroes";

function initTheme() {
  const saved = localStorage.getItem("chatify-theme");
  if (saved === "dark" || saved === "light") {
    document.documentElement.dataset.theme = saved;
  } else {
    const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = prefersDark ? "dark" : "light";
  }
}

function RequireAuth({ children }: { children: React.ReactElement }) {
  const status = AuthStore((s) => s.status);

  if (status === "idle" || status === "loading") {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        Loading…
      </div>
    );
  }
  if (status !== "authenticated") return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  const bootstrap = AuthStore((s) => s.bootstrap);

  useEffect(() => {
    initTheme();
    bootstrap();
  }, [bootstrap]);

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <ChatPage />
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
