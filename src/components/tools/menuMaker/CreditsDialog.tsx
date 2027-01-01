import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MenuMakerCreditsPreview } from "../../../domain/menuMaker";
import { getMenuMakerSymbolLicense, previewMenuMakerCredits } from "../../../services/tauriMenuMaker";
import { TabsB } from "../layout";
import { NoteList } from "./GenerateDialog";
import { menuMakerErrorText } from "./messages";
import { MenuMakerDialog } from "./parts";
import { useMenuMaker } from "./studio";

type CreditsTab = "pack" | "sets";

/**
 * Credits: what `CREDITS.txt` of the pack would say if it were generated now, with what a run
 * would report, and the five bundled symbol sets with their authors and licenses.
 */
export function CreditsDialog() {
  const { t } = useTranslation(["tools", "errors"]);
  const studio = useMenuMaker();
  const { project, builtIn } = studio;
  const [tab, setTab] = useState<CreditsTab>("pack");
  const [preview, setPreview] = useState<MenuMakerCreditsPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [license, setLicense] = useState<{ set: string; text: string } | null>(null);

  useEffect(() => {
    if (!project) {
      return;
    }
    let gone = false;
    void previewMenuMakerCredits(project).then((answer) => {
      if (gone) {
        return;
      }
      if (answer.ok) {
        setPreview(answer.value);
      } else {
        setProblem(answer.unavailable ? t("tools:menuMaker.unavailable.title") : menuMakerErrorText(t, answer.error));
      }
    });
    return () => {
      gone = true;
    };
    // The menu does not change while this window is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!builtIn) {
    return null;
  }

  const showLicense = async (set: string): Promise<void> => {
    if (license?.set === set) {
      setLicense(null);
      return;
    }
    const text = studio.take(await getMenuMakerSymbolLicense(set));
    if (text !== null) {
      setLicense({ set, text });
    }
  };

  return (
    <MenuMakerDialog
      name="credits"
      size="lg"
      title={t("tools:menuMaker.credits.title")}
      subtitle={t("tools:menuMaker.credits.subtitle")}
      onClose={studio.closeDialog}
    >
      <TabsB
        aria-label={t("tools:menuMaker.credits.tabsAria")}
        value={tab}
        options={[
          { value: "pack", label: t("tools:menuMaker.credits.tabs.pack") },
          { value: "sets", label: t("tools:menuMaker.credits.tabs.sets") },
        ]}
        onChange={setTab}
      />

      {tab === "pack" ? (
        <div className="tm-mm-credits">
          {problem ? (
            <p className="tm-mm-banner is-error" role="alert">
              {problem}
            </p>
          ) : null}
          {!preview && !problem ? <p className="tm-mm-empty">{t("tools:menuMaker.credits.working")}</p> : null}
          {preview ? (
            <>
              <div className="tm-mm-stats">
                <div>
                  <strong>{preview.generated}</strong>
                  <span>{t("tools:menuMaker.generate.willGenerate")}</span>
                </div>
                <div>
                  <strong>{preview.kept}</strong>
                  <span>{t("tools:menuMaker.credits.keptInSheets")}</span>
                </div>
              </div>
              <h4 className="tm-mm-subhead">{t("tools:menuMaker.credits.notes")}</h4>
              <NoteList notes={preview.notes} />
              <h4 className="tm-mm-subhead">{t("tools:menuMaker.credits.file")}</h4>
              <p className="tm-fld-hint">{t("tools:menuMaker.credits.fileHint")}</p>
              <pre className="tm-mm-credits-text" tabIndex={0}>
                {preview.text}
              </pre>
            </>
          ) : null}
        </div>
      ) : (
        <ul className="tm-mm-sets">
          {builtIn.symbols.sets.map((set) => (
            <li key={set.id} data-set={set.id}>
              <div className="tm-mm-set-head">
                <strong>
                  {set.name} <span>({set.style})</span>
                </strong>
                <span className="tm-mm-tag">{set.license}</span>
              </div>
              <dl>
                <dt>{t("tools:menuMaker.credits.author")}</dt>
                <dd>{set.author}</dd>
                <dt>{t("tools:menuMaker.credits.version")}</dt>
                <dd>{set.version}</dd>
                <dt>{t("tools:menuMaker.credits.homepage")}</dt>
                <dd>{set.homepage}</dd>
                <dt>{t("tools:menuMaker.credits.source")}</dt>
                <dd>{set.repository}</dd>
                <dt>{t("tools:menuMaker.credits.symbols")}</dt>
                <dd>{set.symbols}</dd>
              </dl>
              <p className="tm-fld-hint">
                {set.attributionRequired
                  ? t("tools:menuMaker.credits.attributionRequired")
                  : t("tools:menuMaker.credits.attributionKind")}
              </p>
              <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => void showLicense(set.id)}>
                {license?.set === set.id
                  ? t("tools:menuMaker.credits.hideLicense")
                  : t("tools:menuMaker.credits.showLicense")}
              </button>
              {license?.set === set.id ? (
                <pre className="tm-mm-credits-text" tabIndex={0}>
                  {license.text}
                </pre>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </MenuMakerDialog>
  );
}
