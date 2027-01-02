import { useCallback, useEffect, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AUDIO_SLOTS, audioSlot, audioSlotOfFileName } from "../../domain/audio";
import { installedPackTitle, type InstalledPack } from "../../domain/packInstaller";
import type { AudioSession } from "../../hooks/useAudioSession";
import { onAudioFileDrag, pickAudioFile, releaseAudio, scanAudioPack } from "../../services/tauriAudio";
import { listInstalledPacks } from "../../services/tauriPackInstaller";
import { basenameForDisplay } from "../../utils/pathDisplay";
import { isMobileShell, isTauriRuntime } from "../../utils/platform";
import { BatchLevels } from "./audio/BatchLevels";
import { useAudioPlayback, useMeasuredPack } from "./audio/hooks";
import { audioErrorText } from "./audio/messages";
import { SoundEditor } from "./audio/SoundEditor";
import { SoundList } from "./audio/SoundList";
import { WriteDialog } from "./audio/WriteDialog";
import { FolderPathField } from "./layout/FolderPathField";
import { ToolSelectField } from "./layout/ToolSelectField";
import type { PickFolderFn } from "./types";

/** Waits for a pause in the typing before a folder is opened. */
const TYPING_MS = 500;

type AudioToolPanelProps = {
  /** The changes, which the app keeps while another tool is on screen. */
  session: AudioSession;
  pickFolder: PickFolderFn;
  /** Resolves once the backup choice is in the settings file, where the engine reads it. */
  settingsSaved: () => Promise<void>;
};

type Notice = { tone: "error" | "info"; text: string };

/**
 * Audio (tm2-035): replaces the sounds of Geometry Dash in a pack. A file of any common format is
 * cut, leveled and heard here, and written under the name and in the format the game asks for.
 * Nothing in the pack changes before "Write to pack".
 *
 * ADR-003: an interactive editor with dedicated invokes, not a batch operation.
 * See docs/adrs/003-batch-vs-dedicated-invokes.md
 */
