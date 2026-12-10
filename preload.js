const { contextBridge, ipcRenderer } = require('electron');

const SEND = ['start-role', 'set-display', 'to-overlay', 'to-peer', 'set-mode', 'clear', 'toggle-overlay', 'log', 'logs-open'];
const RECEIVE = ['msg', 'mode', 'overlay-hidden', 'log'];

contextBridge.exposeInMainWorld('api', {
  send(channel, data) {
    if (SEND.includes(channel)) ipcRenderer.send(channel, data);
  },
  on(channel, cb) {
    if (RECEIVE.includes(channel)) ipcRenderer.on(channel, (_e, data) => cb(data));
  },
  log: (level, msg) => ipcRenderer.send('log', { level, msg }),
  displays: () => ipcRenderer.invoke('displays'),
  logs: () => ipcRenderer.invoke('logs-get'),
  info: () => ipcRenderer.invoke('app-info'),
});
