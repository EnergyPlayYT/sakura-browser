const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('chrome2', {
  lang: ipcRenderer.sendSync('sakura-lang'), // Sprache der Oberfläche (pages/i18n.js)
  call: (cmd, arg) => ipcRenderer.invoke('ui', cmd, arg),
  on: (channel, fn) => {
    const ok = ['state', 'sync-status', 'find-result', 'find-open', 'find-close', 'focus-address', 'open-panel', 'edit-group', 'downloads-changed', 'extensions-changed', 'download-started', 'update-status', 'edit-bookmark', 'open-import', 'watches-changed', 'tab-search', 'readlist-changed', 'toast', 'notes-changed', 'glass', 'palette', 'link-preview', 'archive-changed', 'space-pop', 'highlights-changed', 'overlay-refresh', 'notify-changed', 'ask', 'glass-menu', 'remote-activity'];
    if (ok.includes(channel)) ipcRenderer.on(channel, (e, data) => fn(data));
  }
});