export function AudioToolPanel({ session, pickFolder, settingsSaved }: AudioToolPanelProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const { state, dispatch, changes, confirmLeave } = session;
  const { packDir, pack } = state;
  const playback = useAudioPlayback();
  const [folder, setFolder] = useState(packDir);
  const [library, setLibrary] = useState<InstalledPack[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [scanError, setScanError] = useState<unknown>(null);
  const [scans, setScans] = useState(0);
  const [writing, setWriting] = useState(false);
  const [dropSlot, setDropSlot] = useState<string | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const covered = writing || session.asking;
  const selected = state.selected ? audioSlot(state.selected) : undefined;

  useMeasuredPack(pack, session);
  useEffect(
    () => () => {
      void releaseAudio().catch(() => undefined);
    },
    [],
  );
  useEffect(() => {
    listInstalledPacks()
      .then(setLibrary)
      // Without Geometry Dash there is no library. A folder can still be opened.
      .catch(() => undefined);
  }, []);

  // Read again each time the tool opens: another tool can have changed the pack.
  useEffect(() => {
    setFolder(packDir);
    setScanError(null);
    if (!packDir.trim()) {
      return;
    }
    let stale = false;
    scanAudioPack(packDir).then(
      (found) => {
        if (!stale) {
          dispatch({ type: "scanned", pack: found });
        }
      },
      (error: unknown) => {
        if (!stale) {
          setScanError(error);
        }
      },
    );
    return () => {
      stale = true;
    };
  }, [packDir, scans, dispatch]);

  const openFolder = useCallback(
    async (next: string): Promise<void> => {
      if (next === packDir) {
        return;
      }
      if (await confirmLeave()) {
        setNotice(null);
        dispatch({ type: "folder", packDir: next });
      } else {
        setFolder(packDir);
      }
    },
    [confirmLeave, dispatch, packDir],
  );
  useEffect(() => {
    if (folder === packDir) {
      return;
    }
    const timer = window.setTimeout(() => void openFolder(folder), TYPING_MS);
    return () => window.clearTimeout(timer);
  }, [folder, packDir, openFolder]);

  const readAgain = (): void => setScans((count) => count + 1);
  const select = (slot: string | null): void => {
    dispatch({ type: "select", slot });
    if (isMobileShell()) {
      // The editor is above the list there.
      page.current?.querySelector(".tm-au-body")?.scrollIntoView({ block: "start" });
    }
  };
  const assign = (slot: string, source: string): void => {
    dispatch({ type: "assign", slot, source });
    select(slot);
  };
  const chooseFile = async (slot: string): Promise<void> => {
    try {
      const path = await pickAudioFile(t("tools:audio.editor.pickTitle"), t("tools:audio.editor.pickFilter"));
      if (path) {
        assign(slot, path);
      }
    } catch (error) {
      setNotice({ tone: "error", text: audioErrorText(t, error) });
    }
  };

  /** One file goes to the sound it was dropped on. Otherwise the names say where they belong. */
  const dropFiles = (paths: string[], slot: string | null): void => {
    if (paths.length === 1 && slot) {
      assign(slot, paths[0]);
      return;
    }
    const unknown: string[] = [];
    let first: string | null = null;
    for (const path of paths) {
      const name = basenameForDisplay(path);
      const match = audioSlotOfFileName(name);
      if (match) {
        dispatch({ type: "assign", slot: match.id, source: path });
        first ??= match.id;
      } else {
        unknown.push(name);
      }
    }
    if (first) {
      select(first);
    }
    setNotice(
      unknown.length > 0 ? { tone: "error", text: t("tools:audio.drop.unknown", { files: unknown.join(", ") }) } : null,
    );
  };
  const now = useRef({ covered, ready: pack !== null, dropFiles });
  now.current = { covered, ready: pack !== null, dropFiles };
  useEffect(
    () =>
      onAudioFileDrag((drag) => {
        if (drag.type === "leave" || now.current.covered || !now.current.ready) {
          setDropSlot(null);
          return;
        }
        const target = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>("[data-audio-slot]");
        const slot = target?.dataset.audioSlot ?? null;
        setDropSlot(drag.type === "drop" ? null : slot);
        if (drag.type === "drop") {
          now.current.dropFiles(drag.paths, slot);
        }
      }),
    [],
  );

  const libraryPack = library.find((entry) => entry.path === packDir);
  return (
    <div ref={page} className="tm-pc-page tm-fm tm-au" data-testid="audio-tool">
      <section className="tm-au-pack" aria-label={t("tools:audio.pack.title")}>
        {library.length > 0 ? (
          <ToolSelectField
            label={t("tools:audio.pack.library")}
            value={libraryPack?.path ?? ""}
            options={[
              { value: "", label: t("tools:audio.pack.choose"), disabled: true },
              ...library.map((entry) => ({ value: entry.path, label: installedPackTitle(entry) })),
            ]}
            onChange={(path) => void openFolder(path)}
          />
        ) : null}
        <FolderPathField
          label={t("tools:audio.pack.folder")}
          value={folder}
          onChange={setFolder}
          pickFolder={(assignPath) => pickFolder(assignPath, { importToSandbox: false })}
          onBrowse={(path) => void openFolder(path)}
          placeholder="C:/path/to/texturepack"
        />
      </section>

      {scanError !== null ? (
        <p className="tm-mm-banner is-error" role="alert">
          {audioErrorText(t, scanError)}
        </p>
      ) : null}
      {notice ? (
        <div className={`tm-mm-banner is-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
          <p>{notice.text}</p>
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm tm-fm-icon-btn"
            onClick={() => setNotice(null)}
            aria-label={t("tools:menuMaker.common.dismiss")}
          >
            <X size={14} strokeWidth={2} aria-hidden />
          </button>
        </div>
      ) : null}

      {pack ? (
        <>
          {pack.gameFolder ? (
            <p className="tm-fm-note">{t("tools:audio.pack.gameFolder", { folder: pack.gameFolder })}</p>
          ) : null}
          {pack.incomplete ? <p className="tm-fm-note is-warning">{t("tools:audio.pack.incomplete")}</p> : null}
          <div className="tm-au-body">
            <SoundList
              session={session}
              dropSlot={dropSlot}
              onSelect={select}
              onUse={assign}
              onReload={readAgain}
            />
            {selected ? (
              <SoundEditor
                key={selected.id}
                slot={selected}
                session={session}
                playback={playback}
                covered={covered}
                onChooseFile={() => void chooseFile(selected.id)}
              />
            ) : (
              <BatchLevels session={session} />
            )}
          </div>
          <footer className="tm-au-foot">
            <span role="status">
              {changes > 0
                ? t("tools:audio.write.pending", { count: changes })
                : t("tools:audio.write.none", { count: pack.replacements.length, total: AUDIO_SLOTS.length })}
            </span>
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm"
              disabled={changes === 0}
              onClick={() => dispatch({ type: "revertAll" })}
            >
              {t("tools:audio.write.discard")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary tm-btn--sm"
              data-audio-write="open"
              disabled={changes === 0}
              onClick={() => {
                playback.stop();
                setWriting(true);
              }}
            >
              <Upload size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.write.open")}
            </button>
          </footer>
        </>
      ) : scanError === null ? (
        <div className="tm-mm-start" role="status">
          <h3>{t("tools:audio.pack.emptyTitle")}</h3>
          <p>{t(isTauriRuntime() ? "tools:audio.pack.empty" : "errors:runtime.folderPickerUnavailable")}</p>
        </div>
      ) : null}
      {writing ? (
        <WriteDialog
          session={session}
          settingsSaved={settingsSaved}
          onFailed={readAgain}
          onClose={() => setWriting(false)}
        />
      ) : null}
    </div>
  );
}
