// Stage 13: this build's id, sent in `hello` (the relay refuses a lobby mix of
// builds, since a different build can desync) and written into desync reports.
//
// vite.config.ts defines import.meta.env.VITE_BUILD_ID as the git commit
// (short sha) at build time (or the VITE_BUILD_ID environment variable).
// Without Vite (tsx tools) import.meta.env is missing and the id is 'dev'.

function readBuildId(): string {
  try {
    const id: unknown = import.meta.env.VITE_BUILD_ID;
    return typeof id === 'string' && id !== '' ? id : 'dev';
  } catch {
    return 'dev';
  }
}

export const BUILD_ID: string = readBuildId();
