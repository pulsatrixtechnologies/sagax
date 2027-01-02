import { useRef, type ReactNode } from "react";
import { Archive, ExternalLink, FileUp, FolderOpen, GitBranch, LayoutGrid, Link, RefreshCw, Share2, Star, Users } from "lucide-react";

import { catalogCategoryLabel, itemCreator, itemDescription, itemName, itemTitle, SECTION_LABEL, type CatalogSection, type CatalogSectionId } from "@/lib/bot-catalog";
import { t } from "@/lib/i18n";
import { XAI_MARKETPLACE_URL } from "../../../shared/xai-marketplace";
import {
  PAGE_MENU_IN_PAGE, PAGE_PRIMARY_BUTTON, PAGE_SELECT, PageEmpty, PageHeader, PageMenu,
  PageMenuField, PageMenuItem, PageMenuSeparator, PageMenuSwitch, PageSearch, PageSection, PageSegment, RowMenu, useDismissMenus,
  type RowMenuSpec,
} from "../content-page";
import { ProfileCardLink } from "../profile-card";
import { CatalogBadges, CatalogMascot, SECTION_PREVIEW, type BotCatalogViewProps, type CatalogCardProps } from "./BotCatalogView";
import { TemplateAppChips } from "./TemplateAppChips";
import { TEMPLATE_TOOL_LABEL, type ProfileTemplateTool } from "./TemplateTools";

const SECTION_ORDER: CatalogSectionId[] = ["featured", "templates", "shared", "mine", "organization", "xai"];

interface ProfileCatalogProps extends BotCatalogViewProps {
  onProfileTool?: (tool: ProfileTemplateTool) => void;
  cardMenu: (item: CatalogCardProps["item"]) => RowMenuSpec;
}

function ImportMenu({ menuRef, open }: {
  menuRef: React.RefObject<HTMLDetailsElement | null>;
  open: (tool: ProfileTemplateTool) => void;
}) {
  const choose = (tool: ProfileTemplateTool) => () => {
    menuRef.current?.removeAttribute("open");
    open(tool);
  };
  return (
    <details ref={menuRef} className="relative" data-catalog-import="">
      <summary className={PAGE_PRIMARY_BUTTON}>{t("botCatalog.tools.import")}</summary>
      <div role="menu" className={PAGE_MENU_IN_PAGE}>
        <PageMenuItem icon={FileUp} onClick={choose("file")} data-catalog-import-choice="file">{t(TEMPLATE_TOOL_LABEL.file)}</PageMenuItem>
        <PageMenuItem icon={FolderOpen} onClick={choose("scout")} data-catalog-import-choice="scout">{t(TEMPLATE_TOOL_LABEL.scout)}</PageMenuItem>
        <PageMenuItem icon={GitBranch} onClick={choose("github")} data-catalog-import-choice="github">{t(TEMPLATE_TOOL_LABEL.github)}</PageMenuItem>
        <PageMenuItem icon={Link} onClick={choose("link")} data-catalog-import-choice="link">{t(TEMPLATE_TOOL_LABEL.link)}</PageMenuItem>
      </div>
    </details>
  );
}

