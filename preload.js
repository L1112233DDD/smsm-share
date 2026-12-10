const { contextBridge, ipcRenderer } = require('electron');

const SEND = ['start-role', 'set-display', 'to-overlay', 'to-peer', 'set-mode', 'clear', 'toggle-overlay'];
const RECEIVE = ['msg', 'mode', 'overlay-hidden'];

contextBridge.exposeInMainWorld('api', {
  send(channel, data) {
    if (SEND.includes(channel)) ipcRenderer.send(channel, data);
  },
  on(channel, cb) {
    if (RECEIVE.includes(channel)) ipcRenderer.on(channel, (_e, data) => cb(data));
  },
  displays: () => ipcRenderer.invoke('displays'),
});
