import { useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MENU_MAKER_MAX_NAME,
  addMenuMakerGroup,
  setMenuMakerGroupMembers,
} from "../../../domain/menuMakerScopes";
import { ToolSelectField, ToolTextField } from "../layout";
import { MenuMakerDialog, buttonLabel } from "./parts";
import { useMenuMaker } from "./studio";

/**
 * A group of the user's: buttons of any family that share settings. A new group is made of the
 * buttons picked in the grid, which can also join a group there is; a group there is can be
 * renamed and its buttons taken out.
 */
export function GroupDialog({ id }: { id: string | null }) {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, selection } = studio;
  const group = project?.groups.find((entry) => entry.id === id) ?? null;
  const [name, setName] = useState(group?.name ?? "");
  const [joinId, setJoinId] = useState(project?.groups[0]?.id ?? "");
  if (!project) {
    return null;
  }

  const create = (): void => {
    const added = addMenuMakerGroup(project, name.trim(), selection);
    studio.update(() => added.project);
    studio.setBrowseScope({ type: "group", id: added.id });
    studio.closeDialog();
  };
  const join = (): void => {
    studio.update((current) => setMenuMakerGroupMembers(current, joinId, selection, true));
    studio.setBrowseScope({ type: "group", id: joinId });
    studio.closeDialog();
  };

  if (!group) {
    return (
      <MenuMakerDialog
        name="group"
        size="sm"
        title={t("menuMaker.groups.newTitle")}
        subtitle={t("menuMaker.groups.newSubtitle")}
        onClose={studio.closeDialog}
      >
        <form
          className="tm-mm-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) {
              create();
            }
          }}
        >
          <ToolTextField
            label={t("menuMaker.groups.name")}
            hint={t("menuMaker.groups.members", { count: selection.length })}
            value={name}
            onChange={(next) => setName(next.slice(0, MENU_MAKER_MAX_NAME))}
            placeholder={t("menuMaker.groups.namePlaceholder")}
          />
          <button type="submit" className="tm-btn tm-btn-primary" disabled={!name.trim()}>
            {t("menuMaker.groups.create")}
          </button>
        </form>
        {project.groups.length > 0 && selection.length > 0 ? (
          <div className="tm-mm-form">
            <ToolSelectField
              label={t("menuMaker.groups.joinLabel")}
              value={joinId}
              options={project.groups.map((entry) => ({ value: entry.id, label: entry.name }))}
              onChange={setJoinId}
            />
            <button type="button" className="tm-btn tm-btn-ghost" onClick={join}>
              {t("menuMaker.groups.join", { count: selection.length })}
            </button>
          </div>
        ) : null}
      </MenuMakerDialog>
    );
  }

  const rename = (): void => {
    const next = name.trim();
    if (next && next !== group.name) {
      studio.update((current) => ({
        ...current,
        groups: current.groups.map((entry) => (entry.id === group.id ? { ...entry, name: next } : entry)),
      }));
    }
  };
  const selectedMembers = selection.filter((entry) => group.members.includes(entry));

  return (
    <MenuMakerDialog
      name="group"
      title={t("menuMaker.groups.editTitle", { name: group.name })}
      subtitle={t("menuMaker.groups.editSubtitle")}
      onClose={() => {
        rename();
        studio.closeDialog();
      }}
    >
      <div className="tm-mm-form">
        <ToolTextField
          label={t("menuMaker.groups.name")}
          value={name}
          onChange={(next) => setName(next.slice(0, MENU_MAKER_MAX_NAME))}
        />
        {selectedMembers.length > 0 ? (
          <button
            type="button"
            className="tm-btn tm-btn-ghost"
            onClick={() => {
              studio.update((current) => setMenuMakerGroupMembers(current, group.id, selectedMembers, false));
              studio.setSelection([]);
            }}
          >
            {t("menuMaker.groups.removeSelected", { count: selectedMembers.length })}
          </button>
        ) : null}
      </div>
      <h4 className="tm-mm-subhead">{t("menuMaker.groups.members", { count: group.members.length })}</h4>
      {group.members.length === 0 ? <p className="tm-mm-empty">{t("menuMaker.groups.empty")}</p> : null}
      <ul className="tm-mm-chips" aria-label={t("menuMaker.groups.membersAria")}>
        {group.members.map((member) => (
          <li key={member}>
            <span title={member}>{buttonLabel(member)}</span>
            <button
              type="button"
              onClick={() => studio.update((current) => setMenuMakerGroupMembers(current, group.id, [member], false))}
              aria-label={t("menuMaker.groups.removeMember", { name: buttonLabel(member) })}
              title={t("menuMaker.groups.removeMember", { name: buttonLabel(member) })}
            >
              <X size={12} strokeWidth={2.2} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </MenuMakerDialog>
  );
}
