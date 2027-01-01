import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AlertTriangle, Check, Trash2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  MenuMakerAssetCredit,
  MenuMakerAssetKind,
  MenuMakerAssetOrigin,
  MenuMakerAssetRecord,
  MenuMakerButtonState,
  MenuMakerQuality,
  MenuMakerShape,
  MenuMakerSlot,
  MenuMakerTemplateManifest,
  MenuMakerTemplateSlot,
} from "../../../domain/menuMaker";
import { MENU_MAKER_TEMPLATE_SHAPES } from "../../../domain/menuMakerScopes";
import { pickMenuMakerPictures } from "../../../services/menuMakerPickers";
import {
  importMenuMakerAsset,
  removeMenuMakerAsset,
  updateMenuMakerAsset,
  type MenuMakerAnswer,
} from "../../../services/tauriMenuMaker";
import { TabsB, ToolSelectField, ToolTextField } from "../layout";
import { menuMakerErrorText } from "./messages";
import { MenuMakerDialog, scopeTitle } from "./parts";
import { useMenuMaker, type MenuMakerPick } from "./studio";
import { AssetThumb, forgetAssetPreviews, useAssetPreview } from "./thumbs";
import { UnsavedActions } from "./UnsavedChanges";

const KINDS: readonly MenuMakerAssetKind[] = ["template", "symbol", "art"];
const ORIGINS: readonly MenuMakerAssetOrigin[] = ["ownWork", "freeLicense", "permission", "unknown"];
const FITS = ["contain", "stretch", "nineSlice"] as const;
const SLOT_KEYS = ["symbol", "symbolWithLabel", "label", "labelOnly"] as const;
type SlotKey = (typeof SLOT_KEYS)[number];
/** The states and qualities a template can have art of its own for. */
const VARIANT_STATES: readonly MenuMakerButtonState[] = ["on", "off", "disabled", "mod"];
const HAND_MADE_QUALITIES: readonly MenuMakerQuality[] = ["hd", "sd"];
/** The option that lets the app suggest a template's shape from its picture. */
const SUGGEST_SHAPE = "suggest";
const NO_PICTURE = "none";

const EMPTY_CREDIT: MenuMakerAssetCredit = { origin: "ownWork", author: "", license: "", source: "", note: "" };

/** What the engine asks of a credit: a free license names its author, license and source, a permission its author and what was allowed. */
function creditProblem(credit: MenuMakerAssetCredit): "freeLicense" | "permission" | null {
  const has = (text: string): boolean => text.trim() !== "";
  if (credit.origin === "freeLicense" && !(has(credit.author) && has(credit.license) && has(credit.source))) {
    return "freeLicense";
  }
  if (credit.origin === "permission" && !(has(credit.author) && has(credit.note))) {
    return "permission";
  }
  return null;
}

function CreditForm({
  credit,
  onChange,
}: {
  credit: MenuMakerAssetCredit;
  onChange: (credit: MenuMakerAssetCredit) => void;
}) {
  const { t } = useTranslation("tools");
  const field = (key: "author" | "license" | "source" | "note") => (
    <ToolTextField
      label={t(`menuMaker.credit.${key}`)}
      value={credit[key]}
      onChange={(value) => onChange({ ...credit, [key]: value })}
      placeholder={t(`menuMaker.credit.${key}Placeholder`)}
    />
  );
  const problem = creditProblem(credit);
  return (
    <fieldset className="tm-mm-credit">
      <legend>{t("menuMaker.credit.question")}</legend>
      <div className="tm-mm-credit-origins" role="radiogroup" aria-label={t("menuMaker.credit.question")}>
        {ORIGINS.map((origin) => (
          <label key={origin} className={`tm-chk tm-chk--radio${credit.origin === origin ? " is-on" : ""}`}>
            <input
              type="radio"
              name="tm-mm-credit-origin"
              checked={credit.origin === origin}
              onChange={() => onChange({ ...credit, origin })}
            />
            <span className="tm-chk-ui" aria-hidden="true" />
            <span className="tm-chk-copy">
              <span className="tm-chk-lab">{t(`menuMaker.credit.origins.${origin}.label`)}</span>
              <span className="tm-fld-hint">{t(`menuMaker.credit.origins.${origin}.hint`)}</span>
            </span>
          </label>
        ))}
      </div>
      {credit.origin === "unknown" ? (
        <p className="tm-mm-hint is-warning">
          <AlertTriangle size={13} strokeWidth={2.2} aria-hidden /> {t("menuMaker.credit.unknownWarning")}
        </p>
      ) : (
        <div className="tm-mm-form-grid">
          {field("author")}
          {credit.origin === "freeLicense" ? (
            <>
              {field("license")}
              {field("source")}
            </>
          ) : null}
          {credit.origin === "permission" ? field("note") : null}
        </div>
      )}
      {problem ? <p className="tm-mm-hint is-warning">{t(`menuMaker.credit.needs.${problem}`)}</p> : null}
    </fieldset>
  );
}

