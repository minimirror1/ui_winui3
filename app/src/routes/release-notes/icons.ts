import {
  AlertTriangle,
  Clock,
  Cloud,
  CircleAlert,
  Filter,
  FileText,
  Palette,
  Pencil,
  Play,
  Plug,
  Power,
  RefreshCw,
  Repeat,
  Settings,
  Shield,
  Eye,
  type LucideIcon,
} from "lucide-react";
import type { ReleaseNoteIconKey } from "@/data/release-notes";

/**
 * Remaps the legacy catalog's Segoe Fluent Icons glyphs (stored as stable keys, not raw
 * codepoints — Segoe Fluent Icons isn't available outside WinUI) to lucide-react components.
 */
export const RELEASE_NOTE_ICONS: Record<ReleaseNoteIconKey, LucideIcon> = {
  shield: Shield,
  sync: RefreshCw,
  warning: AlertTriangle,
  file: FileText,
  play: Play,
  repeat: Repeat,
  settings: Settings,
  theme: Palette,
  filter: Filter,
  power: Power,
  clock: Clock,
  cloud: Cloud,
  view: Eye,
  error: CircleAlert,
  plug: Plug,
  edit: Pencil,
};
