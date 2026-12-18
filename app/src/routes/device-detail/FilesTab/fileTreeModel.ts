import type { FileEntryDto } from "@/ipc/FileEntryDto";

/** `FileSystemItem` — one node of the restored tree. */
export interface FileTreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  /** Size GET_FILES reported, and the only input the truncation check compares against. */
  size: number;
  children: FileTreeNode[];
}

/**
 * `BuildFileTreeFromFlatList` — restores the tree from GET_FILES' `parentIndex` column.
 *
 * The listing is flat and depth-first, and every entry names the index of its containing
 * directory *within the same listing* (negative for a root). An index that points past the end
 * of the listing is treated as a root rather than dropped, same as C#: a listing the device
 * truncated mid-entry still shows everything that did arrive.
 *
 * An entry whose `parentIndex` forms a cycle (its own index, or a pair pointing at each other)
 * is unreachable from any root and so does not appear — as in the WinUI `TreeView`, which only
 * ever renders down from its roots. Nothing can recurse forever here for the same reason: every
 * node reachable from a root has a parent chain that ends at that root.
 */
export function buildFileTree(entries: FileEntryDto[]): FileTreeNode[] {
  const childIndices: number[][] = entries.map(() => []);
  const rootIndices: number[] = [];

  entries.forEach((entry, index) => {
    if (entry.parentIndex < 0 || entry.parentIndex >= entries.length) {
      rootIndices.push(index);
    } else {
      childIndices[entry.parentIndex].push(index);
    }
  });

  const materialize = (index: number): FileTreeNode => ({
    name: entries[index].name,
    path: entries[index].path,
    isDirectory: entries[index].isDirectory,
    size: entries[index].size,
    children: childIndices[index].map(materialize),
  });

  return rootIndices.map(materialize);
}

/**
 * The file node at `path` in `nodes`, or `undefined` when the listing has no such file. An exact
 * path wins; otherwise the match ignores case, a leading `/` and `\` separators, in case the device
 * reports the path in another form.
 */
export function findFileNode(nodes: FileTreeNode[], path: string): FileTreeNode | undefined {
  const files: FileTreeNode[] = [];
  const collect = (list: FileTreeNode[]) =>
    list.forEach((node) => (node.isDirectory ? collect(node.children) : files.push(node)));
  collect(nodes);
  const loose = (p: string) => p.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
  return files.find((node) => node.path === path) ?? files.find((node) => loose(node.path) === loose(path));
}
