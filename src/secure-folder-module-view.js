const { SecureFolderView } = require("./secure-folder-view.js");

class SecureFolderModuleView {
  constructor(app, plugin) {
    this.folderView = new SecureFolderView(app, plugin);
  }
  mount(container) {
    this.folderView.mount(container);
  }
  destroy() {
    this.folderView.destroy();
  }
  isFolderUnlocked() {
    return this.folderView.unlocked;
  }
  touchFolderSession() {
    this.folderView.resetLockTimer();
  }
  previewOfficeFile(file) {
    this.folderView.previewOfficeFile(file);
  }
  async lock(message) {
    return this.folderView.lock(message);
  }
}

module.exports = { SecureFolderModuleView };
