import { watch } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

const debounceDelay = 200;
const directoryLimit = 10000;
// These systems watch a tree with one handle. A watcher per directory would
// also stop Windows from renaming the parent of a watched directory.
const recursive = ['win32', 'darwin'].includes(process.platform);

async function listDirectories(root, skip) {
  const found = [''];
  for (const parent of found) {
    let entries;
    try {
      entries = await readdir(join(root, parent), { withFileTypes: true });
    } catch (error) {
      // A directory can disappear between two saves.
      if (parent && ['ENOENT', 'ENOTDIR', 'EPERM', 'EACCES'].includes(error.code)) continue;
      throw error;
    }
    for (const entry of entries) {
      const path = parent ? `${parent}/${entry.name}` : entry.name;
      if (!entry.isDirectory() || skip(path, entry.name)) continue;
      found.push(path);
      if (found.length > directoryLimit) throw new Error('Watch limit exceeded (10,000 directories).');
    }
  }
  return found;
}

/**
 * Call run() now and after each burst of changes, never twice at the same time.
 * Elsewhere each directory has its own watcher, so ignored ones are never opened.
 * On Windows and macOS, events from ignored directories are dropped.
 * loadSkip() returns the current ignore check and is read again before each run.
 * files lists { directory, name } files that count even when they are ignored or outside the root.
 * Resolves after close() and rejects when watching fails.
 */
export function watchDirectories(root, { loadSkip, run, files = [], delay = debounceDelay }) {
  const watchers = new Map();
  let close;
  const finished = new Promise((resolve, reject) => {
    let timer;
    let running = false;
    let pending = false;
    let closed = false;
    let skip = () => false;

    const stop = settle => value => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
      settle(value);
    };
    close = stop(resolve);
    const fail = stop(reject);

    function schedule() {
      if (closed) return;
      clearTimeout(timer);
      timer = setTimeout(() => refresh().catch(fail), delay);
    }

    // A directory can be replaced by another one with the same name.
    function forget(path) {
      for (const [key, watcher] of watchers) {
        if (key !== path && !String(key).startsWith(`${path}/`)) continue;
        watcher.close();
        watchers.delete(key);
      }
    }

    function open(key, directory, relevant, options = {}) {
      if (watchers.has(key)) return;
      let watcher;
      try {
        // A null name means that the platform did not say what changed.
        watcher = watch(directory, options, (event, name) => {
          if (name === null || relevant(name, event)) schedule();
        });
      } catch (error) {
        if (key && ['ENOENT', 'ENOTDIR', 'EPERM', 'EACCES'].includes(error.code)) return;
        throw error;
      }
      watchers.set(key, watcher);
      watcher.on('error', error => {
        if (!key) return fail(error);
        // Windows reports a deleted directory as an error of its watcher.
        watcher.close();
        if (watchers.get(key) === watcher) watchers.delete(key);
        schedule();
      });
    }

    async function sync() {
      skip = await loadSkip();
      if (recursive) {
        if (!closed) open('', root, name => {
          const parts = name.split(/[\\/]/);
          return parts.every((part, i) => !skip(parts.slice(0, i + 1).join('/'), part));
        }, { recursive });
      } else await syncDirectories();
      if (closed) return;
      for (const file of files) open(file, file.directory, name => name === file.name);
    }

    async function syncDirectories() {
      const directories = await listDirectories(root, skip);
      if (closed) return;
      const current = new Set(directories);
      for (const [key, watcher] of watchers) {
        if (typeof key !== 'string' || current.has(key)) continue;
        watcher.close();
        watchers.delete(key);
      }
      for (const directory of directories) {
        open(directory, join(root, directory), (name, event) => {
          const path = directory ? `${directory}/${name}` : name;
          if (skip(path, name)) return false;
          if (event === 'rename') forget(path);
          return true;
        });
      }
    }

    async function refresh() {
      if (running) {
        pending = true;
        return;
      }
      running = true;
      do {
        pending = false;
        // Watch before the run, so that no change is missed in between.
        await sync();
        if (closed) return;
        await run();
      } while (pending && !closed);
      running = false;
    }
    refresh().catch(fail);
  });
  return { finished, close };
}
