import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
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

interface LogoutConfirmDialogProps {
  open: boolean;
  /** Ending an impersonation rather than an own session. */
  impersonating?: boolean;
  onStay: () => void;
  onLogout: () => void;
}

/**
 * Asked when the operator navigates away from a signed-in area (typically
 * with the Back button): signing out is explicit, never a side effect of it.
 */
export function LogoutConfirmDialog({
  open,
  impersonating = false,
  onStay,
  onLogout,
}: LogoutConfirmDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  // Radix closes the dialog after the action's click handler, which would call
  // `onStay()` right after `onLogout()`; this flag keeps that from cancelling.
  const leavingRef = useRef(false);
  useEffect(() => {
    if (open) leavingRef.current = false;
  }, [open]);
  const key = impersonating ? "logoutPrompt.impersonation" : "logoutPrompt";
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !leavingRef.current) onStay();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`${key}.title`)}</AlertDialogTitle>
          <AlertDialogDescription>{t(`${key}.description`)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("logoutPrompt.stay")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              leavingRef.current = true;
              onLogout();
            }}
          >
            {t(`${key}.confirm`)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
