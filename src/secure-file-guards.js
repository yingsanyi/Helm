function openEditorsMatchSource(leaves, filePath, sourceText) {
  const matching = (Array.isArray(leaves) ? leaves : []).filter(
    (leaf) => leaf && leaf.view && leaf.view.file && leaf.view.file.path === filePath
  );
  return matching.every((leaf) => {
    const editor = leaf.view.editor;
    if (!editor || typeof editor.getValue !== "function") return false;
    try {
      return editor.getValue() === sourceText;
    } catch (error) {
      return false;
    }
  });
}

function openLeavesForPath(workspace, filePath) {
  if (!workspace || typeof workspace.iterateAllLeaves !== "function") {
    throw new Error("无法检查工作区中打开的文件，请重启 Obsidian 后重试");
  }
  const matching = [];
  workspace.iterateAllLeaves((leaf) => {
    if (leaf && leaf.view && leaf.view.file && leaf.view.file.path === filePath) matching.push(leaf);
  });
  return matching;
}

module.exports = { openEditorsMatchSource, openLeavesForPath };