function PercentField({
  label,
  value,
  min = 0,
  max = 100,
  onChange,
}: {
  label: string;
  /** A fraction. */
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="tm-mm-pct">
      <span>{label}</span>
      <input
        type="number"
        className="tm-inp"
        min={min}
        max={max}
        step={1}
        value={Math.round(value * 1000) / 10}
        onChange={(event) => {
          const next = Number.parseFloat(event.target.value);
          if (Number.isFinite(next)) {
            onChange(Math.min(max, Math.max(min, next)) / 100);
          }
        }}
      />
    </label>
  );
}

type TemplateEditorProps = {
  record: MenuMakerAssetRecord;
  manifest: MenuMakerTemplateManifest;
  onChange: (manifest: MenuMakerTemplateManifest) => void;
};

/** A template's manifest: its shape, how it is fitted, and where the symbol and the label go. */
function TemplateEditor({ record, manifest, onChange }: TemplateEditorProps) {
  const { t } = useTranslation("tools");
  const { builtIn, library } = useMenuMaker();
  const picture = useAssetPreview(record.id, 512);
  const defaults = builtIn?.catalog.shapes[manifest.shape];
  const slotOf = (key: SlotKey): MenuMakerTemplateSlot | MenuMakerSlot | undefined =>
    manifest.slots?.[key] ?? defaults?.[key];
  const setSlot = (key: SlotKey, patch: Partial<MenuMakerTemplateSlot>): void => {
    const base = slotOf(key);
    if (base) {
      onChange({ ...manifest, slots: { ...manifest.slots, [key]: { ...base, ...patch } } });
    }
  };
  const others = library.filter((asset) => asset.kind === "template" && asset.id !== record.id);
  const pictureOptions = [
    { value: NO_PICTURE, label: t("menuMaker.manifest.samePicture") },
    ...others.map((asset) => ({ value: asset.id, label: asset.name })),
  ];
  const withPicture = <K extends string>(
    current: Partial<Record<K, string>> | undefined,
    key: K,
    id: string,
  ): Partial<Record<K, string>> | undefined => {
    const next: Partial<Record<K, string>> = { ...current };
    if (id === NO_PICTURE) {
      delete next[key];
    } else {
      next[key] = id;
    }
    return Object.keys(next).length > 0 ? next : undefined;
  };
  const { face } = manifest;
  const box = (slot: MenuMakerSlot): CSSProperties => ({
    left: `${(face.x + (slot.cx - slot.w / 2) * face.w) * 100}%`,
    top: `${(face.y + (slot.cy - slot.h / 2) * face.h) * 100}%`,
    width: `${slot.w * face.w * 100}%`,
    height: `${slot.h * face.h * 100}%`,
  });

  return (
    <div className="tm-mm-manifest">
      <div className="tm-mm-manifest-view">
        <div
          className="tm-mm-manifest-art"
          style={{ aspectRatio: `${Math.max(1, record.width)} / ${Math.max(1, record.height)}` }}
        >
          {picture ? <img src={picture} alt="" draggable={false} /> : null}
          <i
            className="tm-mm-face-box"
            style={{
              left: `${face.x * 100}%`,
              top: `${face.y * 100}%`,
              width: `${face.w * 100}%`,
              height: `${face.h * 100}%`,
            }}
          />
          {(["symbol", "label"] as const).map((key) => {
            const slot = slotOf(key);
            return slot ? (
              <i key={key} className={`tm-mm-slot-box is-${key}`} style={box(slot)}>
                <span>{t(`menuMaker.manifest.slots.${key}`)}</span>
              </i>
            ) : null;
          })}
        </div>
        <p className="tm-fld-hint">{t("menuMaker.manifest.viewHint")}</p>
      </div>

      <div className="tm-mm-manifest-form">
        <div className="tm-mm-form-grid">
          <ToolSelectField
            label={t("menuMaker.manifest.shape")}
            value={manifest.shape}
            options={MENU_MAKER_TEMPLATE_SHAPES.map((shape) => ({
              value: shape,
              label: t(`menuMaker.shapes.${shape}`),
            }))}
            onChange={(shape) => onChange({ ...manifest, shape: shape as MenuMakerShape })}
          />
          <ToolSelectField
            label={t("menuMaker.manifest.fit")}
            hint={t(`menuMaker.manifest.fitHints.${manifest.fit ?? "contain"}`)}
            value={manifest.fit ?? "contain"}
            options={FITS.map((fit) => ({ value: fit, label: t(`menuMaker.manifest.fits.${fit}`) }))}
            onChange={(fit) =>
              onChange({
                ...manifest,
                fit: fit as (typeof FITS)[number],
                nineSlice:
                  fit === "nineSlice"
                    ? (manifest.nineSlice ?? { left: 0.3, top: 0.3, right: 0.3, bottom: 0.3 })
                    : undefined,
              })
            }
          />
        </div>

        <fieldset className="tm-mm-pct-row">
          <legend>{t("menuMaker.manifest.face")}</legend>
          {(["x", "y", "w", "h"] as const).map((key) => (
            <PercentField
              key={key}
              label={t(`menuMaker.manifest.rect.${key}`)}
              value={face[key]}
              min={key === "w" || key === "h" ? 1 : 0}
              onChange={(value) => onChange({ ...manifest, face: { ...face, [key]: value } })}
            />
          ))}
        </fieldset>

        {manifest.fit === "nineSlice" && manifest.nineSlice ? (
          <fieldset className="tm-mm-pct-row">
            <legend>{t("menuMaker.manifest.nineSlice")}</legend>
            {(["left", "top", "right", "bottom"] as const).map((key) => (
              <PercentField
                key={key}
                label={t(`menuMaker.manifest.insets.${key}`)}
                value={manifest.nineSlice?.[key] ?? 0}
                max={49}
                onChange={(value) =>
                  manifest.nineSlice && onChange({ ...manifest, nineSlice: { ...manifest.nineSlice, [key]: value } })
                }
              />
            ))}
          </fieldset>
        ) : null}

        {SLOT_KEYS.map((key) => {
          const slot = slotOf(key);
          if (!slot) {
            return null;
          }
          return (
            <fieldset key={key} className="tm-mm-pct-row">
              <legend>
                {t(`menuMaker.manifest.slots.${key}`)}
                {manifest.slots?.[key] ? null : <em> · {t("menuMaker.manifest.slotDefault")}</em>}
              </legend>
              {(["cx", "cy", "w", "h"] as const).map((part) => (
                <PercentField
                  key={part}
                  label={t(`menuMaker.manifest.slot.${part}`)}
                  value={slot[part]}
                  min={part === "w" || part === "h" ? 1 : -100}
                  max={part === "w" || part === "h" ? 400 : 200}
                  onChange={(value) => setSlot(key, { [part]: value })}
                />
              ))}
            </fieldset>
          );
        })}

        <fieldset className="tm-mm-form-grid">
          <legend>{t("menuMaker.manifest.variants")}</legend>
          {VARIANT_STATES.map((state) => (
            <ToolSelectField
              key={state}
              label={t(`menuMaker.states.${state}`)}
              value={manifest.variants?.[state] ?? NO_PICTURE}
              options={pictureOptions}
              onChange={(id) => onChange({ ...manifest, variants: withPicture(manifest.variants, state, id) })}
            />
          ))}
          {HAND_MADE_QUALITIES.map((quality) => (
            <ToolSelectField
              key={quality}
              label={t("menuMaker.manifest.quality", { quality: quality.toUpperCase() })}
              value={manifest.qualities?.[quality] ?? NO_PICTURE}
              options={pictureOptions}
              onChange={(id) => onChange({ ...manifest, qualities: withPicture(manifest.qualities, quality, id) })}
            />
          ))}
        </fieldset>
      </div>
    </div>
  );
}

