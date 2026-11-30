import { useState } from "react";
import { ChevronDown, ChevronRight, File, Folder, FolderOpen } from "lucide-react";
import { cn } from "@/lib/cn";
import type { FileTreeNode } from "./fileTreeModel";

interface FileTreeProps {
  nodes: FileTreeNode[];
  selectedPath: string | null;
  onSelect: (node: FileTreeNode) => void;
  /**
   * Files cannot be picked (a listing refresh is in flight). The rows stay focusable and
   * directories still expand — only choosing a file is refused, announced via `aria-disabled`.
   */
  selectionDisabled?: boolean;
}

/**
 * Port of the Files tab's `TreeView` (`DeviceDetailPage.xaml:867-881`), collapsed by default as
 * WinUI's is.
 *
 * One deliberate difference from `FileTreeView_ItemInvoked`: a directory toggles instead of
 * becoming the selection. The legacy handler selected whatever was invoked, which fired a
 * GET_FILE for a directory path and left the editor in the "could not read, saving blocked"
 * state — a round trip the device always refuses.
 */
export function FileTree({ nodes, selectedPath, onSelect, selectionDisabled = false }: FileTreeProps) {
  return (
    <ul role="tree" className="overflow-auto text-sm">
      {nodes.map((node) => (
        <TreeRow
          key={node.path}
          node={node}
          selectedPath={selectedPath}
          onSelect={onSelect}
          selectionDisabled={selectionDisabled}
        />
      ))}
    </ul>
  );
}

interface TreeRowProps extends Omit<FileTreeProps, "nodes"> {
  node: FileTreeNode;
}

function TreeRow({ node, selectedPath, onSelect, selectionDisabled }: TreeRowProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const isSelected = !node.isDirectory && node.path === selectedPath;
  const isDisabled = !node.isDirectory && selectionDisabled;

  return (
    <li role="none">
      <button
        type="button"
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={node.isDirectory ? isExpanded : undefined}
        aria-disabled={isDisabled || undefined}
        onClick={() => {
          if (node.isDirectory) setIsExpanded((open) => !open);
          else if (!isDisabled) onSelect(node);
        }}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left",
          isSelected ? "bg-primary-subtle font-medium text-primary" : !isDisabled && "hover:bg-muted",
          // A selected row keeps its --primary label while disabled (what CSS order already rendered).
          isDisabled && "cursor-not-allowed",
          isDisabled && !isSelected && "text-muted-foreground",
        )}
      >
        {node.isDirectory ? (
          <>
            {isExpanded ? (
              <ChevronDown size={16} className="shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight size={16} className="shrink-0" aria-hidden="true" />
            )}
            {isExpanded ? (
              <FolderOpen size={16} className="shrink-0" aria-hidden="true" />
            ) : (
              <Folder size={16} className="shrink-0" aria-hidden="true" />
            )}
          </>
        ) : (
          <File size={16} className="ml-4 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">{node.name}</span>
      </button>

      {node.isDirectory && isExpanded && node.children.length > 0 && (
        <ul role="group" className="ml-4">
          {node.children.map((child) => (
            <TreeRow
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              onSelect={onSelect}
              selectionDisabled={selectionDisabled}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
