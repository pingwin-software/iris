import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, DownloadCloud, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { isUpdating, type SystemUpdate } from "@/types/system";

const POLL_MS = 3000;

/**
 * Admin-only card for installs on the shop's own server (D-033): installs the
 * version the updater offers. Renders nothing on the hosted system.
 */
export function SystemUpdateSettings({ pollMs = POLL_MS }: { pollMs?: number }): React.JSX.Element | null {
  const { t } = useTranslation();
  const [update, setUpdate] = useState<SystemUpdate | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  // An update this tab has watched: its result is worth a reload button.
  const [watched, setWatched] = useState(false);
  const busy = update !== null && isUpdating(update);

  useEffect(() => {
    let active = true;
    const load = (): void => {
      window.api
        .getSystemUpdate()
        .then((next) => {
          if (!active) return;
          setUpdate(next);
          if (isUpdating(next)) setWatched(true);
        })
        // Iris is down for part of the update; the last known step stays up.
        .catch(() => undefined);
    };
    load();
    const timer = busy ? window.setInterval(load, pollMs) : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [busy, pollMs]);

  if (!update?.enabled) return null;

  const start = async (version: string): Promise<void> => {
    setStarting(true);
    try {
      setUpdate(await window.api.startSystemUpdate(version));
      setWatched(true);
    } catch (error) {
      toast.error(error instanceof Error && error.message.trim() !== "" ? error.message : t("settings.update.startError"));
    } finally {
      setStarting(false);
    }
  };

  const version = update.availableVersion;
  const target = update.targetVersion ?? "";

  return (
    <section className="max-w-2xl border border-border bg-card">
      <div className="flex items-center gap-2.5 border-b border-border px-5 py-4">
        <DownloadCloud size={16} className="text-[color:var(--iris-accent)]" />
        <div>
          <div className="text-[13px] font-medium text-foreground">{t("settings.update.title")}</div>
          <div className="text-[11px] text-[color:var(--iris-ink-soft)]">
            {t("settings.update.current", { version: update.currentVersion })}
          </div>
        </div>
      </div>

      <div className="space-y-4 p-5 text-[13px] text-foreground" aria-live="polite">
        {busy ? (
          <div className="flex items-start gap-2.5">
            <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-[color:var(--iris-accent)]" />
            <div>
              <div className="font-medium">{t(`settings.update.state.${update.state}`, { version: target })}</div>
              <div className="text-[11px] text-[color:var(--iris-ink-soft)]">{t("settings.update.busyHint")}</div>
            </div>
          </div>
        ) : (
          <>
            {update.state === "succeeded" && watched && (
              <div className="flex flex-wrap items-center gap-2.5">
                <CheckCircle2 size={16} className="shrink-0 text-[color:var(--iris-accent)]" />
                <span>{t("settings.update.state.succeeded", { version: update.currentVersion })}</span>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="iris-focusable iris-press inline-flex items-center gap-2 border border-border px-3 py-1.5 text-[12px] font-medium"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t("settings.update.reload")}
                </button>
              </div>
            )}
            {(update.state === "rolled-back" || update.state === "failed") && (
              <div className="flex items-start gap-2.5">
                <TriangleAlert size={16} className="mt-0.5 shrink-0 text-destructive" />
                <span>{t(`settings.update.state.${update.state}`, { version: target })}</span>
              </div>
            )}
            {!update.online ? (
              <p className="text-[color:var(--iris-ink-soft)]">{t("settings.update.offline")}</p>
            ) : version ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-medium">{t("settings.update.available", { version })}</span>
                <button
                  type="button"
                  disabled={starting}
                  onClick={() => setConfirming(true)}
                  className="iris-focusable iris-press inline-flex items-center justify-center gap-2 bg-foreground px-4 py-2 text-[12px] font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
                >
                  {starting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DownloadCloud className="h-3.5 w-3.5" />}
                  {t("settings.update.button")}
                </button>
              </div>
            ) : (
              update.state !== "succeeded" && (
                <p className="text-[color:var(--iris-ink-soft)]">
                  {t(update.checkedAt ? "settings.update.latest" : "settings.update.unchecked")}
                </p>
              )
            )}
          </>
        )}
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("settings.update.confirmTitle", { version })}</AlertDialogTitle>
            <AlertDialogDescription>{t("settings.update.confirmBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => version && void start(version)}>
              {t("settings.update.button")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