type LibraryDialogProps = { kind: MenuMakerAssetKind; pick?: MenuMakerPick };

/**
 * The user's pictures: templates, their own symbols and finished art. Pictures are added with
 * an answer to "who made this?", a template's manifest is edited here, and a picture can be
 * put to use at the scope on screen.
 */
export function LibraryDialog({ kind: startKind, pick }: LibraryDialogProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const studio = useMenuMaker();
  const { library, builtIn, project, scope } = studio;
  const [kind, setKind] = useState<MenuMakerAssetKind>(startKind);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<MenuMakerAssetRecord | null>(null);
  const [incoming, setIncoming] = useState<string[] | null>(null);
  const [credit, setCredit] = useState<MenuMakerAssetCredit>(EMPTY_CREDIT);
  const [shape, setShape] = useState<string>(pick?.shape ?? SUGGEST_SHAPE);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<{ file: string; error: string }[]>([]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  /** What the user wants to do that would drop the unsaved changes of the form. */
  const [pending, setPending] = useState<(() => void) | null>(null);

  const listed = useMemo(() => {
    const ofKind = library.filter((asset) => asset.kind === kind);
    // The templates of the shape that is being chosen come first.
    return pick?.shape && kind === "template"
      ? [...ofKind].sort(
          (a, b) => Number(b.template?.shape === pick.shape) - Number(a.template?.shape === pick.shape),
        )
      : ofKind;
  }, [library, kind, pick]);
  const selected = listed.find((asset) => asset.id === selectedId) ?? null;

  // The form shows the selected picture; edits stay in the draft until they are saved.
  useEffect(() => {
    setDraft(selected);
    setConfirmRemove(false);
    // Only when another picture is selected or the library is read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.sha256, library]);

  const dirty = draft !== null && selected !== null && JSON.stringify(draft) !== JSON.stringify(selected);
  const problem = draft ? creditProblem(draft.credit) : null;
  const problemText = problem ? t(`tools:menuMaker.credit.needs.${problem}`) : null;

  const writeDraft = async (): Promise<MenuMakerAnswer<unknown>> => {
    if (!draft) {
      return { ok: true, value: null };
    }
    const answer = await updateMenuMakerAsset(draft.id, {
      name: draft.name,
      credit: draft.credit,
      template: draft.template,
    });
    if (answer.ok) {
      await studio.reloadLibrary();
    }
    return answer;
  };
  const writeLatest = useRef(writeDraft);
  writeLatest.current = writeDraft;

  // While the form has changes the library does not have, the app asks before it is closed.
  const { setDraft: announceDraft } = studio;
  const draftName = dirty ? draft.name.trim() || selected.name : null;
  useEffect(() => {
    if (draftName === null) {
      return;
    }
    announceDraft({ name: draftName, problem: problemText, save: () => writeLatest.current() });
    return () => announceDraft(null);
  }, [announceDraft, draftName, problemText]);

  if (!builtIn || !project) {
    return null;
  }

  const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;
  const groupNameOf = (id: string): string => project.groups.find((group) => group.id === id)?.name ?? id;

  const startImport = async (): Promise<void> => {
    const paths = await pickMenuMakerPictures(
      t("tools:menuMaker.library.pickTitle"),
      t("tools:menuMaker.library.pictures"),
    );
    if (paths.length > 0) {
      setIncoming(paths);
      setFailures([]);
    }
  };

  const runImport = async (): Promise<void> => {
    if (!incoming) {
      return;
    }
    setBusy(true);
    const failed: { file: string; error: string }[] = [];
    let last: string | null = null;
    for (const path of incoming) {
      const answer = await importMenuMakerAsset(path, { kind, credit });
      if (!answer.ok) {
        failed.push({ file: fileName(path), error: menuMakerErrorText(t, answer.error) });
        continue;
      }
      last = answer.value.id;
      // The engine suggested a shape from the picture; the user said which one it is.
      const suggested = answer.value.template;
      if (kind === "template" && shape !== SUGGEST_SHAPE && suggested && suggested.shape !== shape) {
        await updateMenuMakerAsset(answer.value.id, { template: { ...suggested, shape: shape as MenuMakerShape } });
      }
    }
    forgetAssetPreviews();
    await studio.reloadLibrary();
    setBusy(false);
    setFailures(failed);
    setIncoming(null);
    if (last) {
      setSelectedId(last);
    }
  };

  const save = async (): Promise<boolean> => {
    setBusy(true);
    const saved = studio.done(await writeDraft());
    setBusy(false);
    return saved;
  };

  /** Runs `work` at once, or after the user said what happens to the unsaved changes of the form. */
  const guarded = (work: () => void): void => {
    if (dirty) {
      setPending(() => work);
    } else {
      work();
    }
  };
  const select = (asset: MenuMakerAssetRecord): void => {
    if (asset.id !== selectedId) {
      guarded(() => setSelectedId(asset.id));
    }
  };

  const remove = async (): Promise<void> => {
    if (!selected) {
      return;
    }
    setBusy(true);
    if (studio.done(await removeMenuMakerAsset(selected.id))) {
      forgetAssetPreviews();
      setSelectedId(null);
      await studio.reloadLibrary();
    }
    setBusy(false);
  };

  const use = (asset: MenuMakerAssetRecord): void => {
    if (!pick) {
      return;
    }
    studio.edit(pick.path, asset.kind === "symbol" ? `user:${asset.id}` : asset.id);
    studio.closeDialog();
  };

  return (
    <MenuMakerDialog
      name="library"
      size="lg"
      title={t("tools:menuMaker.library.title")}
      subtitle={
        pick
          ? t("tools:menuMaker.library.pickFor", { scope: scopeTitle(t, builtIn, scope, groupNameOf) })
          : t("tools:menuMaker.library.subtitle")
      }
      // With the question open, Escape takes the question back.
      onClose={() => (pending ? setPending(null) : guarded(studio.closeDialog))}
      footer={
        pending ? (
          <>
            <span className="tm-mm-hint is-warning" role="alert" data-unsaved="library">
              {t("tools:menuMaker.projects.unsaved", { name: draftName ?? "" })}
            </span>
            <UnsavedActions
              busy={busy}
              problem={problemText}
              onCancel={() => setPending(null)}
              onDiscard={() => {
                setPending(null);
                setDraft(selected);
                pending();
              }}
              onSave={() => {
                void save().then((saved) => {
                  setPending(null);
                  if (saved) {
                    pending();
                  }
                });
              }}
            />
          </>
        ) : incoming ? (
          <>
            <button type="button" className="tm-btn tm-btn-ghost" disabled={busy} onClick={() => setIncoming(null)}>
              {t("tools:menuMaker.common.cancel")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              disabled={busy || creditProblem(credit) !== null}
              onClick={() => void runImport()}
            >
              <Upload size={14} strokeWidth={2} aria-hidden />
              {t("tools:menuMaker.library.addCount", { count: incoming.length })}
            </button>
          </>
        ) : (
          <>
            {selected && confirmRemove ? (
              <>
                <span className="tm-mm-hint is-warning">{t("tools:menuMaker.library.removeConfirm")}</span>
                <button type="button" className="tm-btn tm-btn-ghost" onClick={() => setConfirmRemove(false)}>
                  {t("tools:menuMaker.common.cancel")}
                </button>
                <button type="button" className="tm-btn tm-btn-acc" disabled={busy} onClick={() => void remove()}>
                  <Trash2 size={14} strokeWidth={2} aria-hidden />
                  {t("tools:menuMaker.library.remove")}
                </button>
              </>
            ) : (
              <>
                {selected ? (
                  <button type="button" className="tm-btn tm-btn-ghost" onClick={() => setConfirmRemove(true)}>
                    <Trash2 size={14} strokeWidth={2} aria-hidden />
                    {t("tools:menuMaker.library.remove")}
                  </button>
                ) : null}
                {selected ? (
                  <button
                    type="button"
                    className="tm-btn tm-btn-ghost"
                    disabled={!dirty || busy || problem !== null}
                    onClick={() => void save()}
                  >
                    {t("tools:menuMaker.library.save")}
                  </button>
                ) : null}
                {pick && selected ? (
                  <button
                    type="button"
                    className="tm-btn tm-btn-primary"
                    disabled={dirty}
                    title={dirty ? t("tools:menuMaker.library.saveFirst") : undefined}
                    onClick={() => use(selected)}
                  >
                    <Check size={14} strokeWidth={2} aria-hidden />
                    {t("tools:menuMaker.library.use")}
                  </button>
                ) : null}
              </>
            )}
          </>
        )
      }
    >
      <div className="tm-mm-library">
        <div className="tm-mm-library-top">
          <TabsB
            aria-label={t("tools:menuMaker.library.kindsAria")}
            value={kind}
            options={KINDS.map((value) => ({
              value,
              label: `${t(`tools:menuMaker.library.kinds.${value}`)} (${library.filter((asset) => asset.kind === value).length})`,
              disabled: Boolean(pick) && value !== startKind,
            }))}
            onChange={(next) =>
              guarded(() => {
                setKind(next);
                setSelectedId(null);
                setIncoming(null);
              })
            }
          />
          <button type="button" className="tm-btn tm-btn-acc tm-btn--sm" disabled={busy} onClick={() => guarded(() => void startImport())}>
            <Upload size={14} strokeWidth={2} aria-hidden />
            {t("tools:menuMaker.library.add")}
          </button>
        </div>

        {failures.length > 0 ? (
          <ul className="tm-mm-failures" role="alert">
            {failures.map((failure) => (
              <li key={failure.file}>
                <strong>{failure.file}</strong>: {failure.error}
              </li>
            ))}
          </ul>
        ) : null}

        {incoming ? (
          <div className="tm-mm-import">
            <h4>{t("tools:menuMaker.library.addingTitle", { count: incoming.length })}</h4>
            <ul className="tm-mm-import-files">
              {incoming.map((path) => (
                <li key={path}>{fileName(path)}</li>
              ))}
            </ul>
            {kind === "template" ? (
              <ToolSelectField
                label={t("tools:menuMaker.manifest.shape")}
                hint={t("tools:menuMaker.library.shapeHint")}
                value={shape}
                options={[
                  { value: SUGGEST_SHAPE, label: t("tools:menuMaker.library.shapeSuggest") },
                  ...MENU_MAKER_TEMPLATE_SHAPES.map((value) => ({
                    value,
                    label: t(`tools:menuMaker.shapes.${value}`),
                  })),
                ]}
                onChange={setShape}
              />
            ) : null}
            <CreditForm credit={credit} onChange={setCredit} />
          </div>
        ) : (
          <div className="tm-mm-library-body">
            <ul className="tm-mm-assets" aria-label={t(`tools:menuMaker.library.kinds.${kind}`)}>
              {listed.length === 0 ? (
                <li className="tm-mm-empty">{t(`tools:menuMaker.library.empty.${kind}`)}</li>
              ) : null}
              {listed.map((asset) => (
                <li key={asset.id}>
                  <button
                    type="button"
                    className={`tm-mm-asset${asset.id === selectedId ? " is-on" : ""}`}
                    aria-pressed={asset.id === selectedId}
                    data-asset={asset.id}
                    onClick={() => select(asset)}
                    onDoubleClick={() => {
                      // Its first click has asked already when there are changes: now for this.
                      if (pick) {
                        guarded(() => use(asset));
                      }
                    }}
                  >
                    <AssetThumb id={asset.id} />
                    <span className="tm-mm-asset-name">{asset.name}</span>
                    <span className="tm-mm-asset-meta">
                      {asset.template ? t(`tools:menuMaker.shapes.${asset.template.shape}`) : asset.format.toUpperCase()}
                      {asset.credit.origin === "unknown" ? (
                        <span className="tm-mm-tile-note is-warning" title={t("tools:menuMaker.credit.unknownWarning")}>
                          <AlertTriangle size={12} strokeWidth={2.2} aria-hidden />
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            <div className="tm-mm-asset-detail">
              {draft && selected ? (
                <>
                  <div className="tm-mm-form-grid">
                    <ToolTextField
                      label={t("tools:menuMaker.library.name")}
                      value={draft.name}
                      onChange={(name) => setDraft({ ...draft, name })}
                    />
                    <div className="tm-fld">
                      <span className="tm-fld-lab">{t("tools:menuMaker.library.file")}</span>
                      <span className="tm-fld-hint">
                        {draft.format.toUpperCase()} · {draft.width} × {draft.height}
                      </span>
                    </div>
                  </div>
                  {draft.template ? (
                    <TemplateEditor
                      record={draft}
                      manifest={draft.template}
                      onChange={(template) => setDraft({ ...draft, template })}
                    />
                  ) : (
                    <div className="tm-mm-manifest-view">
                      <AssetThumb id={draft.id} maxSide={256} className="is-large" />
                    </div>
                  )}
                  <CreditForm credit={draft.credit} onChange={(next) => setDraft({ ...draft, credit: next })} />
                </>
              ) : (
                <p className="tm-mm-empty">{t("tools:menuMaker.library.selectHint")}</p>
              )}
            </div>
          </div>
        )}
      </div>
    </MenuMakerDialog>
  );
}
