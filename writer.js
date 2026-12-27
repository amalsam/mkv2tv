// Writes the finished MP4 straight to the browser's private disk space,
// so a 3 GB film never has to fit in the phone's memory.
let handle;
onmessage = async ({ data: m }) => {
  try {
    if (m.op === 'open') {
      const dir = await navigator.storage.getDirectory();
      const file = await dir.getFileHandle(m.name, { create: true });
      handle = await file.createSyncAccessHandle();
      handle.truncate(0);
    } else if (m.op === 'write') {
      let done = 0;
      while (done < m.data.byteLength) {
        const n = handle.write(m.data.subarray(done), { at: m.position + done });
        if (!n) throw new Error('Not enough free space');
        done += n;
      }
    } else if (m.op === 'close') {
      handle?.flush();
      handle?.close();
      handle = null;
    }
    postMessage({ id: m.id });
  } catch (e) {
    postMessage({ id: m.id, error: e.message || String(e) });
  }
};
