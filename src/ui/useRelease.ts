// The release fingerprint as a React hook, shared by Status and Help. The
// read happens once per mount and a late answer after unmount is dropped.

import { useEffect, useState } from 'react';
import { releaseView, type ReleaseInfo, type ReleaseLoader, type ReleaseView } from '../core/release/manifest.ts';
import type { BuildInfo } from './environment.ts';
import { useAppServices } from './AppServices.tsx';

const noRelease: ReleaseLoader = async () => null;

export function useReleaseView(build: BuildInfo, loadRelease?: ReleaseLoader): ReleaseView {
  const svc = useAppServices();
  const loader = loadRelease ?? svc?.factories.loadRelease ?? noRelease;
  const [release, setRelease] = useState<ReleaseInfo | null | undefined>(undefined);
  useEffect(() => {
    const ac = new AbortController();
    void loader(ac.signal).then((r) => { if (!ac.signal.aborted) setRelease(r); });
    return () => ac.abort();
  }, [loader]);
  return releaseView(release, build.commit, build.network);
}
