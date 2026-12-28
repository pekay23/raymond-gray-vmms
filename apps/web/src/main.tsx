import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { App } from "./workspace";
import { ToastProvider } from "./ui";
import "./styles.css";

// A tab may still reference chunks from the previous deployment.
window.addEventListener("vite:preloadError", () => {
  if (document.getElementById("workspace-update-notice")) return;
  const notice = document.createElement("div");
  notice.id = "workspace-update-notice";
  notice.setAttribute("role", "alert");
  notice.className = "fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-amber-100 p-3 text-sm text-amber-950";
  const message = document.createElement("span");
  message.textContent = "This page was updated. Save any work you can, then reload to continue.";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "rounded bg-amber-950 px-3 py-2 font-semibold text-white";
  button.textContent = "Reload workspace";
  button.addEventListener("click", () => window.location.reload());
  notice.append(message, button);
  document.body.append(notice);
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: true, staleTime: 15_000 },
    mutations: { retry: false, networkMode: "always" },
  },
});
const root = document.getElementById("root");
if (!root) throw new Error("The workspace root is missing.");
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <App />
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
