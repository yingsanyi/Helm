// Pure-browser JSZip compatibility shim backed by fflate.
// Eliminates Node built-in imports and legacy IE8 script-tag polyfills so
// .docx preview works identically on Obsidian Mobile (iOS/Android) and Desktop.
const { unzipSync, zipSync } = require("fflate");

function toUint8(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (typeof input === "string") return new TextEncoder().encode(input);
  return new Uint8Array(0);
}

function loadAsync(input) {
  try {
    const entries = unzipSync(toUint8(input));
    const files = Object.assign(Object.create(null), entries);
    return Promise.resolve({
      file(name, contents) {
        const key = String(name || "").replace(/^\/+/, "");
        if (arguments.length >= 2) {
          files[key] = toUint8(contents);
          return this;
        }
        if (!Object.prototype.hasOwnProperty.call(files, key)) return null;
        const data = files[key];
        return {
          async(type) {
            if (type === "uint8array") return Promise.resolve(data);
            if (type === "string") return Promise.resolve(new TextDecoder("utf-8").decode(data));
            if (type === "arraybuffer") {
              return Promise.resolve(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
            }
            return Promise.resolve(data);
          }
        };
      },
      generateAsync() {
        const out = zipSync(files);
        return Promise.resolve(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
      }
    });
  } catch (err) {
    return Promise.reject(err);
  }
}

module.exports = { loadAsync };