function CatalogToolbar({ props, menuRef }: { props: ProfileCatalogProps; menuRef: React.RefObject<HTMLDetailsElement | null> }) {
  const { organization, expanded, onExpand, category, categories, onCategory, templateApp, templateApps, onTemplateApp, xai, onProfileTool } = props;
  const current = expanded ?? "all";
  const options: { value: "all" | CatalogSectionId; label: string }[] = [
    { value: "all", label: t("botCatalog.category.all") },
    { value: "mine", label: t("botCatalog.scope.mine") },
    ...(organization ? [{ value: "organization" as const, label: t(SECTION_LABEL.organization) }] : []),
    { value: "templates", label: t(SECTION_LABEL.templates) },
  ];
  const close = () => {
    menuRef.current?.removeAttribute("open");
    menuRef.current?.querySelector("summary")?.focus();
  };
  const scope = (next: CatalogSectionId) => () => { onExpand(next); close(); };
  return (
    <>
      <PageSegment label={t("botCatalog.sectionsAria")} value={current} options={options} onChange={(next) => onExpand(next === "all" ? null : next)} />
      <PageSearch value={props.query} onChange={props.onQuery} placeholder={t("botCatalog.searchPlaceholder")} label={t("botCatalog.searchPlaceholder")} data-catalog-search="" />
      <PageMenu name="catalog-filters" label={t("botCatalog.more")} menuRef={menuRef}>
        {organization && <PageMenuItem icon={Star} current={expanded === "featured"} onClick={scope("featured")} data-catalog-scope="featured">{t(SECTION_LABEL.featured)}</PageMenuItem>}
        {organization && <PageMenuItem icon={Users} current={expanded === "shared"} onClick={scope("shared")} data-catalog-scope="shared">{t(SECTION_LABEL.shared)}</PageMenuItem>}
        <PageMenuItem icon={LayoutGrid} current={expanded === "xai"} onClick={scope("xai")} data-catalog-scope="xai">{t(SECTION_LABEL.xai)}</PageMenuItem>
        {xai && <PageMenuItem icon={ExternalLink} onClick={() => { close(); xai.onOpenSource(xai.url ?? XAI_MARKETPLACE_URL); }} data-catalog-xai-source="">{t("botCatalog.xai.open")}</PageMenuItem>}
        <PageMenuField label={t("botCatalog.publish.category")}>
          <select className={PAGE_SELECT} value={category} onChange={(event) => onCategory(event.target.value)} data-catalog-category="">
            {categories.map((value) => <option key={value} value={value}>{catalogCategoryLabel(value)}</option>)}
          </select>
        </PageMenuField>
        {!!templateApps?.length && (
          <PageMenuField label={t("botCatalog.template.uses")}>
            <select className={PAGE_SELECT} value={templateApp ?? ""} onChange={(event) => onTemplateApp?.(event.target.value || null)} data-catalog-app-filter="">
              <option value="">{t("botCatalog.template.anyApp")}</option>
              {templateApps.map((app) => <option key={app} value={app}>{app}</option>)}
            </select>
          </PageMenuField>
        )}
        {props.hasArchived && <PageMenuSwitch icon={Archive} checked={props.showArchived} onChange={props.onShowArchived} data-catalog-show-archived="">{t("botCatalog.showArchived")}</PageMenuSwitch>}
        <PageMenuSeparator />
        {onProfileTool && <PageMenuItem icon={Share2} onClick={() => { close(); onProfileTool("share"); }} data-catalog-template-tool="share">{t("botCatalog.tools.share")}</PageMenuItem>}
        {xai && !xai.loading && <PageMenuItem icon={RefreshCw} onClick={() => { close(); xai.onRefresh(); }} data-catalog-xai-refresh="">{t("botCatalog.xai.refresh")}</PageMenuItem>}
      </PageMenu>
    </>
  );
}

function CatalogCard({ item, creatorAvatar, onOpen, action, menu }: CatalogCardProps & { menu: RowMenuSpec }) {
  const title = itemTitle(item);
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-hairline/50 bg-card p-3.5" data-catalog-card={item.key}>
      <div className="flex items-start gap-2">
        <button type="button" className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          onClick={() => onOpen(item)} aria-label={t("botCatalog.openDetail", { name: itemName(item) })}>
          <CatalogMascot item={item} size={40} creatorAvatar={creatorAvatar} />
          <span className="min-w-0">
            <span className="block break-words text-[14px] font-medium leading-5 text-ink group-hover:underline">{itemName(item)}</span>
            {title && <span className="block break-words text-[13px] leading-5 text-ink-secondary" data-catalog-title="">{title}</span>}
            <span className="block break-words text-[13px] leading-5 text-ink-secondary" data-catalog-by="">{t("botCatalog.by", { name: itemCreator(item) })}</span>
          </span>
        </button>
        <RowMenu kind="catalog-card" menu={menu} />
      </div>
      {item.kind === "template" && item.template.role && (
        <p className="break-words text-[13px] leading-5 text-ink-secondary">{itemDescription(item)}</p>
      )}
      {item.kind === "template" && item.template.apps.length > 0 && <TemplateAppChips apps={item.template.apps} />}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1"><CatalogBadges item={item} /></div>
        {action}
      </div>
    </article>
  );
}

