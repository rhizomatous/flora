/* oxlint-disable import/max-dependencies -- App composes workspace navigation alongside its routed views. */
import { StrictMode, useEffect, useEffectEvent, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";

import {
  ScrollArea,
  Alert,
  Button,
  Progress,
  Toaster,
  SidebarProvider,
  SidebarInset,
  Wordmark,
} from "@flora/florets";

import { Account } from "./account";
import { statusSchema, authenticatedSchema, type Status } from "./auth-schemas";
import { Automations } from "./automations";
import { FolderProvider } from "./chat-folders";
import { Chats } from "./chats";
import { ConnectionsPage } from "./connections";
import { Installation } from "./installation";
import { MCPs } from "./mcps";
import { ModelsPage } from "./models-page";
import { useNotifications } from "./notifications";
import { Onboarding } from "./onboarding";
import { onboardingSchema, type OnboardingState } from "./onboarding-state";
import { PageCanvas, PageFrame } from "./page-frame";
import { ProjectProvider } from "./project-provider";
import { Projects } from "./projects";
import { PullRequests } from "./pull-requests-page";
import { errorMessage, request } from "./request";
import { settingsSchema, type Settings } from "./settings-schemas";
import { redeemSetupLink } from "./setup-link";
import { ShortcutProvider } from "./shortcut-controls";
import { UsagePage } from "./usage-page";

import "./styles.css";

import { WelcomeLayout } from "./welcome-layout";
import { WorkspaceNavigation } from "./workspace-navigation";

async function openSetupLink() {
  try {
    await redeemSetupLink();
    return "";
  } catch (error) {
    return errorMessage(error, "Could not open setup. Obtain a new setup link from the host.");
  }
}
let setupExchange = openSetupLink();

const currentPath = () => window.location.hash.slice(1) || "chats/new";

function App() {
  const [status, setStatus] = useState<Status>();
  const [onboarding, setOnboarding] = useState<OnboardingState>();
  const [settings, setSettings] = useState<Settings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const loggingOut = useRef(false);
  const latestLoad = useRef(0);
  const [path, setPath] = useState(currentPath);
  const ready =
    status?.authenticated === true && !status.recoveryAuthorized && settings !== undefined;

  // Re-reads the session so an expired one shows the login screen. A failure here keeps the
  // current view; the action that prompted the check has already reported its own error.
  async function recheckSession() {
    try {
      const next = await request(statusSchema, "auth/status");
      setStatus(next);
      return next;
    } catch {
      // Keep the last known status.
      return null;
    }
  }
  function onExpired() {
    void recheckSession();
  }

  const notifications = useNotifications(ready, settings?.preferences.sound === true, onExpired);

  async function load(exchange?: Promise<string>) {
    // Opening a setup or recovery link can replace a sign-in that is still loading.
    const id = ++latestLoad.current;
    try {
      const setupError = await exchange;
      if (id !== latestLoad.current) return;
      if (setupError !== undefined && setupError !== "") setError(setupError);
      const next = await request(statusSchema, "auth/status");
      if (id !== latestLoad.current) return;
      if (next.authenticated && !next.recoveryAuthorized) {
        const [savedSettings, progress] = await Promise.all([
          request(settingsSchema, "settings"),
          request(onboardingSchema, "onboarding"),
        ]);
        if (id !== latestLoad.current) return;
        setSettings(savedSettings);
        setOnboarding(progress);
        if (progress.started && !progress.completed && !currentPath().startsWith("onboarding/")) {
          window.location.hash = `onboarding/${progress.step}`;
        }
      } else {
        setSettings(undefined);
        setOnboarding(undefined);
      }
      // Keep the busy account form mounted until the destination can render.
      setStatus(next);
    } catch (e) {
      if (id !== latestLoad.current) return;
      // Retry loading the workspace without asking for credentials again.
      setStatus(undefined);
      setError(errorMessage(e, "Could not load Flora."));
    }
  }
  const loadOnMount = useEffectEvent(() => load(setupExchange));
  useEffect(() => {
    const changed = () => {
      if (
        window.location.hash.startsWith("#setup/") ||
        window.location.hash.startsWith("#recover/")
      ) {
        setupExchange = openSetupLink();
        void loadOnMount();
      }
      setPath(currentPath());
      setError("");
    };
    window.addEventListener("hashchange", changed);
    return () => {
      window.removeEventListener("hashchange", changed);
    };
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- load sets state only after awaiting the request.
    void loadOnMount();
  }, []);

  // Runs a user action with the busy flag set. On failure it shows the error and rechecks the
  // session, so an expired one shows login. Unsaved settings are cleared on unmount.
  async function run(task: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(errorMessage(e, fallback));
      await recheckSession();
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    if (loggingOut.current) return;
    loggingOut.current = true;
    setBusy(true);
    const id = toast.loading("Logging out…", { id: "logout" });
    try {
      const result = await request(authenticatedSchema, "auth/logout", { method: "POST" });
      toast.dismiss(id);
      setStatus((current) => current && { ...current, authenticated: result.authenticated });
      setSettings(undefined);
      setOnboarding(undefined);
    } catch {
      const session = await recheckSession();
      if (session?.authenticated === false) {
        toast.dismiss(id);
      } else {
        toast.error("Couldn’t log out", {
          id,
          duration: Infinity,
          closeButton: true,
          action: {
            label: "Retry",
            onClick: (event) => {
              event.preventDefault();
              void logout();
            },
          },
        });
      }
    } finally {
      loggingOut.current = false;
      setBusy(false);
    }
  }

  async function saveOnboarding(next: OnboardingState) {
    const progress = await request(onboardingSchema, "onboarding", { method: "PUT", body: next });
    setOnboarding(progress);
  }

  if (
    ready &&
    onboarding &&
    (path.startsWith("onboarding") || (onboarding.started && !onboarding.completed))
  ) {
    return (
      <Onboarding
        actionError={error}
        path={path}
        state={onboarding}
        settings={settings}
        onSaved={setSettings}
        onState={saveOnboarding}
        onExpired={onExpired}
        onLogout={() => {
          void logout();
        }}
        busy={busy}
        run={run}
      />
    );
  }
  const errorAlert = error && (
    <Alert variant="destructive" role="alert" className="mb-6">
      {error}
    </Alert>
  );
  if (status && (!status.authenticated || status.recoveryAuthorized)) {
    return (
      <WelcomeLayout>
        {errorAlert}
        <Account
          key={`${String(status.setupRequired)}-${String(status.setupAuthorized)}-${String(status.recoveryAuthorized)}`}
          status={status}
          busy={busy}
          run={run}
          onLogin={load}
        />
      </WelcomeLayout>
    );
  }
  if (!ready) {
    return (
      <main
        id="main-content"
        className="startup relative isolate grid min-h-svh place-items-center bg-surface-shell p-6"
      >
        {error ? (
          <div className="w-full max-w-sm">
            {errorAlert}
            <Button
              onClick={() => {
                setError("");
                void load();
              }}
            >
              Retry loading Flora
            </Button>
          </div>
        ) : (
          <div className="grid gap-4">
            <Wordmark
              aria-hidden="true"
              className="text-[1.375rem]/7 tracking-[-0.035em] [&_img]:size-7"
            />
            <Progress className="startup-progress" value={null} aria-label="Loading Flora" />
          </div>
        )}
      </main>
    );
  }

  const Layout = SidebarProvider;
  const newChat = path.startsWith("chats/new");
  const conversation = path.startsWith("chats/") && !newChat;
  const pullsPage = path === "pulls";
  const chatsPage = path.split("?")[0] === "chats";
  const mcpPage = path.startsWith("mcps");
  const automationsPage = path === "automations";
  const connectionsPage = path === "connections" || path === "connections/github";
  const modelsPage = path === "models";
  const settingsPage = path === "settings" || path.startsWith("settings/");
  const usagePage = path === "usage";
  const automationEditor = path.startsWith("automations/");
  const managesScrolling =
    path === "projects" ||
    path === "projects/new" ||
    mcpPage ||
    pullsPage ||
    chatsPage ||
    automationsPage ||
    conversation;
  let contentLayout = "mx-auto w-full max-w-3xl px-4 py-5 sm:px-6 sm:py-7";
  if (modelsPage || connectionsPage) contentLayout = "";
  else if (automationEditor) contentLayout = "px-4 py-4 sm:px-8";
  else if (newChat) contentLayout = "mx-auto w-full max-w-6xl p-4 sm:p-8";
  else if (usagePage) contentLayout = "mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 sm:py-7";
  const ContentSurface = conversation ? "div" : PageCanvas;

  const layout = (
    <Layout keyboardShortcut={false} className="min-h-svh">
      <WorkspaceNavigation
        path={path}
        chats={notifications.chats}
        feedError={notifications.error}
        onExpired={onExpired}
        busy={busy}
        onLogout={() => {
          void logout();
        }}
      />
      <SidebarInset
        id="main-content"
        tabIndex={-1}
        surface="shell"
        className="h-dvh min-h-0 min-w-0 overflow-hidden md:h-[calc(100dvh-1rem)]"
      >
        <PageFrame topbar={!newChat && !conversation}>
          <ContentSurface className="flex min-h-0 min-w-0 flex-1 flex-col">
            <PageBody layout={managesScrolling ? undefined : contentLayout}>
              {errorAlert}
              {mcpPage && <MCPs path={path} onExpired={onExpired} />}
              {connectionsPage && (
                <ConnectionsPage path={path} onSaved={setSettings} onExpired={onExpired} />
              )}
              {modelsPage && (
                <ModelsPage settings={settings} onSaved={setSettings} onExpired={onExpired} />
              )}
              {settingsPage && (
                <Installation
                  key={path}
                  path={path}
                  settings={settings}
                  audio={notifications.audio}
                  systemNotifications={notifications.system}
                  busy={busy}
                  run={run}
                  onSaved={setSettings}
                  onExpired={onExpired}
                />
              )}
              {path.startsWith("automations") && (
                <Automations key={path} path={path} onExpired={onExpired} />
              )}
              {path === "usage" && <UsagePage onExpired={onExpired} />}
              {pullsPage && (
                <PullRequests
                  chats={notifications.chats}
                  disconnected={notifications.error !== ""}
                  onRetry={notifications.retry}
                />
              )}
              {!path.startsWith("mcps") &&
                !path.startsWith("automations") &&
                path !== "models" &&
                !connectionsPage &&
                !settingsPage &&
                path !== "pulls" &&
                path !== "usage" &&
                (path.startsWith("chats") ? (
                  <Chats
                    key={path.startsWith("chats/new") ? path : path.split("?")[0]}
                    path={path}
                    list={notifications.chats}
                    listError={notifications.error}
                    messageBytes={settings.preferences.messageBytes}
                    onExpired={onExpired}
                  />
                ) : (
                  <Projects key={path} path={path} onExpired={onExpired} />
                ))}
            </PageBody>
          </ContentSurface>
        </PageFrame>
      </SidebarInset>
    </Layout>
  );
  return (
    <FolderProvider enabled={ready}>
      <ProjectProvider path={path} onExpired={onExpired}>
        <ShortcutProvider>{layout}</ShortcutProvider>
      </ProjectProvider>
    </FolderProvider>
  );
}

function PageBody({ layout, children }: { layout: string | undefined; children: React.ReactNode }) {
  return layout === undefined ? (
    <div className="flex min-h-0 flex-1 flex-col">{children}</div>
  ) : (
    <ScrollArea className="flex-1" contentClassName={layout}>
      {children}
    </ScrollArea>
  );
}

const root = document.querySelector("#root");
if (root === null) throw new Error("Flora cannot start: index.html has no #root element.");
createRoot(root).render(
  <StrictMode>
    <App />
    <Toaster position="bottom-right" />
  </StrictMode>,
);
