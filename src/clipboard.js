import { spawnSync } from 'node:child_process';
import { win32 } from 'node:path';

// Commands to try in order. Each reads the text from standard input.
function clipboardCommands(platform, env) {
  if (platform === 'darwin') return [['pbcopy']];
  // The full path keeps Windows from running a clip.exe in the current directory.
  if (platform === 'win32') return [[win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'clip.exe')]];
  return [
    ...(env.WAYLAND_DISPLAY ? [['wl-copy']] : []),
    ['xclip', '-selection', 'clipboard'],
    ['xsel', '--clipboard', '--input']
  ];
}

/** Copy text with a native command. Returns whether one of them succeeded. */
export function copyText(text, { platform = process.platform, env = process.env, run = spawnSync } = {}) {
  // Without a byte order mark: clip.exe would copy it. It reads UTF-8 with the console code page.
  const input = platform === 'win32' ? Buffer.from(text, 'utf16le') : Buffer.from(text, 'utf8');
  return clipboardCommands(platform, env).some(([command, ...args]) => {
    // xclip and wl-copy stay in the background, so they must not hold on to our output.
    const { error, status } = run(command, args, {
      env: platform === 'darwin' ? { ...env, LC_CTYPE: 'UTF-8' } : env,
      input, stdio: ['pipe', 'ignore', 'ignore'], timeout: 5000, windowsHide: true
    });
    return !error && status === 0;
  });
}