function CatalogShelf({ section, props }: { section: CatalogSection; props: ProfileCatalogProps }) {
  const { expanded, onExpand, xai } = props;
  const items = expanded ? section.items : section.items.slice(0, SECTION_PREVIEW);
  const marketplace = section.id === "xai" ? xai : undefined;
  const viewAll = !expanded && (section.items.length > SECTION_PREVIEW || section.id === "templates" && section.items.length > 0);
  return (
    <PageSection title={t(SECTION_LABEL[section.id])} data-catalog-section={section.id}
      count={viewAll ? <ProfileCardLink onClick={() => onExpand(section.id)} data-catalog-view-all={section.id}>{t("botCatalog.viewAll")}</ProfileCardLink> : undefined}>
      {marketplace?.error && <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger" data-catalog-xai-error="">{marketplace.error}</p>}
      {marketplace?.loading && <p role="status" className="text-[13px] text-ink-secondary">{t("botCatalog.xai.loading")}</p>}
      {section.id === "templates" && expanded && props.repositoryUrl && (
        <div><ProfileCardLink onClick={() => props.onOpenRepository?.(props.repositoryUrl!)} data-catalog-repository="">{t("botCatalog.template.repository")}</ProfileCardLink></div>
      )}
      {items.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-3" data-catalog-grid="">
          {items.map((item) => <CatalogCard key={item.key} item={item} creatorAvatar={props.creatorAvatar(item)} onOpen={props.onOpen} action={props.renderAction(item)} menu={props.cardMenu(item)} />)}
        </div>
      )}
    </PageSection>
  );
}

export function BotCatalogProfileView(props: ProfileCatalogProps) {
  const importMenu = useRef<HTMLDetailsElement>(null);
  const filterMenu = useRef<HTMLDetailsElement>(null);
  useDismissMenus([importMenu, filterMenu]);
  const visibleSections = props.expanded ? props.sections.filter(({ id }) => id === props.expanded) : props.sections;
  const sections = [...visibleSections].sort((a, b) => SECTION_ORDER.indexOf(a.id) - SECTION_ORDER.indexOf(b.id));
  const noItems = sections.every(({ items }) => !items.length);
  const filtering = props.query.trim() || props.category !== "all" || props.templateApp;
  const selectedEmpty = props.expanded === "xai" && (props.xai?.loading || props.xai?.error);
  const empty: ReactNode = noItems && !props.loading && !props.loadFailed && !selectedEmpty
    ? <PageEmpty>{t(filtering ? "botCatalog.empty.search" : "botCatalog.empty.section")}</PageEmpty>
    : null;
  return (
    <div className="min-w-0" data-bot-catalog-home="">
      <PageHeader name="browse-bots" icon={LayoutGrid} title={t("botCatalog.title")}
        subtitle={t(props.organization ? "botCatalog.subtitle" : "botCatalog.subtitleSolo")}
        actions={props.onProfileTool && <ImportMenu menuRef={importMenu} open={props.onProfileTool} />}
        primary={<CatalogToolbar props={props} menuRef={filterMenu} />} />
      {props.notice}
      {props.loading && <p role="status" className="py-3 text-[13px] text-ink-secondary" data-catalog-loading="">{t("botCatalog.loading")}</p>}
      {empty}
      <div className="flex flex-col gap-3" data-catalog-list="">
        {sections.filter(({ id, items }) => items.length || id === "xai" && (props.xai?.error || props.xai?.loading) || id === "templates" && props.expanded === "templates" && props.repositoryUrl)
          .map((section) => <CatalogShelf key={section.id} section={section} props={props} />)}
      </div>
    </div>
  );
}
