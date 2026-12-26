import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useUpdater } from "../updater";
import { Dialog } from "./Dialog";
import { Button, Mono } from "./ui";
import { UpdatePanel } from "./UpdatePanel";
import { Wordmark } from "./Wordmark";

/** Version and what's new for everyone; administrators also check for updates, install them and pick the channel here. */
export function InfoDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const updater = useUpdater();
  return (
    <Dialog
      title={<Wordmark className="mt-1 h-8" />}
      onClose={onClose}
      footer={
        <>
          <Button
            variant="ghost"
            className="mr-auto -ml-4.5"
            onClick={() => {
              onClose();
              navigate("/changelog");
            }}
          >
            {t("changelog.title")}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
        </>
      }
    >
      <p className="text-muted">{t("info.about")}</p>
      {updater.info && (
        <p className="mt-3">
          {t("info.version")} <Mono className="text-sm font-semibold">v{updater.info.version}</Mono>
        </p>
      )}
      {updater.update && (
        <div className="mt-5 border-t border-line pt-5">
          <UpdatePanel updater={updater} />
        </div>
      )}
    </Dialog>
  );
}
