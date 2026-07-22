// PR file-tree column using @pierre/trees' React bindings (same authors as
// @pierre/diffs). The tree model is built once per mount, so the parent keys
// this component by the loaded diff's id to rebuild it for each new diff.

// @ts-types="@types/react"
import { useRef } from "react";
import type { FileDiffMetadata } from "@pierre/diffs";
import type { GitStatus, GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";

function gitStatusFor(file: FileDiffMetadata): GitStatus {
  switch (file.type) {
    case "new":
      return "added";
    case "deleted":
      return "deleted";
    case "rename-pure":
    case "rename-changed":
      return "renamed";
    default:
      return "modified";
  }
}

interface FileTreePanelProps {
  files: FileDiffMetadata[];
  onSelectFile(path: string): void;
}

export function FileTreePanel({ files, onSelectFile }: FileTreePanelProps) {
  const onSelectFileRef = useRef(onSelectFile);
  onSelectFileRef.current = onSelectFile;

  const filePaths = new Set(files.map((f) => f.name));
  const gitStatus: GitStatusEntry[] = files.map((f) => ({
    path: f.name,
    status: gitStatusFor(f),
  }));
  const { model } = useFileTree({
    paths: [...filePaths],
    initialExpansion: "open",
    flattenEmptyDirectories: true,
    gitStatus,
    onSelectionChange: (selected) => {
      // Directories only toggle expansion; jump the diff for real files.
      const path = selected.find((p) => filePaths.has(p));
      if (path) onSelectFileRef.current(path);
    },
  });

  return (
    <aside id="file-tree-panel">
      <div id="file-tree-header">
        Files <span id="file-tree-count">{files.length}</span>
      </div>
      <div id="file-tree">
        <FileTree model={model} />
      </div>
    </aside>
  );
}
