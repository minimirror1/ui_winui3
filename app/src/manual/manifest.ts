import type { Section, Topic } from "./loader";

export const SECTION_ORDER: Section[] = ["operate", "setup", "troubleshoot"];

/** i18n key for each section's label — kept as keys (not strings) so this file stays i18n-free. */
export const SECTION_LABEL_KEYS: Record<Section, string> = {
  operate: "Manual_SectionOperate",
  setup: "Manual_SectionSetup",
  troubleshoot: "Manual_SectionTroubleshoot",
};

export interface ManifestTopic extends Topic {
  children: ManifestTopic[];
}

export interface ManifestSection {
  section: Section;
  topics: ManifestTopic[];
}

/** Groups topics by section (fixed order), nesting each topic's children under it, both sorted by `order`. */
export function buildManifest(topics: Topic[]): ManifestSection[] {
  const bySection = new Map<Section, Topic[]>(SECTION_ORDER.map((section) => [section, []]));
  for (const topic of topics) {
    bySection.get(topic.section)?.push(topic);
  }

  const byOrder = (a: Topic, b: Topic) => a.order - b.order;
  const attach = (all: Topic[], topic: Topic): ManifestTopic => ({
    ...topic,
    children: all
      .filter((candidate) => candidate.parent === topic.id)
      .sort(byOrder)
      .map((child) => attach(all, child)),
  });

  return SECTION_ORDER.map((section) => {
    const all = bySection.get(section) ?? [];
    const topLevel = all.filter((topic) => !topic.parent).sort(byOrder);
    return { section, topics: topLevel.map((topic) => attach(all, topic)) };
  });
}

/** Flattens a manifest into document order (section, then each topic followed by its children). */
export function flattenManifest(sections: ManifestSection[]): Topic[] {
  const out: Topic[] = [];
  const visit = (topic: ManifestTopic) => {
    out.push(topic);
    topic.children.forEach(visit);
  };
  for (const section of sections) {
    section.topics.forEach(visit);
  }
  return out;
}
