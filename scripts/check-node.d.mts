export function parseNodeVersion(versionString: string): {
  major: number;
  minor: number;
  patch: number;
};

export function isSupportedNodeVersion(versionString: string): boolean;

export function verifyRuntime(): Promise<
  | { ok: true; version: string }
  | { ok: false; reason: string }
>;
