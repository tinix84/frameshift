// Start the annotator with an Open Artifacts of its own, so a test never touches yours. One call stands for one PC.
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

const win = process.platform === 'win32';
const program = path.resolve('node_modules/.bin/open-artifacts' + (win ? '.cmd' : ''));

export async function startPC(library, home) {
  const env = {
    ...process.env,
    OPEN_ARTIFACTS_HOME: path.join(home, 'oa'),
    OPEN_ARTIFACTS_USER_TYPES: path.join(home, 'types'),
    FRAMESHIFT_ANNOTATOR_HOME: path.join(home, 'app'),
    FRAMESHIFT_OPEN_ARTIFACTS: program,
  };
  let server,
    closed = false;
  const stopHost = () => {
    if (closed) return;
    closed = true;
    server.kill();
    execFileSync(program, ['daemon', 'stop'], { env, shell: win, stdio: 'ignore' });
  };
  process.on('exit', stopHost); // also after a failed test
  const pc = {
    url: '',
    async start() {
      server = spawn(
        process.env.PYTHON || 'python',
        ['-u', '-m', 'frameshift_annotator.server', '--library', library, '--port', '0', '--no-browser'],
        { env, stdio: ['ignore', 'pipe', 'inherit'] },
      );
      pc.url = await new Promise((resolve, reject) => {
        let out = '';
        server.stdout.on('data', (data) => {
          out += data;
          const found = /Open (http:\S+)/.exec(out);
          if (found) resolve(found[1]);
        });
        server.on('error', reject);
        server.on('exit', (code) => reject(new Error(`The annotator stopped with code ${code}.`)));
      });
    },
    async stop() {
      if (server.exitCode === null) {
        const gone = new Promise((resolve) => server.on('exit', resolve));
        server.kill();
        await gone;
      }
    },
    async close() {
      await pc.stop();
      stopHost();
    },
  };
  await pc.start();
  return pc;
}

/** Open Artifacts' own frame, which draws the pins and comment cards. */
export const shellFrame = (p) => p.frames().find((f) => new URL(f.url() || 'about:blank').hostname.endsWith('.type.localhost'));

/** The library page inside the Open Artifacts frame around it. */
export async function pageFrame(p) {
  for (let i = 0; i < 100; i++) {
    const frame = p.frames().find((f) => new URL(f.url() || 'about:blank').hostname.endsWith('.frame.localhost'));
    // Open Artifacts loads the frame again when the annotator restarts, so it can go away while we look.
    if (frame && (await frame.evaluate(() => document.body?.dataset.ready).catch(() => false))) return frame;
    await p.waitForTimeout(100);
  }
  throw new Error('The library page did not open.');
}
