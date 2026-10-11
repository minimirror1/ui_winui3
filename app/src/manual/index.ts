/**
 * Public surface of the manual engine — the API contextual help (M2: F1, `?` buttons, device-tab
 * URL) builds on, via `getTopicForScreen` / `getTopic` / `renderTopic`.
 */
export {
  getAllTopics,
  getTopic,
  getTopicForScreen,
  SCREEN_KEYS,
  SECTION_VALUES,
  RESERVED_TOPIC_IDS,
  parseTopic,
  type Topic,
  type TopicKeyword,
  type Section,
  type ScreenKey,
} from "./loader";

export { renderTopic, type RenderResult, type RenderedHeading } from "./render";

export {
  buildManifest,
  flattenManifest,
  SECTION_ORDER,
  SECTION_LABEL_KEYS,
  type ManifestSection,
  type ManifestTopic,
} from "./manifest";

export { buildToc, type TocNode } from "./toc";

export { searchManual, type SearchHit } from "./search";

export {
  buildKeywordEntries,
  groupKeywords,
  OTHER_GROUP_LABEL,
  type KeywordEntry,
  type KeywordGroup,
} from "./keywordIndex";

export { useManualLang } from "./useManualLang";

export { useCurrentScreenKey, screenKeyForPath } from "./useCurrentScreenKey";

export { slugify, dedupeSlug } from "./slug";

export { parseFrontmatter, type Frontmatter } from "./frontmatter";

import type { SupportedLanguage } from "@/i18n";
import { getAllTopics } from "./loader";
import { buildManifest, flattenManifest } from "./manifest";

/** First topic in manifest order — `/manual` (no topic id) redirects here. */
export function getFirstTopicId(lang: SupportedLanguage): string | undefined {
  return flattenManifest(buildManifest(getAllTopics(lang)))[0]?.id;
}
