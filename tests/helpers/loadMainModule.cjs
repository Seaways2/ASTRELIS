// Runs a compiled main-process module (dist-electron/**) against fakes: a fake
// Electron, and stand-ins for chosen modules or globals. Every call evaluates
// the module and what it imports afresh, so module state never leaks between tests.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const dist = path.resolve(__dirname, "../../dist-electron");

/**
 * @param {string} name module below dist-electron, without the extension ("ipc/videoIpc")
 * @param {{ electron?: object, modules?: Record<string, object>, globals?: Record<string, unknown> }} fakes
 *   `modules` replaces imports: by the same names, or a package's own name ("node:child_process").
 *   `globals` shadows names such as setTimeout or process in every module loaded.
 */
function loadMainModule(name, { electron = {}, modules = {}, globals = {} } = {}) {
  const loaded = new Map(), names = Object.keys(globals);
  const load = file => {
    if (loaded.has(file)) return loaded.get(file).exports;
    const module = { exports: {} };
    loaded.set(file, module);
    const requireFrom = request => {
      if (request === "electron") return electron;
      if (!request.startsWith(".")) return Object.hasOwn(modules, request) ? modules[request] : require(request);
      const target = path.resolve(path.dirname(file), request).replace(/\.js$/, "");
      const relative = path.relative(dist, target).replaceAll("\\", "/");
      return Object.hasOwn(modules, relative) ? modules[relative] : load(`${target}.js`);
    };
    vm.compileFunction(fs.readFileSync(file, "utf8"), ["require", "module", "exports", "__dirname", "__filename", ...names], { filename: file })(
      requireFrom, module, module.exports, path.dirname(file), file, ...names.map(key => globals[key]));
    return module.exports;
  };
  return load(path.join(dist, `${name}.js`));
}

module.exports = { loadMainModule };
